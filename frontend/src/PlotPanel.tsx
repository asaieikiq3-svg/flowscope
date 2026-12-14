import { useEffect, useRef, useState } from "react";
import { api, type SampleMeta } from "./api";
import { PlotCard, type PlotSpec } from "./PlotCard";
import { type Gate, type GateShape, toShape, treeOrder } from "./gates";
import { GateManager } from "./GateManager";
import { ErrorBoundary } from "./ErrorBoundary";
import { StatsPanel } from "./StatsPanel";
import { OverlayPanel } from "./OverlayPanel";

// Everything about the plots that a saved session stores.
export interface PanelState {
  specs: PlotSpec[];
  gates: Gate[];
  cols: number;
}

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
  restore,
  onState,
}: {
  samples: SampleMeta[];
  activeSample: { id: string; n: number } | null;   // n changes on every pick
  rev?: number;
  restore?: { state: PanelState; n: number } | null;  // session restore (n changes per restore)
  onState?: (s: PanelState) => void;                  // reports state for saving
}) {
  const [specs, setSpecs] = useState<PlotSpec[]>([]);
  const [gates, setGates] = useState<Gate[]>([]);
  const [transforms, setTransforms] = useState<string[]>(["logicle"]);
  const [cols, setCols] = useState(2);
  const [seq, setSeq] = useState(0);        // plot id counter
  const idSeqRef = useRef(0);                          // unique gate ids (never reused)
  const ownRef = useRef(new Map<number, string>());    // plot pid -> its own gate id
  const [gatesOpen, setGatesOpen] = useState(false);
  const [dragId, setDragId] = useState<number | null>(null);
  const [overPid, setOverPid] = useState<number | null>(null); // drop target highlight
  const [statsOpen, setStatsOpen] = useState(false);
  const [overlayOpen, setOverlayOpen] = useState(false);

  useEffect(() => {
    api.transforms().then((r) => setTransforms(r.transforms)).catch(() => {});
  }, []);

  // --- session save / restore -----------------------------------------
  useEffect(() => {
    onState?.({ specs, gates, cols });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [specs, gates, cols]);

  useEffect(() => {
    if (!restore) return;
    const st = restore.state;
    const sp = st.specs ?? [];
    const gs = st.gates ?? [];
    setSpecs(sp);
    setGates(gs);
    setCols(st.cols ?? 2);
    setSeq(Math.max(0, ...sp.map((s) => s.pid)));
    ownRef.current = new Map(sp.filter((s) => s.ownGateId).map((s) => [s.pid, s.ownGateId as string]));
    idSeqRef.current = Math.max(0, ...gs.map((g) => Number(/^gate-(\d+)$/.exec(g.id)?.[1] ?? 0)));
  }, [restore]);

  // A plot whose sample is gone (e.g. not found when restoring) shows the first sample.
  useEffect(() => {
    if (samples.length === 0) return;
    const ids = new Set(samples.map((s) => s.id));
    setSpecs((prev) =>
      prev.some((s) => !ids.has(s.sampleId))
        ? prev.map((s) => (ids.has(s.sampleId) ? s : { ...s, sampleId: samples[0].id }))
        : prev
    );
  }, [samples]);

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
    // Changing a plot's parent re-parents the plot's own gate as well.
    if (patch.parentGateId !== undefined) {
      const own = ownRef.current.get(pid) ?? specs.find((s) => s.pid === pid)?.ownGateId;
      if (own) setGates((prev) => prev.map((g) => (g.id === own ? { ...g, parentId: patch.parentGateId ?? null } : g)));
    }
  }

  // Ids of a gate and all gates below it in the tree.
  function subtree(id: string): Set<string> {
    const out = new Set<string>([id]);
    let grew = true;
    while (grew) {
      grew = false;
      for (const g of gates) {
        if (g.parentId && out.has(g.parentId) && !out.has(g.id)) { out.add(g.id); grew = true; }
      }
    }
    return out;
  }

  // Delete gates; plots that owned them lose their gate, plots gated on them
  // fall back to "All events".
  function deleteGates(ids: Set<string>) {
    setGates((prev) => prev.filter((g) => !ids.has(g.id)));
    for (const [pid, gid] of ownRef.current) if (ids.has(gid)) ownRef.current.delete(pid);
    setSpecs((prev) =>
      prev.map((s) => ({
        ...s,
        ownGateId: s.ownGateId && ids.has(s.ownGateId) ? null : s.ownGateId,
        parentGateId: s.parentGateId && ids.has(s.parentGateId) ? null : s.parentGateId,
      }))
    );
  }

  function describeDependents(ids: Set<string>, exceptPid?: number): string {
    const names = gates.filter((g) => ids.has(g.id)).map((g) => g.name);
    const plots = specs.filter((s) => s.pid !== exceptPid && s.parentGateId && ids.has(s.parentGateId)).length;
    return `${names.join(", ")}${plots ? ` (used as parent by ${plots} plot(s), which will show All events)` : ""}`;
  }

  // Deleting a plot also deletes its own gate (and the gates below it).
  function remove(pid: number) {
    const spec = specs.find((s) => s.pid === pid);
    const own = spec?.ownGateId ?? ownRef.current.get(pid);
    if (own && gates.some((g) => g.id === own)) {
      const ids = subtree(own);
      const usedElsewhere = ids.size > 1 || specs.some((s) => s.pid !== pid && s.parentGateId && ids.has(s.parentGateId));
      const ok = !usedElsewhere || window.confirm(
        `Delete this plot and its gates: ${describeDependents(ids, pid)}?\n\nCancel = delete only the plot and keep the gates.`
      );
      if (ok) deleteGates(ids);
    }
    ownRef.current.delete(pid);
    setSpecs((prev) => prev.filter((s) => s.pid !== pid));
  }

  function deleteGateFromManager(id: string) {
    const ids = subtree(id);
    if (!window.confirm(`Delete ${describeDependents(ids)}?`)) return;
    deleteGates(ids);
  }

  // Renumber gates named "Gate N" as Gate 1, 2, ... in tree order.
  function renumberGates() {
    const order = treeOrder(gates).map((x) => x.gate);
    let n = 0;
    const rename = new Map<string, string>();
    for (const g of order) {
      if (/^Gate \d+$/.test(g.name)) rename.set(g.id, `Gate ${++n}`);
    }
    setGates((prev) => prev.map((g) => (rename.has(g.id) ? { ...g, name: rename.get(g.id)! } : g)));
  }

  // --- gate registry operations --------------------------------------

  // Create or update the gate a plot owns (any shape). Returns the gate id.
  //
  // ownRef remembers pid -> gate id immediately, so several updates fired
  // before React re-renders (e.g. drag events right after finishing a gate)
  // update the same gate instead of creating duplicates. The gate's parent is
  // always the plot's CURRENT parent, so stats use the same chain as the plot.
  function upsertGate(spec: PlotSpec, shape: GateShape): string {
    const clean = toShape(shape);
    const existingId = ownRef.current.get(spec.pid) ?? spec.ownGateId ?? null;
    if (existingId) {
      ownRef.current.set(spec.pid, existingId);
      setGates((prev) =>
        prev.map((g) => (g.id === existingId ? { ...g, ...clean, parentId: spec.parentGateId } : g))
      );
      return existingId;
    }
    const id = `gate-${++idSeqRef.current}`;
    ownRef.current.set(spec.pid, id);
    setGates((prev) => {
      // Next free "Gate N" number (after renumbering / deleting too).
      const used = prev.map((g) => /^Gate (\d+)$/.exec(g.name)).filter(Boolean).map((m) => Number(m![1]));
      const n = Math.max(0, ...used) + 1;
      return [...prev, { ...clean, id, name: `Gate ${n}`, sampleId: spec.sampleId, parentId: spec.parentGateId }];
    });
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
        <button
          className={gatesOpen ? "seg active" : "seg"}
          title="Rename, renumber or delete gates"
          onClick={() => setGatesOpen(!gatesOpen)}
        >
          🧬 Gates ({gates.length})
        </button>
        <button
          className={overlayOpen ? "seg active" : "seg"}
          title="Overlay histograms of several samples or groups"
          onClick={() => setOverlayOpen(!overlayOpen)}
        >
          〰 Overlay
        </button>
        <span className="spacer" />
        <label className="muted">Columns</label>
        <select value={cols} onChange={(e) => setCols(Number(e.target.value))}>
          {[1, 2, 3, 4].map((c) => (
            <option key={c} value={c}>{c}</option>
          ))}
        </select>
      </div>

      {gatesOpen && (
        <div className="stats-box">
          <GateManager
            gates={gates}
            specs={specs}
            onRename={renameGate}
            onDelete={deleteGateFromManager}
            onRenumber={renumberGates}
          />
        </div>
      )}

      {overlayOpen && (
        <div className="stats-box">
          <ErrorBoundary>
            <OverlayPanel samples={samples} gates={gates} />
          </ErrorBoundary>
        </div>
      )}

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
          {specs.map((spec, i) => (
            <div
              // Remount cards after a session restore so they re-read their gates.
              key={`${restore?.n ?? 0}-${spec.pid}`}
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
                  plotNo={i + 1}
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
