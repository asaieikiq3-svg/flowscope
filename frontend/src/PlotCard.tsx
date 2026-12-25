import type { HTMLAttributes } from "react";
import { useEffect, useRef, useState } from "react";
import {
  api,
  type DetectorInfo,
  type DensityData,
  type GateStats,
  type HistogramData,
  type PlotData,
  type SampleMeta,
} from "./api";
import { ChannelPicker } from "./ChannelPicker";
import { PlotCanvas } from "./PlotCanvas";
import { GatePlot } from "./GatePlot";
import { HistogramGate } from "./HistogramGate";
import { type View, ZoomPanLayer } from "./ZoomPanLayer";
import { COLORMAPS, type Colormap, DENSITY_STYLES, type DensityStyle } from "./densityStyles";
import {
  type Gate,
  type GateKind,
  type GateShape,
  isAncestorOrSelf,
  resolveChain,
  toBackendGate,
  effectiveShape,
} from "./gates";
import { T } from "./i18n";

export interface PlotSpec {
  pid: number;
  sampleId: string;
  kind: "density" | "histogram";
  x: string | null;
  y: string | null;
  transform: string;
  parentGateId: string | null;
  ownGateId?: string | null;
  gateTool?: GateKind;        // selected gate shape to draw
  view?: View | null;         // zoom/pan display range; null/undefined = auto
  densityStyle?: DensityStyle; // density look (default pseudocolor)
  cmap?: Colormap;             // density colour map (default viridis)
}

const DENSITY_TOOLS: GateKind[] = ["polygon", "rectangle", "ellipse", "quadrant"];
const fmtMfi = (v: number) => (Math.abs(v) >= 1e4 ? v.toExponential(2) : v.toFixed(1));
const TOOL_ICON: Record<string, string> = { polygon: "⬠", rectangle: "▭", ellipse: "◯", quadrant: "✚" };

// Default view when the user has not zoomed. A log10 histogram would otherwise
// auto-scale to the small debris counts, so it starts at 10^1–10^6.
export function defaultView(kind: PlotSpec["kind"], transform: string): View | null {
  if (kind === "histogram" && transform === "log10") return { x: [1, 6] };
  return null;
}

const rawName = (d: DetectorInfo, prefer = "A") =>
  d.params.includes(prefer) ? `${d.detector}-${prefer}` : d.params[0] ? `${d.detector}-${d.params[0]}` : d.detector;

const isScatter = (d: DetectorInfo, which: "FSC" | "SSC") => d.detector.toUpperCase().startsWith(which);
const isTime = (d: DetectorInfo) => /^time$/i.test(d.detector);

// Default channels: density = FSC-A × SSC-A; histogram = first fluorescence
// detector (-A). Falls back to whatever exists if a sample lacks these.
function defaultChannels(kind: PlotSpec["kind"], dets: DetectorInfo[]): { x: string | null; y: string | null } {
  if (dets.length === 0) return { x: null, y: null };
  const fsc = dets.find((d) => isScatter(d, "FSC"));
  const ssc = dets.find((d) => isScatter(d, "SSC"));
  const others = dets.filter((d) => !isTime(d));
  const fluor = others.filter((d) => !isScatter(d, "FSC") && !isScatter(d, "SSC"));
  if (kind === "density") {
    const xd = fsc ?? others[0] ?? dets[0];
    const yd = ssc ?? others.find((d) => d !== xd) ?? dets.find((d) => d !== xd) ?? xd;
    return { x: rawName(xd), y: rawName(yd) };
  }
  const hd = fluor[0] ?? fsc ?? others[0] ?? dets[0];
  return { x: rawName(hd), y: null };
}

