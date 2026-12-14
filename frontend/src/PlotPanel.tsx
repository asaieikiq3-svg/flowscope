import { useEffect, useState } from "react";
import { api, type SampleMeta } from "./api";
import { PlotCard, type PlotSpec } from "./PlotCard";
import type { Gate, GateShape } from "./gates";
import { ErrorBoundary } from "./ErrorBoundary";
import { StatsPanel } from "./StatsPanel";

// Manages a grid of plots and the central list of gates. Each plot references a
// parent gate by id (or none); gates carry a running number ("Gate 1", ...).
//
// Gates are shared by all samples (FlowJo-style). Picking a sample in the
// sample browser (activeSample) switches every plot to it, so the whole gating
// tree is re-applied and the stats/MFI are recomputed for that sample.
export function PlotPanel({
  samples,
  activeSample,
  rev = 0,
}: {
  samples: SampleMeta[];
  activeSample: { id: string; n: number } | null;   // n changes on every pick
  rev?: number;
}) {
  const [specs, setSpecs] = useState<PlotSpec[]>([]);
  const [gates, setGates] = useState<Gate[]>([]);
  const [transforms, setTransforms] = useState<string[]>(["logicle"]);
  const [cols, setCols] = useState(2);
  const [seq, setSeq] = useState(0);        // plot id counter
  const [gateSeq, setGateSeq] = useState(0); // gate number counter
  const [dragId, setDragId] = useState<number | null>(null);
  const [overPid, setOverPid] = useState<number | null>(null); // drop target highlight
  const [statsOpen, setStatsOpen] = useState(false);

  useEffect(() => {
    api.transforms().then((r) => setTransforms(r.transforms)).catch(() => {});
  }, []);

  // Sample picked in the browser -> show it in every plot.
  useEffect(() => {
    if (!activeSample) return;
    setSpecs((prev) => prev.map((s) => (s.sampleId === activeSample.id ? s : { ...s, sampleId: activeSample.id })));
  }, [activeSample]);

  function addPlot(kind: "density" | "histogram") {
    if (samples.length === 0) return;
    const pid = seq + 1;
    setSeq(pid);
    setSpecs((prev) => [
      ...prev,
      {
        pid,
        sampleId: activeSample?.id ?? samples[0].id,
        kind,
        x: null,   // filled with defaults by PlotCard (FSC/SSC or first fluor)
        y: null,
        // Attune-like defaults: scatter plots linear, fluorescence log.
        transform: kind === "density" ? "linear" : "log10",
        parentGateId: null,
      },
    ]);
  }

  function update(pid: number, patch: Partial<PlotSpec>) {
    setSpecs((prev) => prev.map((s) => (s.pid === pid ? { ...s, ...patch } : s)));
  }

  function remove(pid: number) {
    setSpecs((prev) => prev.filter((s) => s.pid !== pid));
  }

  // --- gate registry operations --------------------------------------

  // Create or update the gate a plot owns (any shape). Returns the gate id.
  function upsertGate(spec: PlotSpec, shape: GateShape): string {
    const existingId = spec.ownGateId ?? null;
    if (existingId) {
      setGates((prev) =>
        prev.map((g) => (g.id === existingId ? { ...g, ...shape } : g))
      );
      return existingId;
    }
    const n = gateSeq + 1;
    setGateSeq(n);
    const id = `gate-${n}`;
    const gate: Gate = {
      ...shape,
      id,
      name: `Gate ${n}`,
      sampleId: spec.sampleId,
      parentId: spec.parentGateId,
    };
    setGates((prev) => [...prev, gate]);
    update(spec.pid, { ownGateId: id });
    return id;
  }

  function renameGate(id: string, name: string) {
    setGates((prev) => prev.map((g) => (g.id === id ? { ...g, name } : g)));
  }

  // Create a child plot that references a parent plot's own gate.
  function createChild(parent: PlotSpec) {
    if (!parent.ownGateId) return;
    const pid = seq + 1;
    setSeq(pid);
    const child: PlotSpec = {
      pid,
      sampleId: parent.sampleId,
      kind: "density",
      x: null,
      y: null,
      transform: parent.transform,
      parentGateId: parent.ownGateId,
    };
    setSpecs((prev) => {
      const idx = prev.findIndex((s) => s.pid === parent.pid);
      const next = [...prev];
      next.splice(idx + 1, 0, child);
      return next;
    });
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
        <button className="seg" onClick={() => addPlot("density")}>➕ Density</button>
        <button className="seg" onClick={() => addPlot("histogram")}>➕ Histogram</button>
        <button
          className={statsOpen ? "seg active" : "seg"}
          title="Compare % / count / MFI of a gate between groups"
          onClick={() => setStatsOpen(!statsOpen)}
        >
          📊 Group stats
        </button>
        <span className="spacer" />
        <label className="muted">Columns</label>
        <select value={cols} onChange={(e) => setCols(Number(e.target.value))}>
          {[1, 2, 3, 4].map((c) => (
            <option key={c} value={c}>{c}</option>
          ))}
        </select>
      </div>

      {statsOpen && (
        <div className="stats-box">
          <ErrorBoundary>
            <StatsPanel samples={samples} gates={gates} />
          </ErrorBoundary>
        </div>
      )}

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
              className={
                "plot-cell" +
                (dragId === spec.pid ? " dragging" : "") +
                (overPid === spec.pid && dragId !== null && dragId !== spec.pid ? " drop-target" : "")
              }
              // The whole card is a drop target; dragging starts from the header.
              onDragOver={(e) => {
                if (dragId === null) return;
                e.preventDefault();
                e.dataTransfer.dropEffect = "move";
                if (overPid !== spec.pid) setOverPid(spec.pid);
              }}
              onDragLeave={() => setOverPid((p) => (p === spec.pid ? null : p))}
              onDrop={(e) => {
                e.preventDefault();
                onDrop(spec.pid);
                setOverPid(null);
              }}
            >
              <ErrorBoundary>
                <PlotCard
                  spec={spec}
                  samples={samples}
                  gates={gates}
                  transforms={transforms}
                  onChange={(patch) => update(spec.pid, patch)}
                  onDelete={() => remove(spec.pid)}
                  onUpsertGate={(shape) => upsertGate(spec, shape)}
                  onRenameGate={renameGate}
                  onCreateChild={() => createChild(spec)}
                  rev={rev}
                  headerDragProps={{
                    draggable: true,
                    onDragStart: (e) => {
                      // Firefox needs data set for a drag to start.
                      e.dataTransfer.setData("text/plain", String(spec.pid));
                      e.dataTransfer.effectAllowed = "move";
                      setDragId(spec.pid);
                    },
                    onDragEnd: () => {
                      setDragId(null);
                      setOverPid(null);
                    },
                  }}
                />
              </ErrorBoundary>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
