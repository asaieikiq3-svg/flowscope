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
import {
  type Gate,
  type GateKind,
  type GateShape,
  isAncestorOrSelf,
  resolveChain,
  toBackendGate,
} from "./gates";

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
}

const DENSITY_TOOLS: GateKind[] = ["polygon", "rectangle", "ellipse", "quadrant"];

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
}: {
  spec: PlotSpec;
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
  }, [sampleId, kind, x, y, transform, chainKey, viewKey]);

  // Reset this plot's own gate only when its own axes/sample change. Editing a
  // PARENT gate (chainKey) must not wipe the child's gate; its stats are
  // recomputed by the stats effect below instead.
  useEffect(() => {
    resetGate();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sampleId, x, y, transform, kind]);

  function resetGate() {
    setShape(null);
    setCompleted(false);
    setStats(null);
  }

  // When a gate is completed, register it and (re)compute stats.
  useEffect(() => {
    if (!completed || !shape) return;
    onUpsertGate(shape);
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

  const parentOptions = gates.filter(
    (g) =>
      g.sampleId === sampleId &&
      g.id !== spec.ownGateId &&
      !(spec.ownGateId && isAncestorOrSelf(gates, g.parentId, spec.ownGateId))
  );

  return (
    <div className="plot-card">
      <div className="plot-card-header" title="Drag the header to reorder" {...headerDragProps}>
        <span className="drag-handle">⠿</span>
        <span className="plot-card-title">
          {kind === "density" ? "Density" : "Histogram"}
          {sample ? ` · ${sample.name}` : ""}
          {parentGateId && (
            <span className="parent-badge" title="Gated on">
              ↳ {gates.find((g) => g.id === parentGateId)?.name ?? "?"}
            </span>
          )}
        </span>
        {spec.view && (
          <button
            className="icon-btn"
            title="Reset zoom (or double-click the plot)"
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
        <button className="icon-btn" title="Settings" onClick={() => setOpen(!open)}>⚙</button>
        <button className="icon-btn danger" title="Delete" onClick={onDelete}>🗑</button>
      </div>

      {open && (
        <div className="plot-card-controls">
          {/* Switching sample keeps the zoom, so samples can be compared at the same range. */}
          <select value={sampleId} onChange={(e) => onChange({ sampleId: e.target.value })}>
            {samples.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name} [{s.group ?? "—"}] {s.origin ? `(${s.origin})` : ""}
              </option>
            ))}
          </select>

          <div className="control">
            <label className="muted">Parent gate</label>
            <select
              value={parentGateId ?? ""}
              onChange={(e) => onChange({ parentGateId: e.target.value || null })}
            >
              <option value="">None (all events)</option>
              {parentOptions.map((g) => (
                <option key={g.id} value={g.id}>{g.name}</option>
              ))}
            </select>
          </div>

          <div className="row-wrap">
            <ChannelPicker sampleId={sampleId} label="X" value={x} onChange={(raw) => setChannel("x", raw)} />
            {kind === "density" && (
              <ChannelPicker sampleId={sampleId} label="Y" value={y} onChange={(raw) => setChannel("y", raw)} />
            )}
            <div className="control">
              <label className="muted">Transform</label>
              <select value={transform} onChange={(e) => onChange({ transform: e.target.value, view: null })}>
                {transforms.map((t) => (
                  <option key={t} value={t}>{t}</option>
                ))}
              </select>
            </div>
          </div>

          {/* Gate shape selector (density only; histogram uses range). */}
          {kind === "density" && (
            <div className="control">
              <label className="muted">Gate shape</label>
              <div className="param-buttons">
                {DENSITY_TOOLS.map((t) => (
                  <button
                    key={t}
                    className={tool === t ? "seg active" : "seg"}
                    onClick={() => { onChange({ gateTool: t }); resetGate(); }}
                  >
                    {t}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      <div className="plot-area">
        {err && <div className="banner error">Error: {err}</div>}
        {!data && busy && <p className="muted">Rendering…</p>}

        {data && editing && (
          <div className="gate-hint muted">
            {data.kind === "histogram"
              ? "Drag to set a range; drag an edge to move one side, or inside the band to move it. Release an edge at the plot border to make it open-ended (▶ includes off-scale events)."
              : tool === "polygon"
              ? "Click to add points; click the first point (or double-click) to close."
              : tool === "quadrant"
              ? "Click to place the crosshair."
              : "Drag to draw; drag the handle to resize, the body to move."}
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
              onAxisClick={(axis) => setAxisMenu(axisMenu === axis ? null : axis)}
            >
              {data.kind === "histogram" ? (
                <HistogramGate
                  data={data as HistogramData}
                  editing={editing}
                  shape={shape}
                  transform={transform}
                  xChannel={x ?? ""}
                  onShapeChange={setShape}
                  onFinish={() => setCompleted(true)}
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
                  onShapeChange={setShape}
                  onFinish={() => setCompleted(true)}
                />
              ) : (
                <PlotCanvas data={data} width={320} height={300} transform={transform} />
              )}
            </ZoomPanLayer>

            {busy && <span className="plot-busy">updating…</span>}

            {axisMenu && (
              <AxisMenu
                axis={axisMenu}
                sampleId={sampleId}
                value={axisMenu === "x" ? x : y}
                onPick={(raw) => setChannel(axisMenu, raw)}
                onClose={() => setAxisMenu(null)}
              />
            )}
          </div>
        )}

        {data && (
          <p className="muted">
            {data.n.toLocaleString()} events
            {data.kind === "histogram" && (data.n_below ?? 0) > 0 && (
              <span title="Events left of the visible range (e.g. ~0 / negative values). An open-ended gate includes them.">
                {" "}· ◀ {data.n_below!.toLocaleString()} off-scale low
              </span>
            )}
            {data.kind === "histogram" && (data.n_above ?? 0) > 0 && (
              <span title="Events right of the visible range.">
                {" "}· {data.n_above!.toLocaleString()} off-scale high ▶
              </span>
            )}
            {spec.view ? " · zoomed (scroll to zoom, drag to pan, double-click to reset)" : " · scroll to zoom, drag to pan"}
          </p>
        )}

        {data && x && (kind === "histogram" || y) && (
          <ExportControls
            spec={spec}
            view={view}
            parentGates={parentChain}
            ownGate={ownGate}
          />
        )}

        {completed && stats && (
          <div className="gate-stats">
            {ownGate && (
              <div className="gate-name-row">
                <input
                  className="gate-name-edit"
                  value={ownGate.name}
                  onChange={(e) => onRenameGate(ownGate.id, e.target.value)}
                  title="Rename this gate"
                />
              </div>
            )}
            {/* stats body continues below */}
            <div className="gate-stat-line">
              <b>{stats.n_in.toLocaleString()}</b> / {stats.n_parent.toLocaleString()} events
              (<b>{stats.percent.toFixed(2)}%</b> of parent)
              {" "}
              <button className="link-btn" title="Open a new plot gated on this population" onClick={onCreateChild}>
                ↳ create child plot
              </button>
            </div>
            <table className="gate-stat-table">
              <thead>
                <tr><th>Channel</th><th>Median</th><th>Geo-mean</th></tr>
              </thead>
              <tbody>
                {stats.channel_stats.map((c) => (
                  <tr key={c.channel}>
                    <td>{c.label}</td>
                    <td>{c.median != null ? c.median.toFixed(1) : "—"}</td>
                    <td>{c.geo_mean != null ? c.geo_mean.toFixed(1) : "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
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
            <label className="muted">Format</label>
            <select value={fmt} onChange={(e) => setFmt(e.target.value)}>
              {["pdf", "svg", "png", "tiff"].map((f) => (
                <option key={f} value={f}>{f.toUpperCase()}</option>
              ))}
            </select>
          </div>
          <label className="export-check">
            <input type="checkbox" checked={axisLabels} onChange={(e) => setAxisLabels(e.target.checked)} />
            Axis labels
          </label>
          <label className="export-check">
            <input type="checkbox" checked={count} onChange={(e) => setCount(e.target.checked)} />
            Count / colorbar label
          </label>
          {ownGate && (
            <label className="export-check">
              <input type="checkbox" checked={withGate} onChange={(e) => setWithGate(e.target.checked)} />
              Draw gate outline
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
        <button className="icon-btn" title="Close" onClick={onClose}>✕</button>
      </div>
      <ChannelPicker sampleId={sampleId} label="Channel" value={value} onChange={onPick} />
    </div>
  );
}
