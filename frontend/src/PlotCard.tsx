import { useEffect, useState } from "react";
import { api, type PlotData, type SampleMeta } from "./api";
import { ChannelPicker } from "./ChannelPicker";
import { PlotCanvas } from "./PlotCanvas";

export interface PlotSpec {
  pid: number;
  sampleId: string;
  kind: "density" | "histogram";
  x: string | null;
  y: string | null;
  transform: string;
}

// One plot: its own controls (collapsible), server-computed data, and canvas.
export function PlotCard({
  spec,
  samples,
  transforms,
  onChange,
  onDelete,
}: {
  spec: PlotSpec;
  samples: SampleMeta[];
  transforms: string[];
  onChange: (patch: Partial<PlotSpec>) => void;
  onDelete: () => void;
}) {
  const [data, setData] = useState<PlotData | null>(null);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(true);

  const { sampleId, kind, x, y, transform } = spec;

  useEffect(() => {
    if (!sampleId || !x) return;
    if (kind === "density" && !y) return;
    let alive = true;
    setBusy(true);
    setErr("");
    api
      .plot({ sample_id: sampleId, kind, x, y: y ?? undefined, transform, bins: 256 })
      .then((d) => alive && setData(d))
      .catch((e) => alive && setErr((e as Error).message))
      .finally(() => alive && setBusy(false));
    return () => {
      alive = false;
    };
  }, [sampleId, kind, x, y, transform]);

  const sample = samples.find((s) => s.id === sampleId);

  return (
    <div className="plot-card">
      <div className="plot-card-header">
        <span className="drag-handle" title="Drag to reorder">⠿</span>
        <span className="plot-card-title">
          {kind === "density" ? "Density" : "Histogram"}
          {sample ? ` · ${sample.name}` : ""}
        </span>
        <button className="icon-btn" title="Settings" onClick={() => setOpen(!open)}>
          ⚙
        </button>
        <button className="icon-btn danger" title="Delete" onClick={onDelete}>
          🗑
        </button>
      </div>

      {open && (
        <div className="plot-card-controls">
          <select
            value={sampleId}
            onChange={(e) => onChange({ sampleId: e.target.value })}
          >
            {samples.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name} [{s.group ?? "—"}] {s.origin ? `(${s.origin})` : ""}
              </option>
            ))}
          </select>
          <div className="row-wrap">
            <ChannelPicker
              sampleId={sampleId}
              label="X"
              value={x}
              onChange={(raw) => onChange({ x: raw })}
            />
            {kind === "density" && (
              <ChannelPicker
                sampleId={sampleId}
                label="Y"
                value={y}
                onChange={(raw) => onChange({ y: raw })}
              />
            )}
            <div className="control">
              <label className="muted">Transform</label>
              <select
                value={transform}
                onChange={(e) => onChange({ transform: e.target.value })}
              >
                {transforms.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
            </div>
          </div>
        </div>
      )}

      <div className="plot-area">
        {err && <div className="banner error">Error: {err}</div>}
        {busy && <p className="muted">Rendering…</p>}
        {data && !busy && <PlotCanvas data={data} width={320} height={300} />}
        {data && <p className="muted">{data.n.toLocaleString()} events</p>}
      </div>
    </div>
  );
}