export function PlotCard({
  spec,
  samples,
  gates,
  transforms,
  onChange,
  onDelete,
  onUpsertGate,
  onRenameGate,
  onCreateChild,
  headerDragProps,
  rev = 0,
  plotNo,
  perSample = false,
  scopeLabel = "",
  onResetSample,
  onApplyToAll,
}: {
  perSample?: boolean;                       // gate edits adjust only some samples
  scopeLabel?: string;                       // which ones (e.g. "same folder")
  onResetSample?: (gateId: string) => void;  // this sample back to the common gate
  onApplyToAll?: (gateId: string) => void;   // this sample's range becomes the common gate
  spec: PlotSpec;
  plotNo?: number;   // position in the grid, shown as "#N" (used by the gate list)
  rev?: number;   // bumped when labels change (marker rename) to refetch
  samples: SampleMeta[];
  gates: Gate[];
  transforms: string[];
  onChange: (patch: Partial<PlotSpec>) => void;
  onDelete: () => void;
  onUpsertGate: (shape: GateShape) => string;
  onRenameGate: (id: string, name: string) => void;
  onCreateChild: () => void;
  // Props spread onto the card header so the whole header is the drag handle.
  headerDragProps: HTMLAttributes<HTMLDivElement> & { draggable: boolean };
}) {
  const [data, setData] = useState<PlotData | null>(null);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(true);

  const [editing, setEditing] = useState(false);
  const [shape, setShape] = useState<GateShape | null>(null);
  const [completed, setCompleted] = useState(false);
  const [stats, setStats] = useState<GateStats | null>(null);

  const { sampleId, kind, x, y, transform, parentGateId } = spec;
  const tool: GateKind = spec.gateTool ?? (kind === "histogram" ? "range" : "polygon");

  const parentChain = resolveChain(gates, parentGateId);
  const chainKey = JSON.stringify(parentChain);
  // Effective view: the user's zoom, else the default range for this plot type.
  const view = spec.view ?? defaultView(kind, transform);
  const viewKey = JSON.stringify(view);

  // Fill in default channels for a new plot (x not chosen yet).
  useEffect(() => {
    if (x || !sampleId) return;
    let alive = true;
    api
      .channels(sampleId)
      .then((r) => {
        if (!alive) return;
        const d = defaultChannels(kind, r.detectors);
        if (d.x) onChange(d);
      })
      .catch((e) => alive && setErr((e as Error).message));
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sampleId, kind, x]);

  // Axis-label click opens a small channel picker for that axis.
  const [axisMenu, setAxisMenu] = useState<"x" | "y" | null>(null);
  // Tick-label click opens a min/max range editor for that axis.
  const [rangeMenu, setRangeMenu] = useState<"x" | "y" | null>(null);
  const [showMfi, setShowMfi] = useState(false);

  // Changing what is plotted resets the zoom.
  function setChannel(axis: "x" | "y", raw: string) {
    onChange(axis === "x" ? { x: raw, view: null } : { y: raw, view: null });
  }

  useEffect(() => {
    if (!sampleId || !x) return;
    if (kind === "density" && !y) return;
    let alive = true;
    // Debounce: a burst of wheel ticks sends one request. The previous plot
    // stays on screen until the new one arrives (no flicker while zooming).
    const handle = setTimeout(() => {
      setBusy(true);
      setErr("");
      api
        .plot({
          sample_id: sampleId, kind, x, y: y ?? undefined, transform, bins: 256,
          parent_gates: parentChain,
          x_range: view?.x,
          y_range: kind === "density" ? view?.y : undefined,
        })
        .then((d) => alive && setData(d))
        .catch((e) => alive && setErr((e as Error).message))
        .finally(() => alive && setBusy(false));
    }, 80);
    return () => { alive = false; clearTimeout(handle); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sampleId, kind, x, y, transform, chainKey, viewKey, rev]);

  // Reset this plot's own gate only when its own axes change. Editing a
  // PARENT gate (chainKey) must not wipe the child's gate; its stats are
  // recomputed by the stats effect below instead.
  // Switching SAMPLE keeps the gate (FlowJo-style: the same gate is applied to
  // every sample) and the stats effect recomputes it for the new sample.
  //
  // The gate shown on the plot always mirrors the gate registry: if this plot
  // owns a gate drawn on the current axes it is shown (and editable); if the
  // axes differ, or the gate was deleted, the plot shows no gate. So the plot
  // can never silently disagree with what statistics / child plots use.
  //
  // Per-sample gates: the shape shown is the one for the plot's CURRENT
  // sample (its adjustment, else the common shape), reloaded on sample switch.
  const ownG = gates.find((gg) => gg.id === spec.ownGateId);
  const hasOverride = !!ownG?.overrides?.[sampleId];
  useEffect(() => {
    const g = gates.find((gg) => gg.id === spec.ownGateId);
    const matches =
      !!g &&
      g.x === x &&
      g.transform === transform &&
      (kind === "histogram" ? g.kind === "range" : g.kind !== "range" && g.y === y);
    if (g && matches) {
      const s = effectiveShape(g, sampleId);
      shapeRef.current = s;
      setShape(s);
      setCompleted(true);
    } else {
      resetGate();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [x, y, transform, kind, spec.ownGateId, sampleId, hasOverride, ownG?.rev]);

  function resetGate() {
    shapeRef.current = null;
    setShape(null);
    setCompleted(false);
    setStats(null);
  }

  // The gate is written to the registry ONLY on user edits (drawing, moving,
  // resizing) — never when the shape is reloaded for another sample, so a
  // sample switch can not copy one sample's range onto another.
  const shapeRef = useRef<GateShape | null>(null);
  const completedRef = useRef(false);
  completedRef.current = completed;
  function userShape(s: GateShape) {
    shapeRef.current = s;
    setShape(s);
    if (completedRef.current) onUpsertGate(s);
  }
  function userFinish() {
    setCompleted(true);
    completedRef.current = true;
    if (shapeRef.current) onUpsertGate(shapeRef.current);
  }

  // Recompute this gate's stats for the current sample.
  useEffect(() => {
    if (!completed || !shape) return;
    const handle = setTimeout(() => {
      api
        .gateStats({
          sample_id: sampleId,
          gate: toBackendGate(shape),
          parent_gates: parentChain,
        })
        .then(setStats)
        .catch((e) => setErr((e as Error).message));
    }, 150);
    return () => clearTimeout(handle);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [completed, shape, sampleId, chainKey]);

  const sample = samples.find((s) => s.id === sampleId);
  const ownGate = gates.find((g) => g.id === spec.ownGateId);
  // Shown next to the gate on the plot, FlowJo-style ("Gate 1  42.3%").
  const gateLabel =
    completed && ownGate
      ? `${ownGate.name}${hasOverride ? "*" : ""}${stats ? `  ${stats.percent.toFixed(1)}%` : ""}`
      : undefined;

  // Gates are shared by all samples, so any gate can be a parent.
  const parentOptions = gates.filter(
    (g) =>
      g.id !== spec.ownGateId &&
      !(spec.ownGateId && isAncestorOrSelf(gates, g.parentId, spec.ownGateId))
  );

  return (
    <div className="plot-card">
      <div className="plot-card-header" title={T("Drag the header to reorder")} {...headerDragProps}>
        <span className="drag-handle">⠿</span>
        <span className="plot-card-title">
          {plotNo ? <span className="plot-no">#{plotNo}</span> : null}
          {kind === "density" ? "Density" : "Histogram"}
          {sample ? ` · ${sample.name}` : ""}
          {parentGateId && (
            <span className="parent-badge" title={T("Gated on")}>
              ↳ {gates.find((g) => g.id === parentGateId)?.name ?? "?"}
            </span>
          )}
        </span>
        {spec.view && (
          <button
            className="icon-btn"
            title={T("Reset zoom (or double-click the plot)")}
            onClick={() => onChange({ view: null })}
          >
            ⤢
          </button>
        )}
        <button
          className={editing ? "icon-btn active" : "icon-btn"}
          title={editing ? "Finish editing gate" : "Draw gate"}
          onClick={() => setEditing(!editing)}
        >
          ✏️
        </button>
        <button className="icon-btn" title={T("Settings ")} onClick={() => setOpen(!open)}>⚙</button>
        <button className="icon-btn danger" title={T("Delete")} onClick={onDelete}>🗑</button>
      </div>

      {/* Compact controls. Channels are picked by clicking the axis labels. */}
      {open && (
        <div className="plot-card-controls compact">
          {/* Switching sample keeps the zoom, so samples can be compared at the same range. */}
          <SampleSelect
            samples={samples}
            value={sampleId}
            onChange={(sid) => onChange({ sampleId: sid })}
          />
          <select
            title={T("Parent gate (population to plot)")}
            value={parentGateId ?? ""}
            onChange={(e) => onChange({ parentGateId: e.target.value || null })}
          >
            <option value="">{T("All events")}</option>
            {parentOptions.map((g) => (
              <option key={g.id} value={g.id}>↳ {g.name}</option>
            ))}
          </select>
          <select
            title={T("Transform")}
            value={transform}
            onChange={(e) => onChange({ transform: e.target.value, view: null })}
          >
            {transforms.map((t) => (
              <option key={t} value={t}>{t}</option>
            ))}
          </select>
          {kind === "density" && (
            <>
              <select title={T("Density plot style")} value={spec.densityStyle ?? "pseudocolor"}
                onChange={(e) => onChange({ densityStyle: e.target.value as DensityStyle })}>
                {DENSITY_STYLES.map((d) => <option key={d.id} value={d.id}>{T(d.label)}</option>)}
              </select>
              <select title={T("Colour map")} value={spec.cmap ?? "viridis"}
                onChange={(e) => onChange({ cmap: e.target.value as Colormap })}>
                {COLORMAPS.map((c) => <option key={c} value={c}>{c}</option>)}
              </select>
            </>
          )}
          {/* Gate shape selector (density only; histogram uses range). */}
          {kind === "density" && (
            <div className="param-buttons">
              {DENSITY_TOOLS.map((t) => (
                <button
                  key={t}
                  title={`Gate shape: ${t}`}
                  className={tool === t ? "seg icon active" : "seg icon"}
                  onClick={() => { onChange({ gateTool: t }); resetGate(); }}
                >
                  {TOOL_ICON[t]}
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      <div className="plot-area">
        {err && <div className="banner error">Error: {err}</div>}
        {!data && busy && <p className="muted">{T("Rendering…")}</p>}

        {data && editing && (
          <div className="gate-hint muted">
            {data.kind === "histogram"
              ? "Drag a range · edge to the border = open-ended ▶"
              : tool === "polygon"
              ? "Click points · click the first point to close"
              : tool === "quadrant"
              ? "Click to place the crosshair"
              : "Drag to draw · handle resizes, body moves"}
            {" "}<button className="link-btn" onClick={resetGate}>reset</button>
          </div>
        )}

        {data && (
          <div className="plot-stage">
            <ZoomPanLayer
              extent={data}
              zoomY={data.kind === "density"}
              editing={editing}
              onViewChange={(v) => onChange({ view: v })}
              onAxisClick={(axis) => { setRangeMenu(null); setAxisMenu(axisMenu === axis ? null : axis); }}
              onTickClick={(axis) => { setAxisMenu(null); setRangeMenu(rangeMenu === axis ? null : axis); }}
            >
              {data.kind === "histogram" ? (
                <HistogramGate
                  data={data as HistogramData}
                  editing={editing}
                  shape={shape}
                  transform={transform}
                  xChannel={x ?? ""}
                  label={gateLabel}
                  onShapeChange={userShape}
                  onFinish={userFinish}
                />
              ) : editing || shape ? (
                <GatePlot
                  data={data as DensityData}
                  tool={tool}
                  shape={shape}
                  editing={editing}
                  completed={completed}
                  transform={transform}
                  xChannel={x ?? ""}
                  yChannel={y ?? ""}
                  label={gateLabel}
                  densityStyle={spec.densityStyle}
                  cmap={spec.cmap}
                  onShapeChange={userShape}
                  onFinish={userFinish}
                />
              ) : (
                <PlotCanvas data={data} width={320} height={300} transform={transform}
                  densityStyle={spec.densityStyle} cmap={spec.cmap} />
              )}
            </ZoomPanLayer>

            {busy && <span className="plot-busy">{T("updating…")}</span>}

            {axisMenu && (
              <AxisMenu
                axis={axisMenu}
                sampleId={sampleId}
                value={axisMenu === "x" ? x : y}
                onPick={(raw) => setChannel(axisMenu, raw)}
                onClose={() => setAxisMenu(null)}
              />
            )}

            {rangeMenu && (
              <RangeMenu
                axis={rangeMenu}
                transform={transform}
                current={
                  rangeMenu === "x"
                    ? [data.x_min, data.x_max]
                    : [(data as DensityData).y_min, (data as DensityData).y_max]
                }
                onApply={(r) => {
                  const base: View = { ...(view ?? {}) };
                  if (r) base[rangeMenu] = r;
                  else delete base[rangeMenu];
                  onChange({ view: base.x || base.y ? base : null });
                }}
                onClose={() => setRangeMenu(null)}
              />
            )}
          </div>
        )}

        {data && (
          <p
            className="muted plot-footer"
            title={T("Click the tick labels to set the range, the axis title to change channel. Drag to pan, double-click to reset.")}
          >
            {data.n.toLocaleString()} events
            {data.kind === "histogram" && (data.n_below ?? 0) > 0 && (
              <span title={T("Events left of the visible range (e.g. ~0 / negative values). An open-ended gate includes them.")}>
                {" "}· ◀ {data.n_below!.toLocaleString()} off-scale low
              </span>
            )}
            {data.kind === "histogram" && (data.n_above ?? 0) > 0 && (
              <span title={T("Events right of the visible range.")}>
                {" "}· {data.n_above!.toLocaleString()} off-scale high ▶
              </span>
            )}
            {spec.view ? " · zoomed" : ""}
            {data.kind === "histogram" && data.median != null && (
              <span className="pop-mfi" title={T("MFI of the plotted population (inside the parent gates), raw values")}>
                {" "}· MFI med <b>{fmtMfi(data.median)}</b>
                {data.geo_mean != null && <> / geo <b>{fmtMfi(data.geo_mean)}</b></>}
              </span>
            )}
          </p>
        )}

        {data && x && (kind === "histogram" || y) && (
          <ExportControls
            spec={spec}
            view={view}
            parentGates={parentChain}
            ownGate={ownGate && shape ? { ...ownGate, ...shape } : ownGate}
          />
        )}

        {completed && stats && (
          <div className="gate-stats">
            <div className="gate-stat-line">
              {ownGate && (
                <input
                  className="gate-name-edit"
                  value={ownGate.name}
                  onChange={(e) => onRenameGate(ownGate.id, e.target.value)}
                  title={T("Rename this gate")}
                />
              )}
              <span>
                <b>{stats.percent.toFixed(2)}%</b>{" "}
                <span className="muted">({stats.n_in.toLocaleString()} / {stats.n_parent.toLocaleString()})</span>
              </span>
              <button className="link-btn" title={T("Open a new plot gated on this population")} onClick={onCreateChild}>
                {T("↳ child")}
              </button>
              <button className="link-btn" onClick={() => setShowMfi(!showMfi)}>
                {showMfi ? "▾" : "▸"} MFI
              </button>
            </div>
            {ownGate && (hasOverride || perSample) && (
              <div className="gate-stat-line per-sample-line">
                {hasOverride ? (
                  <>
                    <span className="adjusted-badge" title={T("This sample uses its own range for this gate")}>{T("* adjusted for this sample")}</span>
                    <button className="link-btn" onClick={() => onResetSample?.(ownGate.id)} title={T("Use the common range again")}>{T("↺ use common")}</button>
                    <button className="link-btn" onClick={() => {
                      if (window.confirm(`Use this sample's ${ownGate.name} range for ALL samples (clears every per-sample adjustment of this gate)?`)) onApplyToAll?.(ownGate.id);
                    }} title={T("Make this range the common range")}>{T("⇪ apply to all samples")}</button>
                  </>
                ) : (
                  <span className="muted">{T("Common range · edits now apply to:")} <b>{scopeLabel}</b></span>
                )}
              </div>
            )}
            {showMfi && <table className="gate-stat-table">
              <thead>
                <tr><th>{T("Channel")}</th><th>{T("Median")}</th><th>{T("Geo-mean")}</th></tr>
              </thead>
              <tbody>
                {stats.channel_stats.map((c) => (
                  <tr key={c.channel}>
                    <td>{T(c.label)}</td>
                    <td>{c.median != null ? c.median.toFixed(1) : "—"}</td>
                    <td>{c.geo_mean != null ? c.geo_mean.toFixed(1) : "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>}
          </div>
        )}
      </div>
    </div>
  );
}


// Nature-quality export for one plot: pick format, toggle axis labels / count,
// optionally include the drawn gate outline, then download.
function ExportControls({
  spec,
  view,
  parentGates,
  ownGate,
}: {
  spec: PlotSpec;
  view: View | null;
  parentGates: Record<string, unknown>[];
  ownGate?: Gate;
}) {
  const [open, setOpen] = useState(false);
  const [fmt, setFmt] = useState("pdf");
  const [axisLabels, setAxisLabels] = useState(true);
  const [count, setCount] = useState(true);
  const [withGate, setWithGate] = useState(true);
  const [colorbar, setColorbar] = useState(true);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  async function download() {
    if (!spec.x) return;
    setBusy(true);
    setErr("");
    try {
      const blob = await api.exportFigure({
        sample_id: spec.sampleId,
        kind: spec.kind,
        x: spec.x,
        y: spec.y ?? undefined,
        transform: spec.transform,
        parent_gates: parentGates,
        gate: withGate && ownGate ? toBackendGate(ownGate) : undefined,
        fmt,
        show_axis_labels: axisLabels,
        show_count: count,
        // Export what is on screen, including the current zoom.
        x_range: view?.x,
        y_range: spec.kind === "density" ? view?.y : undefined,
        show_colorbar: colorbar,
        density_style: spec.densityStyle ?? "pseudocolor",
        cmap: spec.cmap ?? "viridis",
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `flowscope_plot.${fmt}`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="export-controls">
      <button className="link-btn" onClick={() => setOpen(!open)}>
        {open ? "▾" : "▸"} Export figure (Nature style)
      </button>
      {open && (
        <div className="export-body">
          <div className="export-row">
            <label className="muted">{T("Format")}</label>
            <select value={fmt} onChange={(e) => setFmt(e.target.value)}>
              {["pdf", "svg", "png", "tiff"].map((f) => (
                <option key={f} value={f}>{f.toUpperCase()}</option>
              ))}
            </select>
          </div>
          <label className="export-check">
            <input type="checkbox" checked={axisLabels} onChange={(e) => setAxisLabels(e.target.checked)} />
            {T("Axis labels")}
          </label>
          <label className="export-check">
            <input type="checkbox" checked={count} onChange={(e) => setCount(e.target.checked)} />
            {T("Count / colorbar label")}
          </label>
          {spec.kind === "density" && (
            <label className="export-check">
              <input type="checkbox" checked={colorbar} onChange={(e) => setColorbar(e.target.checked)} />
              {T("Colour scale (right)")}
            </label>
          )}
          {ownGate && (
            <label className="export-check">
              <input type="checkbox" checked={withGate} onChange={(e) => setWithGate(e.target.checked)} />
              {T("Draw gate outline")}
            </label>
          )}
          <button className="seg" onClick={download} disabled={busy}>
            {busy ? "Rendering…" : "⬇ Download"}
          </button>
          {err && <div className="banner error">Error: {err}</div>}
        </div>
      )}
    </div>
  );
}


// Small popover opened by clicking an axis label: pick the channel for that
// axis (detector dropdown + A/H/W buttons). Closes on outside click or Esc.
function AxisMenu({
  axis,
  sampleId,
  value,
  onPick,
  onClose,
}: {
  axis: "x" | "y";
  sampleId: string;
  value: string | null;
  onPick: (raw: string) => void;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const closeRef = useRef<() => void>(onClose);
  closeRef.current = onClose;

  useEffect(() => {
    function onDown(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) closeRef.current();
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") closeRef.current();
    }
    // Defer so the click that opened the menu does not immediately close it.
    const t = window.setTimeout(() => document.addEventListener("mousedown", onDown), 0);
    document.addEventListener("keydown", onKey);
    return () => {
      window.clearTimeout(t);
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, []);

  return (
    <div ref={ref} className={`axis-menu axis-menu-${axis}`}>
      <div className="axis-menu-head">
        <span>{axis === "x" ? "X axis" : "Y axis"}</span>
        <button className="icon-btn" title={T("Close")} onClick={onClose}>✕</button>
      </div>
      <ChannelPicker sampleId={sampleId} label={T("Channel")} value={value} onChange={onPick} />
    </div>
  );
}


// --- axis range editor ---------------------------------------------------
// Inputs are in RAW units for linear / log10 / asinh (e.g. 10 and 1e6 for a
// log10 axis) and converted to display units; logicle has no simple inverse,
// so it is edited in display units.

const ASINH_COFACTOR = 150; // must match backend TRANSFORM_DEFAULTS

function toRaw(d: number, transform: string): number {
  if (transform === "log10") return Math.pow(10, d);
  if (transform === "asinh") return Math.sinh(d) * ASINH_COFACTOR;
  return d;
}

function toDisplay(r: number, transform: string): number | null {
  if (!isFinite(r)) return null;
  if (transform === "log10") return r > 0 ? Math.log10(r) : null;
  if (transform === "asinh") return Math.asinh(r / ASINH_COFACTOR);
  return r;
}

function fmtRaw(v: number, transform: string): string {
  if (transform === "log10") {
    const e = Math.log10(v);
    if (Math.abs(e - Math.round(e)) < 1e-6) return `1e${Math.round(e)}`;
  }
  if (Math.abs(v) >= 1e5) return v.toExponential(2);
  return String(+v.toPrecision(4));
}

const RAW_EDITABLE = new Set(["linear", "log10", "asinh"]);
const LOG_PRESETS: [number, number][] = [[0, 6], [1, 6], [2, 6], [1, 7]];
const SUP_DIGITS = "⁰¹²³⁴⁵⁶⁷⁸⁹";

function RangeMenu({
  axis,
  transform,
  current,
  onApply,
  onClose,
}: {
  axis: "x" | "y";
  transform: string;
  current: [number, number];   // display units
  onApply: (r: [number, number] | null) => void;   // null = default range
  onClose: () => void;
}) {
  const raw = RAW_EDITABLE.has(transform);
  const show = (d: number) => (raw ? fmtRaw(toRaw(d, transform), transform) : String(+d.toPrecision(4)));
  const [lo, setLo] = useState(show(current[0]));
  const [hi, setHi] = useState(show(current[1]));
  const [err, setErr] = useState("");
  const ref = useRef<HTMLDivElement>(null);
  const closeRef = useRef<() => void>(onClose);
  closeRef.current = onClose;

  useEffect(() => {
    function onDown(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) closeRef.current();
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") closeRef.current();
    }
    const t = window.setTimeout(() => document.addEventListener("mousedown", onDown), 0);
    document.addEventListener("keydown", onKey);
    return () => {
      window.clearTimeout(t);
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, []);

  function apply() {
    const a = parseFloat(lo);
    const b = parseFloat(hi);
    const da = raw ? toDisplay(a, transform) : isFinite(a) ? a : null;
    const db = raw ? toDisplay(b, transform) : isFinite(b) ? b : null;
    if (da === null || db === null || da === db) {
      setErr(transform === "log10" ? "Enter two different values > 0 (e.g. 10, 1e6)" : "Enter two different numbers");
      return;
    }
    onApply(da < db ? [da, db] : [db, da]);
    onClose();
  }

  return (
    <div ref={ref} className={`axis-menu range-menu range-menu-${axis}`}>
      <div className="axis-menu-head">
        <span>{axis.toUpperCase()} range{raw ? "" : ` (${transform} units)`}</span>
        <button className="icon-btn" title={T("Close")} onClick={onClose}>✕</button>
      </div>
      <div className="range-inputs" onKeyDown={(e) => { if (e.key === "Enter") apply(); }}>
        <input value={lo} onChange={(e) => setLo(e.target.value)} autoFocus aria-label="Minimum" />
        <span className="muted">–</span>
        <input value={hi} onChange={(e) => setHi(e.target.value)} aria-label="Maximum" />
      </div>
      {transform === "log10" && (
        <div className="param-buttons range-presets">
          {LOG_PRESETS.map(([a, b]) => (
            <button key={`${a}-${b}`} className="seg" onClick={() => { onApply([a, b]); onClose(); }}>
              10{SUP_DIGITS[a]}–10{SUP_DIGITS[b]}
            </button>
          ))}
        </div>
      )}
      {err && <div className="range-err">{err}</div>}
      <div className="range-actions">
        <button className="link-btn" title={T("Back to the default range")} onClick={() => { onApply(null); onClose(); }}>{T("Reset")}</button>
        <button className="seg active" onClick={apply}>{T("Apply")}</button>
      </div>
    </div>
  );
}


// Sample dropdown grouped by origin / group, with ◀ ▶ to step through samples.
function SampleSelect({
  samples,
  value,
  onChange,
}: {
  samples: SampleMeta[];
  value: string;
  onChange: (sid: string) => void;
}) {
  const sections = new Map<string, SampleMeta[]>();
  for (const s of samples) {
    const key = `${s.origin ?? "—"} / ${s.group ?? "ungrouped"}`;
    if (!sections.has(key)) sections.set(key, []);
    sections.get(key)!.push(s);
  }
  // Step in the same order as the dropdown shows.
  const ordered = [...sections.values()].flat();
  const idx = ordered.findIndex((s) => s.id === value);
  const step = (d: number) => {
    if (ordered.length === 0) return;
    const i = idx < 0 ? 0 : (idx + d + ordered.length) % ordered.length;
    onChange(ordered[i].id);
  };
  return (
    <div className="sample-select">
      <button className="seg icon" title={T("Previous sample")} onClick={() => step(-1)}>◀</button>
      <select className="ctl-sample" title={T("Sample")} value={value} onChange={(e) => onChange(e.target.value)}>
        {[...sections.entries()].map(([key, items]) => (
          <optgroup key={key} label={key}>
            {items.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}{s.subgroup ? ` · ${s.subgroup}` : ""}
              </option>
            ))}
          </optgroup>
        ))}
      </select>
      <button className="seg icon" title={T("Next sample")} onClick={() => step(1)}>▶</button>
    </div>
  );
}
