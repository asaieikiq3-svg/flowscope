import { useEffect, useState } from "react";
import { api, type PlotData, type SampleMeta } from "./api";
import { ChannelPicker } from "./ChannelPicker";
import { PlotCanvas } from "./PlotCanvas";

// A single interactive plot: pick sample, kind, channels, transform, and draw
// the server-computed density/histogram. The foundation for M2.
export function PlotPanel({ samples }: { samples: SampleMeta[] }) {
  const [sampleId, setSampleId] = useState<string>("");
  const [kind, setKind] = useState<"density" | "histogram">("density");
  const [x, setX] = useState<string | null>(null);
  const [y, setY] = useState<string | null>(null);
  const [transform, setTransform] = useState("logicle");
  const [transforms, setTransforms] = useState<string[]>(["logicle"]);
  const [data, setData] = useState<PlotData | null>(null);
  const [err, setErr] = useState<string>("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api.transforms().then((r) => setTransforms(r.transforms)).catch(() => {});
  }, []);

  // Default to the first sample.
  useEffect(() => {
    if (!sampleId && samples.length > 0) setSampleId(samples[0].id);
  }, [samples, sampleId]);

  // Fetch plot data whenever the inputs change and are valid.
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

  if (samples.length === 0) {
    return <p className="muted">Load samples first.</p>;
  }

  return (
    <div className="plot-panel">
      <div className="plot-controls">
        <div className="control">
          <label className="muted">Sample</label>
          <select value={sampleId} onChange={(e) => setSampleId(e.target.value)}>
            {samples.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name} [{s.group ?? "—"}] {s.origin ? `(${s.origin})` : ""}
              </option>
            ))}
          </select>
        </div>

        <div className="control">
          <label className="muted">Type</label>
          <div className="param-buttons">
            <button
              className={kind === "density" ? "seg active" : "seg"}
              onClick={() => setKind("density")}
            >
              Density
            </button>
            <button
              className={kind === "histogram" ? "seg active" : "seg"}
              onClick={() => setKind("histogram")}
            >
              Histogram
            </button>
          </div>
        </div>

        {sampleId && (
          <ChannelPicker sampleId={sampleId} label="X" value={x} onChange={setX} />
        )}
        {sampleId && kind === "density" && (
          <ChannelPicker sampleId={sampleId} label="Y" value={y} onChange={setY} />
        )}

        <div className="control">
          <label className="muted">Transform</label>
          <select value={transform} onChange={(e) => setTransform(e.target.value)}>
            {transforms.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>
        </div>
      </div>

      <div className="plot-area">
        {err && <div className="banner error">Error: {err}</div>}
        {busy && <p className="muted">Rendering…</p>}
        {data && !busy && <PlotCanvas data={data} />}
        {data && <p className="muted">{data.n.toLocaleString()} events</p>}
      </div>
    </div>
  );
}
