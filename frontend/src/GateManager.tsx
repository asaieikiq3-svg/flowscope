import { useEffect, useState } from "react";
import type { SampleMeta } from "./api";
import type { PlotSpec } from "./PlotCard";
import { type Gate, nOverrides, treeOrder } from "./gates";
import { T } from "./i18n";

// Gate list (tree order): rename, see where each gate is used, delete (with
// the gates below it), and renumber "Gate N" names after deletions.
const KIND_ICON: Record<string, string> = {
  polygon: "⬠", rectangle: "▭", ellipse: "◯", quadrant: "✚", range: "↔",
};

export function GateManager({
  gates,
  specs,
  onRename,
  onDelete,
  onRenumber,
  samples,
  onResetAll,
  onResetSample,
  onResetEverything,
}: {
  gates: Gate[];
  specs: PlotSpec[];
  onRename: (id: string, name: string) => void;
  onDelete: (id: string) => void;
  onRenumber: () => void;
  samples: SampleMeta[];
  onResetAll: (gateId: string) => void;
  onResetSample: (gateId: string, sampleId: string) => void;
  onResetEverything: () => void;
}) {
  const [openId, setOpenId] = useState<string | null>(null);
  const nameOf = (sid: string) => samples.find((s) => s.id === sid)?.name ?? sid;
  const totalAdjusted = gates.reduce((a, g) => a + nOverrides(g), 0);
  const rows = treeOrder(gates);
  const plotNo = (pid: number) => specs.findIndex((s) => s.pid === pid) + 1;

  if (rows.length === 0) return <p className="muted">No gates yet. Draw one with ✏️ on a plot.</p>;

  return (
    <div className="gate-manager">
      <div className="mgr-row">
        <b>{T("Gates")}</b>
        <span className="muted">{rows.length} gate(s) · shared by all samples</span>
        <span className="spacer" />
        <button className="seg" title='Rename "Gate N" gates to 1, 2, 3… in tree order' onClick={onRenumber}>
          {T("Renumber")}
        </button>
        {totalAdjusted > 0 && (
          <button className="seg" title={T("Every gate back to its common range for all samples")} onClick={onResetEverything}>
            {T("↺ Reset all per-sample ranges")}
          </button>
        )}
      </div>
      <table className="mgr-table">
        <thead>
          <tr><th>{T("Name")}</th><th>{T("Shape")}</th><th>{T("Channels")}</th><th>{T("Drawn on")}</th><th>{T("Parent of")}</th><th>{T("Per-sample")}</th><th></th></tr>
        </thead>
        <tbody>
          {rows.map(({ gate: g, depth }) => {
            const owner = specs.find((s) => s.ownGateId === g.id);
            const users = specs.filter((s) => s.parentGateId === g.id);
            return (
              <tr key={g.id}>
                <td style={{ paddingLeft: 6 + depth * 16 }}>
                  {depth > 0 && <span className="muted">↳ </span>}
                  <NameInput value={g.name} onCommit={(v) => onRename(g.id, v)} />
                </td>
                <td title={g.kind}>{KIND_ICON[g.kind] ?? g.kind}</td>
                <td className="muted">{g.x}{g.y ? ` × ${g.y}` : ""} · {g.transform}</td>
                <td className="muted">{owner ? `Plot ${plotNo(owner.pid)}` : "— (plot deleted)"}</td>
                <td className="muted">{users.length ? users.map((u) => `Plot ${plotNo(u.pid)}`).join(", ") : "—"}</td>
                <td>
                  {nOverrides(g) === 0 ? (
                    <span className="muted">{T("common")}</span>
                  ) : (
                    <>
                      <button className="link-btn" onClick={() => setOpenId(openId === g.id ? null : g.id)}>
                        {nOverrides(g)} adjusted {openId === g.id ? "▾" : "▸"}
                      </button>{" "}
                      <button className="link-btn" title={T("All samples back to the common range")} onClick={() => onResetAll(g.id)}>{T("↺ unify")}</button>
                      {openId === g.id && (
                        <ul className="override-list">
                          {Object.keys(g.overrides ?? {}).map((sid) => (
                            <li key={sid}>
                              {nameOf(sid)}{" "}
                              <button className="link-btn" onClick={() => onResetSample(g.id, sid)}>↺</button>
                            </li>
                          ))}
                        </ul>
                      )}
                    </>
                  )}
                </td>
                <td><button className="icon-btn danger" title={T("Delete this gate (and the gates below it)")} onClick={() => onDelete(g.id)}>🗑</button></td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function NameInput({ value, onCommit }: { value: string; onCommit: (v: string) => void }) {
  const [v, setV] = useState(value);
  useEffect(() => setV(value), [value]);
  const commit = () => { const t = v.trim(); if (t && t !== value) onCommit(t); else setV(value); };
  return (
    <input className="group-edit" value={v} onChange={(e) => setV(e.target.value)} onBlur={commit}
      onKeyDown={(e) => { if (e.key === "Enter") commit(); if (e.key === "Escape") setV(value); }} />
  );
}
