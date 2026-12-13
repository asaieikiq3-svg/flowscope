import { useEffect, useState } from "react";
import {
  api,
  type DensityData,
  type GateStats,
  type ParentGate,
  type PlotData,
  type SampleMeta,
} from "./api";
import { ChannelPicker } from "./ChannelPicker";
import { PlotCanvas } from "./PlotCanvas";
import { DensityGatePlot, type Pt } from "./DensityGatePlot";

export interface PlotSpec {
  pid: number;
  sampleId: string;
  kind: "density" | "histogram";
  x: string | null;
  y: string | null;
  transform: string;
  parentGates: ParentGate[]; // ancestor chain (gating tree); [] at top level
  depth: number;             // 0 at top level, 1 for a child, etc.
}

// One plot: controls, server-computed data, canvas, and (for density) a polygon
// gating tool with live stats.
export function PlotCard({
  spec,
  samples,
  transforms,
  onChange,
  onDelete,
  onCreateChild,
  onArmDrag,
}: {
  spec: PlotSpec;
  samples: SampleMeta[];
  transforms: string[];
  onChange: (patch: Partial<PlotSpec>) => void;
  onDelete: () => void;
  onCreateChild: (parentGate: ParentGate) => void;
  onArmDrag: () => void;
}) {
  const [data, setData] = useState<PlotData | null>(null);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(true);

  // Gating state (density only).
  const [gating, setGating] = useState(false);
  const [polygon, setPolygon] = useState<Pt[]>([]);
  const [closed, setClosed] = useState(false);
  const [stats, setStats] = useState<GateStats | null>(null);

  const { sampleId, kind, x, y, transform } = spec;

  useEffect(() => {
    if (!sampleId || !x) return;
    if (kind === "density" && !y) return;
    let alive = true;
    setBusy(true);
    setErr("");
    api
      .plot({
        sample_id: sampleId, kind, x, y: y ?? undefined, transform, bins: 256,
        parent_gates: spec.parentGates,
      })
      .then((d) => alive && setData(d))
      .catch((e) => alive && setErr((e as Error).message))
      .finally(() => alive && setBusy(false));
    return () => {
      alive = false;
    };
  }, [sampleId, kind, x, y, transform, spec.parentGates]);

  // Reset the gate if the plot's data source changes.
  useEffect(() => {
    resetGate();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sampleId, x, y, transform]);

  function resetGate() {
    setPolygon([]);
    setClosed(false);
    setStats(null);
  }

  // Once closed, (re)compute stats whenever the polygon changes — so dragging a
  // vertex updates the counts live. Debounced slightly to avoid a request per
  // mouse-move frame.
  useEffect(() => {
    if (!closed || polygon.length < 3 || !x || !y) return;
    const handle = setTimeout(() => {
      api
        .gateStats({
          sample_id: sampleId,
          x,
          y,
          transform,
          vertices: polygon.map((p) => [p.x, p.y]),
          parent_gates: spec.parentGates,
        })
        .then(setStats)
        .catch((e) => setErr((e as Error).message));
    }, 150);
    return () => clearTimeout(handle);
  }, [closed, polygon, sampleId, x, y, transform, spec.parentGates]);

  const sample = samples.find((s) => s.id === sampleId);

  return (
    <div className="plot-card">
      <div className="plot-card-header">
        <span
          className="drag-handle"
          title="Drag to reorder"
          onMouseDown={onArmDrag}
        >
          ⠿
        </span>
        <span className="plot-card-title">
          {spec.depth > 0 && <span className="depth-badge" title="Child gate">↳{spec.depth}</span>}
          {kind === "density" ? "Density" : "Histogram"}
          {sample ? ` · ${sample.name}` : ""}
        </span>
        {kind === "density" && (
          <button
            className={gating ? "icon-btn active" : "icon-btn"}
            title={gating ? "Finish editing gate" : "Draw polygon gate"}
            onClick={() => setGating(!gating)}
          >
            ✏️
          </button>
        )}
        <button className="icon-btn" title="Settings" onClick={() => setOpen(!open)}>
          ⚙
        </button>
        <button className="icon-btn danger" title="Delete" onClick={onDelete}>
          🗑
        </button>
      </div>

      {open && (
        <div className="plot-card-controls">
          <select value={sampleId} onChange={(e) => onChange({ sampleId: e.target.value })}>
            {samples.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name} [{s.group ?? "—"}] {s.origin ? `(${s.origin})` : ""}
              </option>
            ))}
          </select>
          <div className="row-wrap">
            <ChannelPicker sampleId={sampleId} label="X" value={x} onChange={(raw) => onChange({ x: raw })} />
            {kind === "density" && (
              <ChannelPicker sampleId={sampleId} label="Y" value={y} onChange={(raw) => onChange({ y: raw })} />
            )}
            <div className="control">
              <label className="muted">Transform</label>
              <select value={transform} onChange={(e) => onChange({ transform: e.target.value })}>
                {transforms.map((t) => (
                  <option key={t} value={t}>{t}</option>
                ))}
              </select>
            </div>
          </div>
        </div>
      )}

      <div className="plot-area">
        {err && <div className="banner error">Error: {err}</div>}
        {busy && <p className="muted">Rendering…</p>}
        {data && !busy && data.kind === "histogram" && (
          <PlotCanvas data={data} width={320} height={300} />
        )}
        {data && !busy && data.kind === "density" && (
          <>
            {gating && (
              <div className="gate-hint muted">
                {closed
                  ? "Gate closed. Drag vertices to edit."
                  : "Click to add points. Click the first point (or double-click) to close."}
                {" "}
                {!closed && polygon.length >= 3 && (
                  <button className="link-btn" onClick={() => setClosed(true)}>close gate</button>
                )}
                {" "}
                <button className="link-btn" onClick={resetGate}>reset</button>
              </div>
            )}
            {gating || polygon.length > 0 ? (
              <DensityGatePlot
                data={data as DensityData}
                polygon={polygon}
                closed={closed}
                readOnly={!gating}
                onPolygonChange={setPolygon}
                onClose={() => setClosed(true)}
              />
            ) : (
              <PlotCanvas data={data} width={320} height={300} />
            )}
          </>
        )}
        {data && <p className="muted">{data.n.toLocaleString()} events</p>}

        {closed && stats && (
          <div className="gate-stats">
            <div className="gate-stat-line">
              <b>{stats.n_in.toLocaleString()}</b> / {stats.n_parent.toLocaleString()} events
              (<b>{stats.percent.toFixed(2)}%</b> of parent)
              {" "}
              <button
                className="link-btn"
                title="Open a new plot gated on this population"
                onClick={() =>
                  x && y &&
                  onCreateChild({
                    x, y, transform,
                    vertices: polygon.map((p) => [p.x, p.y]),
                  })
                }
              >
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
                    <td>{c.median.toFixed(1)}</td>
                    <td>{c.geo_mean.toFixed(1)}</td>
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
