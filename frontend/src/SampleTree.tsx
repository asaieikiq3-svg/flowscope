import { useState } from "react";
import { api, type SampleMeta } from "./api";

// Collapsible tree: Origin (folder / .atx) -> Group -> samples. This is the
// readable grouping the Streamlit list lacked.
export function SampleTree({
  samples,
  onChanged,
}: {
  samples: SampleMeta[];
  onChanged: () => void;
}) {
  if (samples.length === 0) {
    return <p className="muted">No samples loaded yet.</p>;
  }

  // Group by origin, then by group.
  const byOrigin = new Map<string, Map<string, SampleMeta[]>>();
  for (const s of samples) {
    const origin = s.origin ?? "—";
    const group = s.group ?? "ungrouped";
    if (!byOrigin.has(origin)) byOrigin.set(origin, new Map());
    const g = byOrigin.get(origin)!;
    if (!g.has(group)) g.set(group, []);
    g.get(group)!.push(s);
  }

  return (
    <div className="tree">
      {[...byOrigin.entries()].map(([origin, groups]) => (
        <OriginNode key={origin} origin={origin} groups={groups} onChanged={onChanged} />
      ))}
    </div>
  );
}

function OriginNode({
  origin,
  groups,
  onChanged,
}: {
  origin: string;
  groups: Map<string, SampleMeta[]>;
  onChanged: () => void;
}) {
  const [open, setOpen] = useState(true);
  const count = [...groups.values()].reduce((a, v) => a + v.length, 0);
  return (
    <div className="origin">
      <div className="node-header" onClick={() => setOpen(!open)}>
        <span className="twisty">{open ? "▾" : "▸"}</span>
        <span className="origin-name">📁 {origin}</span>
        <span className="muted">({count})</span>
      </div>
      {open &&
        [...groups.entries()].map(([group, items]) => (
          <GroupNode key={group} group={group} items={items} onChanged={onChanged} />
        ))}
    </div>
  );
}

function GroupNode({
  group,
  items,
  onChanged,
}: {
  group: string;
  items: SampleMeta[];
  onChanged: () => void;
}) {
  const [open, setOpen] = useState(true);
  return (
    <div className="group">
      <div className="node-header indent" onClick={() => setOpen(!open)}>
        <span className="twisty">{open ? "▾" : "▸"}</span>
        <span className="group-name">{group}</span>
        <span className="muted">({items.length})</span>
      </div>
      {open && (
        <table className="samples">
          <tbody>
            {items.map((s) => (
              <SampleRow key={s.id} s={s} onChanged={onChanged} />
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

function SampleRow({ s, onChanged }: { s: SampleMeta; onChanged: () => void }) {
  const [group, setGroup] = useState(s.group ?? "");
  async function commit() {
    if (group !== (s.group ?? "")) {
      await api.setGroup(s.id, { group });
      onChanged();
    }
  }
  return (
    <tr>
      <td className="sample-name">{s.name}</td>
      <td className="muted">{s.n_events.toLocaleString()} ev</td>
      <td>
        <input
          className="group-edit"
          value={group}
          onChange={(e) => setGroup(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => e.key === "Enter" && commit()}
        />
      </td>
    </tr>
  );
}
