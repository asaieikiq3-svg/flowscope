import { useState } from "react";
import type { SampleMeta } from "./api";
import { T } from "./i18n";

// Sample browser (left sidebar): search box, ◀ ▶ stepping, and a collapsible
// Origin (folder / .atx) -> Group -> sample tree. Clicking a sample shows it in
// every plot (the gates are shared, so the whole gating is re-applied).

export function matchesQuery(s: SampleMeta, q: string): boolean {
  if (!q) return true;
  const hay = [s.name, s.group, s.subgroup, s.origin].filter(Boolean).join(" ").toLowerCase();
  // Every space-separated word must match (e.g. "day3 ctrl").
  return q.toLowerCase().split(/\s+/).filter(Boolean).every((w) => hay.includes(w));
}

export function SampleTree({
  samples,
  activeId,
  onPick,
}: {
  samples: SampleMeta[];
  activeId: string | null;
  onPick: (sid: string) => void;
}) {
  const [query, setQuery] = useState("");

  if (samples.length === 0) {
    return <p className="muted">{T("No samples loaded yet.")}</p>;
  }

  const visible = samples.filter((s) => matchesQuery(s, query));

  // Group by origin, then by group (first-seen order).
  const byOrigin = new Map<string, Map<string, SampleMeta[]>>();
  for (const s of visible) {
    const origin = s.origin ?? "—";
    const group = s.group ?? "ungrouped";
    if (!byOrigin.has(origin)) byOrigin.set(origin, new Map());
    const g = byOrigin.get(origin)!;
    if (!g.has(group)) g.set(group, []);
    g.get(group)!.push(s);
  }
  // Same order as displayed, for ◀ ▶ and arrow keys.
  const ordered = [...byOrigin.values()].flatMap((g) => [...g.values()].flat());

  function step(d: number) {
    if (ordered.length === 0) return;
    const i = ordered.findIndex((s) => s.id === activeId);
    const next = i < 0 ? 0 : (i + d + ordered.length) % ordered.length;
    onPick(ordered[next].id);
  }

  return (
    <div
      className="sample-browser"
      tabIndex={0}
      onKeyDown={(e) => {
        if ((e.target as HTMLElement).tagName === "INPUT") return;
        if (e.key === "ArrowDown") { e.preventDefault(); step(1); }
        if (e.key === "ArrowUp") { e.preventDefault(); step(-1); }
      }}
    >
      <div className="browser-search">
        <input
          type="text"
          placeholder={T("Search name / group / folder")}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <button className="seg icon" title={T("Previous sample (↑)")} onClick={() => step(-1)}>▲</button>
        <button className="seg icon" title={T("Next sample (↓)")} onClick={() => step(1)}>▼</button>
      </div>
      <div className="muted browser-count">
        {visible.length === samples.length ? `${samples.length} samples` : `${visible.length} / ${samples.length} shown`}
        {" · click to show in all plots"}
      </div>
      <div className="tree">
        {[...byOrigin.entries()].map(([origin, groups]) => (
          <OriginNode key={origin} origin={origin} groups={groups} activeId={activeId} onPick={onPick} />
        ))}
        {visible.length === 0 && <p className="muted">{T("No match.")}</p>}
      </div>
    </div>
  );
}

function OriginNode({
  origin,
  groups,
  activeId,
  onPick,
}: {
  origin: string;
  groups: Map<string, SampleMeta[]>;
  activeId: string | null;
  onPick: (sid: string) => void;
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
          <GroupNode key={group} group={group} items={items} activeId={activeId} onPick={onPick} />
        ))}
    </div>
  );
}

function GroupNode({
  group,
  items,
  activeId,
  onPick,
}: {
  group: string;
  items: SampleMeta[];
  activeId: string | null;
  onPick: (sid: string) => void;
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
        <ul className="sample-list">
          {items.map((s) => (
            <li
              key={s.id}
              className={s.id === activeId ? "sample-item active" : "sample-item"}
              title={`${s.name} — ${s.n_events.toLocaleString()} events`}
              onClick={() => onPick(s.id)}
            >
              <span className="sample-name">{s.name}</span>
              {s.subgroup && <span className="sub-badge">{s.subgroup}</span>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
