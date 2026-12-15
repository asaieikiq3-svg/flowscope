import { useEffect, useRef, useState } from "react";
import { api, type OverlayResult, type SampleMeta } from "./api";
import { ChannelPicker } from "./ChannelPicker";
import { drawTicks, PAD } from "./axes";
import { type Gate, resolveChain } from "./gates";
import { matchesQuery } from "./SampleTree";
import { colorAt, colorsFor, PaletteEditor, usePalette } from "./palette";
import { GroupSelectorControls, useGroupSelection } from "./groupSelect";
import { T } from "./i18n";

// On the dark screen, pure black curves would be invisible.
const screenColor = (c: string) => (/^#0{3}(0{3})?$/i.test(c) ? "#bbbbbb" : c);

// Histogram overlay: several samples (or pooled groups) on one axis, gated
// with the same (shared) gate chain, normalised to % of max by default.

const W = 560;
const H = 300;

// samples: pick individual samples. pooled: one curve per group / subgroup /
// combination, pooling all events of its samples (same selector as Group stats).
type Mode = "samples" | "pooled";

export function OverlayPanel({ samples, gates }: { samples: SampleMeta[]; gates: Gate[] }) {
  const [gateId, setGateId] = useState("");
  const [channel, setChannel] = useState<string | null>(null);
  const [transform, setTransform] = useState("log10");
  const [transforms, setTransforms] = useState<string[]>(["linear", "log10", "asinh", "logicle"]);
  const [mode, setMode] = useState<Mode>("samples");
  const [picked, setPicked] = useState<string[]>([]);       // sample ids, in pick order
  const sel = useGroupSelection(samples);
  const [query, setQuery] = useState("");
  const [normalize, setNormalize] = useState<"none" | "max" | "area">("max");
  const [offset, setOffset] = useState(false);
  const [fill, setFill] = useState(true);
  const [range, setRange] = useState<[number, number]>([1, 6]);   // log10 exponents
  const [res, setRes] = useState<OverlayResult | null>(null);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [fmt, setFmt] = useState("pdf");
  const [bins, setBins] = useState(128);
  const [smooth, setSmooth] = useState(1.5);      // Gaussian sigma in bins
  const [lineWidth, setLineWidth] = useState(0.75);
  const [colors, setColors] = usePalette("overlay");

  useEffect(() => {
    api.transforms().then((r) => setTransforms(r.transforms)).catch(() => {});
  }, []);

  // Default channel: first fluorescence detector (-A).
  useEffect(() => {
    if (channel || samples.length === 0) return;
    api.channels(samples[0].id).then((r) => {
      const d = r.detectors.find((x) => !/^(FSC|SSC|time)/i.test(x.detector)) ?? r.detectors[0];
      if (d) setChannel(d.params.includes("A") ? `${d.detector}-A` : d.params[0] ? `${d.detector}-${d.params[0]}` : d.detector);
    }).catch(() => {});
  }, [samples, channel]);

  // Drop picks that no longer exist (deleted gate, renamed group, ...).
  useEffect(() => {
    if (gateId && !gates.some((g) => g.id === gateId)) setGateId("");
  }, [gates, gateId]);

  const validPicked = picked.filter((p) => samples.some((s) => s.id === p));

  const series =
    mode === "samples"
      ? validPicked.map((p) => {
          const s = samples.find((x) => x.id === p)!;
          // Same names in several groups/days: add group and folder to the label.
          const dup = samples.filter((x) => x.name === s.name).length > 1;
          return { label: dup ? `${s.name} (${s.group ?? "—"}, ${s.origin ?? "—"})` : s.name, sample_ids: [p] };
        })
      : sel.categories
          .map((c) => ({ label: c, sample_ids: sel.samplesFor(c).map((s) => s.id) }))
          .filter((sr) => sr.sample_ids.length > 0);
  const chain = gateId ? resolveChain(gates, gateId) : [];
  const xRange: [number, number] | undefined = transform === "log10" ? range : undefined;
  const req = channel
    ? { series, channel, transform, gate_chain: chain, x_range: xRange, normalize, bins, smooth,
        colors: colorsFor(colors, series.length), line_width: lineWidth }
    : null;
  const reqKey = JSON.stringify(req);

  useEffect(() => {
    if (!req || series.length === 0) { setRes(null); return; }
    let alive = true;
    const t = setTimeout(() => {
      setBusy(true);
      setErr("");
      api.overlay(req)
        .then((r) => alive && setRes(r))
        .catch((e) => alive && setErr((e as Error).message))
        .finally(() => alive && setBusy(false));
    }, 250);
    return () => { alive = false; clearTimeout(t); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reqKey]);

  const toggle = (p: string) =>
    setPicked((prev) => (prev.includes(p) ? prev.filter((x) => x !== p) : [...prev, p]));

  async function download() {
    if (!req) return;
    try {
      const blob = await api.overlayFigure({ ...req, fmt, offset, fill });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `flowscope_overlay.${fmt}`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (e) {
      setErr((e as Error).message);
    }
  }

  const visibleSamples = samples.filter((s) => matchesQuery(s, query));
  const colorOf = (i: number) => screenColor(colorAt(colors, i));

  return (
    <div className="overlay-panel">
      <div className="stats-controls">
        <select value={gateId} onChange={(e) => setGateId(e.target.value)} title={T("Population (gate)")}>
          <option value="">{T("All events")}</option>
          {gates.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
        </select>
        {samples[0] && <ChannelPicker sampleId="*" label={T("Channel")} value={channel} onChange={setChannel} />}
        <select value={transform} onChange={(e) => setTransform(e.target.value)} title={T("Transform")}>
          {transforms.map((t) => <option key={t} value={t}>{t}</option>)}
        </select>
        {transform === "log10" && (
          <span className="muted">
            10^
            <select value={range[0]} onChange={(e) => setRange([Number(e.target.value), range[1]])}>
              {[-1, 0, 1, 2, 3, 4, 5].map((n) => <option key={n} value={n}>{n}</option>)}
            </select>
            {" "}– 10^
            <select value={range[1]} onChange={(e) => setRange([range[0], Number(e.target.value)])}>
              {[3, 4, 5, 6, 7, 8].filter((n) => n > range[0]).map((n) => <option key={n} value={n}>{n}</option>)}
            </select>
          </span>
        )}
        <select value={normalize} onChange={(e) => setNormalize(e.target.value as "none" | "max" | "area")} title={T("Y axis")}>
          <option value="max">{T("% of max")}</option>
          <option value="none">{T("count")}</option>
          <option value="area">{T("area-normalised")}</option>
        </select>
        <label className="export-check"><input type="checkbox" checked={offset} onChange={(e) => setOffset(e.target.checked)} /> {T("offset")}</label>
        <label className="export-check"><input type="checkbox" checked={fill} onChange={(e) => setFill(e.target.checked)} /> {T("fill")}</label>
      </div>

      <div className="stats-controls">
        <span className="muted">{T("Bins")}</span>
        <select value={bins} onChange={(e) => setBins(Number(e.target.value))}>
          {[64, 128, 256, 512].map((b) => <option key={b} value={b}>{b}</option>)}
        </select>
        <span className="muted" title={T("Gaussian smoothing (sigma in bins). 0 = raw histogram")}>{T("Smoothing")}</span>
        <input type="range" min={0} max={6} step={0.5} value={smooth} onChange={(e) => setSmooth(Number(e.target.value))} />
        <span className="muted">{smooth === 0 ? "off" : smooth}</span>
        <span className="muted">{T("Line (pt, figure)")}</span>
        <select value={lineWidth} onChange={(e) => setLineWidth(Number(e.target.value))}>
          {[0.5, 0.75, 1, 1.5].map((w) => <option key={w} value={w}>{w}</option>)}
        </select>
      </div>
      <PaletteEditor colors={colors} onChange={setColors} labels={series.map((s) => s.label)} />

      <div className="stats-controls">
        <div className="param-buttons">
          <button className={mode === "samples" ? "seg active" : "seg"} onClick={() => setMode("samples")}>{T("by sample")}</button>
          <button className={mode === "pooled" ? "seg active" : "seg"} onClick={() => setMode("pooled")}>{T("by group / subgroup (pooled)")}</button>
        </div>
        {mode === "samples" && (
          <input type="text" className="small-input" placeholder={T("Search samples")} value={query} onChange={(e) => setQuery(e.target.value)} />
        )}
        {mode === "samples" && validPicked.length > 0 && <button className="link-btn" onClick={() => setPicked([])}>clear ({validPicked.length})</button>}
      </div>

      {mode === "pooled" && (
        <GroupSelectorControls sel={sel} colorOf={colorOf} orderHint="Click to include / exclude a curve, drag to reorder" />
      )}

      {mode === "samples" && (
        <SamplePicker samples={visibleSamples} expandAll={!!query} picked={validPicked} colorOf={colorOf} onToggle={toggle}
          onSet={(ids, on) => setPicked((prev) => on ? [...prev, ...ids.filter((x) => !prev.includes(x))] : prev.filter((x) => !ids.includes(x)))} />
      )}

      {err && <div className="banner error">Error: {err}</div>}
      {!channel && <p className="muted">{T("Pick a channel.")}</p>}
      {series.length === 0 && <p className="muted">{mode === "samples" ? "Click samples to overlay them." : "Include at least one group / subgroup."}</p>}

      {res && series.length > 0 && (
        <div className={busy ? "stats-result stale" : "stats-result"}>
          <OverlayCanvas res={res} transform={transform} offset={offset} fill={fill} colorOf={colorOf} />
          <div className="stats-right">
            <table className="mgr-table">
              <thead><tr><th></th><th>{T("Series")}</th><th>{T("Events")}</th><th>{T("Median")}</th><th>{T("Geo-mean")}</th></tr></thead>
              <tbody>
                {res.series.map((s, i) => (
                  <tr key={`${s.label}-${i}`}>
                    <td><span className="swatch" style={{ background: colorOf(i) }} /></td>
                    <td>{s.label}{s.skipped.length > 0 && <span className="muted" title={s.skipped.join(", ")}> ({s.skipped.length} skipped)</span>}</td>
                    <td>{s.n.toLocaleString()}</td>
                    <td>{s.median != null ? s.median.toFixed(1) : "—"}</td>
                    <td>{s.geo_mean != null ? s.geo_mean.toFixed(1) : "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="mgr-row stats-actions">
              <select value={fmt} onChange={(e) => setFmt(e.target.value)}>
                {["pdf", "svg", "png", "tiff"].map((f) => <option key={f} value={f}>{f.toUpperCase()}</option>)}
              </select>
              <button className="seg" onClick={download}>{T("⬇ Figure (Nature)")}</button>
              {busy && <span className="muted">{T("Computing…")}</span>}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function OverlayCanvas({ res, transform, offset, fill, colorOf }: {
  res: OverlayResult; transform: string; offset: boolean; fill: boolean; colorOf: (i: number) => string;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const cv = ref.current;
    const ctx = cv?.getContext("2d");
    if (!cv || !ctx) return;
    const dpr = window.devicePixelRatio || 1;
    cv.width = W * dpr;
    cv.height = H * dpr;
    cv.style.width = `${W}px`;
    cv.style.height = `${H}px`;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    const pw = W - PAD.left - PAD.right;
    const ph = H - PAD.top - PAD.bottom;
    ctx.fillStyle = "#0b0d12";
    ctx.fillRect(PAD.left, PAD.top, pw, ph);

    const n = res.series.length;
    const peak = Math.max(1e-12, ...res.series.map((s) => Math.max(0, ...s.y)));
    const step = offset ? peak * 0.6 : 0;
    const top = peak + step * (n - 1);
    const bins = res.edges.length - 1;
    const xOf = (i: number) => PAD.left + ((i + 0.5) / bins) * pw;
    const yOf = (v: number) => PAD.top + ph - (v / top) * ph;

    // Draw back-to-front so the first series is on top.
    for (let k = n - 1; k >= 0; k--) {
      const s = res.series[k];
      const base = offset ? (n - 1 - k) * step : 0;
      const c = colorOf(k);
      ctx.beginPath();
      s.y.forEach((v, i) => (i ? ctx.lineTo(xOf(i), yOf(v + base)) : ctx.moveTo(xOf(i), yOf(v + base))));
      if (fill) {
        ctx.save();
        ctx.lineTo(xOf(bins - 1), yOf(base));
        ctx.lineTo(xOf(0), yOf(base));
        ctx.closePath();
        ctx.globalAlpha = 0.18;
        ctx.fillStyle = c;
        ctx.fill();
        ctx.restore();
        ctx.beginPath();
        s.y.forEach((v, i) => (i ? ctx.lineTo(xOf(i), yOf(v + base)) : ctx.moveTo(xOf(i), yOf(v + base))));
      }
      ctx.strokeStyle = c;
      ctx.lineWidth = 1.5;
      ctx.lineJoin = "round";
      ctx.stroke();
    }

    ctx.strokeStyle = "#444a57";
    ctx.lineWidth = 1;
    ctx.strokeRect(PAD.left, PAD.top, pw, ph);
    drawTicks(ctx, { width: W, height: H, transform, x: [res.x_min, res.x_max] });
    ctx.fillStyle = "#c7ccd6";
    ctx.font = "12px Arial";
    ctx.textAlign = "center";
    ctx.fillText(res.x_label, PAD.left + pw / 2, H - 10);
    ctx.save();
    ctx.translate(12, PAD.top + ph / 2);
    ctx.rotate(-Math.PI / 2);
    ctx.fillText(res.y_label, 0, 0);
    ctx.restore();
  }, [res, transform, offset, fill, colorOf]);
  return <canvas ref={ref} className="plot-canvas" />;
}

// Folder ▸ group ▸ samples, each level collapsible, with all / none per group.
function SamplePicker({
  samples,
  picked,
  colorOf,
  onToggle,
  onSet,
  expandAll = false,
}: {
  expandAll?: boolean;          // searching: show every match
  samples: SampleMeta[];
  picked: string[];
  colorOf: (i: number) => string;
  onToggle: (id: string) => void;
  onSet: (ids: string[], on: boolean) => void;
}) {
  const tree = new Map<string, Map<string, SampleMeta[]>>();
  for (const s of samples) {
    const o = s.origin ?? "—";
    const g = s.group ?? "ungrouped";
    if (!tree.has(o)) tree.set(o, new Map());
    const m = tree.get(o)!;
    if (!m.has(g)) m.set(g, []);
    m.get(g)!.push(s);
  }
  const [open, setOpen] = useState<Set<string>>(() => new Set(tree.size === 1 ? [...tree.keys()] : []));
  const toggleOpen = (k: string) => setOpen((prev) => { const n = new Set(prev); if (n.has(k)) n.delete(k); else n.add(k); return n; });
  const count = (list: SampleMeta[]) => list.filter((s) => picked.includes(s.id)).length;

  return (
    <div className="sample-picker">
      {[...tree.entries()].map(([o, groups]) => {
        const all = [...groups.values()].flat();
        const n = count(all);
        const oOpen = expandAll || open.has(o);
        return (
          <div key={o} className="sp-folder">
            <div className="sp-row">
              <button className="sp-twisty" onClick={() => toggleOpen(o)}>{oOpen ? "▾" : "▸"}</button>
              <span className="sp-name" onClick={() => toggleOpen(o)}>📁 {o}</span>
              <span className="muted">{n ? `${n} / ` : ""}{all.length}</span>
              <button className="link-btn" onClick={() => onSet(all.map((s) => s.id), true)}>{T("all")}</button>
              <button className="link-btn" onClick={() => onSet(all.map((s) => s.id), false)}>{T("none")}</button>
            </div>
            {oOpen && [...groups.entries()].map(([g, items]) => {
              const k = `${o}|${g}`;
              const gOpen = expandAll || open.has(k);
              const gn = count(items);
              return (
                <div key={k} className="sp-group">
                  <div className="sp-row">
                    <button className="sp-twisty" onClick={() => toggleOpen(k)}>{gOpen ? "▾" : "▸"}</button>
                    <span className="sp-name group-name" onClick={() => toggleOpen(k)}>{g}</span>
                    <span className="muted">{gn ? `${gn} / ` : ""}{items.length}</span>
                    <button className="link-btn" onClick={() => onSet(items.map((s) => s.id), true)}>{T("all")}</button>
                    <button className="link-btn" onClick={() => onSet(items.map((s) => s.id), false)}>{T("none")}</button>
                  </div>
                  {gOpen && (
                    <div className="group-chips sp-items">
                      {items.map((s) => {
                        const i = picked.indexOf(s.id);
                        return (
                          <button key={s.id} className={i >= 0 ? "chip" : "chip off"} title={`${s.name} · ${s.subgroup ?? "—"}`}
                            style={i >= 0 ? { borderColor: colorOf(i) } : undefined} onClick={() => onToggle(s.id)}>
                            {i >= 0 && <span className="swatch" style={{ background: colorOf(i) }} />}{s.name}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        );
      })}
      {samples.length === 0 && <p className="muted">{T("No sample matches the search.")}</p>}
    </div>
  );
}
