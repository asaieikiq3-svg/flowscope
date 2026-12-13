import { useEffect, useState } from "react";
import {
  api,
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
}

const DENSITY_TOOLS: GateKind[] = ["polygon", "rectangle", "ellipse", "quadrant"];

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
  onArmDrag,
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
  onArmDrag: () => void;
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

  useEffect(() => {
    if (!sampleId || !x) return;
    if (kind === "density" && !y) return;
    let alive = true;
    setBusy(true);
    setErr("");
    api
      .plot({
        sample_id: sampleId, kind, x, y: y ?? undefined, transform, bins: 256,
        parent_gates: parentChain,
      })
      .then((d) => alive && setData(d))
      .catch((e) => alive && setErr((e as Error).message))
      .finally(() => alive && setBusy(false));
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sampleId, kind, x, y, transform, chainKey]);

  useEffect(() => {
    resetGate();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sampleId, x, y, transform, chainKey, kind]);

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
      <div className="plot-card-header">
        <span className="drag-handle" title="Drag to reorder" onMouseDown={onArmDrag}>⠿</span>
        <span className="plot-card-title">
          {kind === "density" ? "Density" : "Histogram"}
          {sample ? ` · ${sample.name}` : ""}
          {parentGateId && (
            <span className="parent-badge" title="Gated on">
              ↳ {gates.find((g) => g.id === parentGateId)?.name ?? "?"}
            </span>
          )}
        </span>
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
        {busy && <p className="muted">Rendering…</p>}

        {data && !busy && data.kind === "histogram" && (
          <>
            {editing && (
              <div className="gate-hint muted">
                Drag across the histogram to set a range. Drag the edges to adjust.
                {" "}<button className="link-btn" onClick={resetGate}>reset</button>
              </div>
            )}
            <HistogramGate
              data={data as HistogramData}
              editing={editing}
              shape={shape}
              transform={transform}
              xChannel={x ?? ""}
              onShapeChange={setShape}
              onFinish={() => setCompleted(true)}
            />
          </>
        )}

        {data && !busy && data.kind === "density" && (
          <>
            {editing && (
              <div className="gate-hint muted">
                {tool === "polygon"
                  ? "Click to add points; click the first point (or double-click) to close."
                  : tool === "quadrant"
                  ? "Click to place the crosshair."
                  : "Drag to draw; drag the handle to resize."}
                {" "}<button className="link-btn" onClick={resetGate}>reset</button>
              </div>
            )}
            {editing || shape ? (
              <GatePlot
                data={data as DensityData}
                tool={tool}
                shape={shape}
                editing={editing}
                transform={transform}
                xChannel={x ?? ""}
                yChannel={y ?? ""}
                onShapeChange={setShape}
                onFinish={() => setCompleted(true)}
              />
            ) : (
              <PlotCanvas data={data} width={320} height={300} />
            )}
          </>
        )}

        {data && <p className="muted">{data.n.toLocaleString()} events</p>}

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
