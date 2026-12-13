import { useEffect, useState } from "react";
import { api, type SampleMeta } from "./api";
import { PlotCard, type PlotSpec } from "./PlotCard";

// Manages a grid of independent plots. "Density"/"Histogram" buttons add a new
// plot of that kind immediately (no separate "add" step). Plots can be deleted
// and reordered by dragging. This is B-1.
export function PlotPanel({ samples }: { samples: SampleMeta[] }) {
  const [specs, setSpecs] = useState<PlotSpec[]>([]);
  const [transforms, setTransforms] = useState<string[]>(["logicle"]);
  const [cols, setCols] = useState(2);
  const [seq, setSeq] = useState(0);
  const [dragId, setDragId] = useState<number | null>(null);
  // A plot cell is only draggable while its drag handle is held, so dragging a
  // gate vertex never starts a card reorder.
  const [armedPid, setArmedPid] = useState<number | null>(null);

  useEffect(() => {
    api.transforms().then((r) => setTransforms(r.transforms)).catch(() => {});
  }, []);

  function addPlot(kind: "density" | "histogram") {
    if (samples.length === 0) return;
    const pid = seq + 1;
    setSeq(pid);
    setSpecs((prev) => [
      ...prev,
      {
        pid,
        sampleId: samples[0].id,
        kind,
        x: null,
        y: null,
        transform: "logicle",
        parentGates: [],
        depth: 0,
      },
    ]);
  }

  // Create a child plot gated on a parent plot's gate (the gating tree).
  function addChild(parent: PlotSpec, gate: PlotSpec["parentGates"][number]) {
    const pid = seq + 1;
    setSeq(pid);
    const child: PlotSpec = {
      pid,
      sampleId: parent.sampleId,
      kind: "density",
      x: null,
      y: null,
      transform: parent.transform,
      parentGates: [...parent.parentGates, gate],
      depth: parent.depth + 1,
    };
    setSpecs((prev) => {
      const idx = prev.findIndex((s) => s.pid === parent.pid);
      const next = [...prev];
      next.splice(idx + 1, 0, child); // insert right after the parent
      return next;
    });
  }

  function update(pid: number, patch: Partial<PlotSpec>) {
    setSpecs((prev) => prev.map((s) => (s.pid === pid ? { ...s, ...patch } : s)));
  }

  function remove(pid: number) {
    setSpecs((prev) => prev.filter((s) => s.pid !== pid));
  }

  function onDrop(targetPid: number) {
    if (dragId === null || dragId === targetPid) return;
    setSpecs((prev) => {
      const from = prev.findIndex((s) => s.pid === dragId);
      const to = prev.findIndex((s) => s.pid === targetPid);
      if (from < 0 || to < 0) return prev;
      const next = [...prev];
      const [moved] = next.splice(from, 1);
      next.splice(to, 0, moved);
      return next;
    });
    setDragId(null);
  }

  if (samples.length === 0) {
    return <p className="muted">Load samples first.</p>;
  }

  return (
    <div>
      <div className="plot-toolbar">
        <span className="muted">Add:</span>
        <button className="seg" onClick={() => addPlot("density")}>
          ➕ Density
        </button>
        <button className="seg" onClick={() => addPlot("histogram")}>
          ➕ Histogram
        </button>
        <span className="spacer" />
        <label className="muted">Columns</label>
        <select value={cols} onChange={(e) => setCols(Number(e.target.value))}>
          {[1, 2, 3, 4].map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </select>
      </div>

      {specs.length === 0 ? (
        <p className="muted">No plots yet. Click ➕ Density or ➕ Histogram to add one.</p>
      ) : (
        <div
          className="plot-grid"
          style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}
        >
          {specs.map((spec) => (
            <div
              key={spec.pid}
              className={`plot-cell${dragId === spec.pid ? " dragging" : ""}`}
              draggable={armedPid === spec.pid}
              onDragStart={() => setDragId(spec.pid)}
              onDragEnd={() => {
                setDragId(null);
                setArmedPid(null);
              }}
              onDragOver={(e) => e.preventDefault()}
              onDrop={() => onDrop(spec.pid)}
            >
              <PlotCard
                spec={spec}
                samples={samples}
                transforms={transforms}
                onChange={(patch) => update(spec.pid, patch)}
                onDelete={() => remove(spec.pid)}
                onCreateChild={(gate) => addChild(spec, gate)}
                onArmDrag={() => setArmedPid(spec.pid)}
              />
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
