import { useState } from "react";
import type { GroupBy, SampleMeta } from "./api";
import { T } from "./i18n";

// Shared "what to compare" selection, used by Group stats and Overlay:
//   Compare:  groups | subgroups | group / subgroup combinations
//   within groups / subgroups / folders: sample filters (all / none buttons)
//   Order:    included categories, click to exclude, drag to reorder
// e.g. "within group 2h, compare subgroups" = Control vs drug A vs drug B at 2h;
//      "within subgroup Control, compare groups" = 0h vs 2h vs 12h.

export function groupKey(s: SampleMeta, by: GroupBy): string {
  const g = s.group ?? "ungrouped";
  if (by === "subgroup") return s.subgroup ?? "—";
  if (by === "group+subgroup") return s.subgroup ? `${g} / ${s.subgroup}` : g;
  return g;
}

const toggleIn = (set: Set<string>, v: string) => {
  const n = new Set(set);
  if (n.has(v)) n.delete(v); else n.add(v);
  return n;
};

export interface GroupSelection {
  groupBy: GroupBy;
  allGroupNames: string[];
  allSubNames: string[];
  allOrigins: string[];
  groupsOff: Set<string>;
  subsOff: Set<string>;
  originsOff: Set<string>;
  allCategories: string[];   // every category present after the filters, in order
  categories: string[];      // the included ones (compared / plotted), in order
  excluded: Set<string>;
  filtered: SampleMeta[];    // samples passing the filters
  samplesFor: (cat: string) => SampleMeta[];
  // setters
  setGroupBy: (g: GroupBy) => void;
  toggleGroup: (v: string) => void;
  toggleSub: (v: string) => void;
  toggleOrigin: (v: string) => void;
  setGroupsAll: (on: boolean) => void;
  setSubsAll: (on: boolean) => void;
  setOriginsAll: (on: boolean) => void;
  toggleCategory: (c: string) => void;
  setCategoriesAll: (on: boolean) => void;
  reorder: (dragged: string, target: string) => void;
  setOrderList: (order: string[]) => void;   // e.g. sorted by value
}

export function useGroupSelection(samples: SampleMeta[], initialBy: GroupBy = "group"): GroupSelection {
  const [groupBy, setGroupByRaw] = useState<GroupBy>(initialBy);
  const [groupsOff, setGroupsOff] = useState<Set<string>>(new Set());
  const [subsOff, setSubsOff] = useState<Set<string>>(new Set());
  const [originsOff, setOriginsOff] = useState<Set<string>>(new Set());
  const [excluded, setExcluded] = useState<Set<string>>(new Set());
  const [order, setOrder] = useState<string[]>([]);

  const allGroupNames = [...new Set(samples.map((s) => s.group ?? "ungrouped"))];
  const allSubNames = [...new Set(samples.map((s) => s.subgroup ?? "—"))];
  const allOrigins = [...new Set(samples.map((s) => s.origin ?? "—"))];
  const filtered = samples.filter(
    (s) => !groupsOff.has(s.group ?? "ungrouped") && !subsOff.has(s.subgroup ?? "—") && !originsOff.has(s.origin ?? "—")
  );
  const seen = [...new Set(filtered.map((s) => groupKey(s, groupBy)))];
  const allCategories = [...order.filter((k) => seen.includes(k)), ...seen.filter((k) => !order.includes(k))];
  const categories = allCategories.filter((c) => !excluded.has(c));

  return {
    groupBy, allGroupNames, allSubNames, allOrigins, groupsOff, subsOff, originsOff,
    allCategories, categories, excluded, filtered,
    samplesFor: (cat) => filtered.filter((s) => groupKey(s, groupBy) === cat),
    setGroupBy: (g) => {
      setGroupByRaw(g);
      setExcluded(new Set()); setGroupsOff(new Set()); setSubsOff(new Set()); setOrder([]);
    },
    toggleGroup: (v) => setGroupsOff((s) => toggleIn(s, v)),
    toggleSub: (v) => setSubsOff((s) => toggleIn(s, v)),
    toggleOrigin: (v) => setOriginsOff((s) => toggleIn(s, v)),
    setGroupsAll: (on) => setGroupsOff(on ? new Set() : new Set(allGroupNames)),
    setSubsAll: (on) => setSubsOff(on ? new Set() : new Set(allSubNames)),
    setOriginsAll: (on) => setOriginsOff(on ? new Set() : new Set(allOrigins)),
    toggleCategory: (c) => setExcluded((s) => toggleIn(s, c)),
    setCategoriesAll: (on) => setExcluded(on ? new Set() : new Set(allCategories)),
    reorder: (dragged, target) => {
      if (dragged === target) return;
      const cur = allCategories.filter((k) => k !== dragged);
      cur.splice(cur.indexOf(target), 0, dragged);
      setOrder(cur);
    },
    setOrderList: (o) => setOrder(o),
  };
}

export function FilterChips({
  label,
  names,
  off,
  onToggle,
  onAll,
  onNone,
}: {
  label: string;
  names: string[];
  off: Set<string>;
  onToggle: (v: string) => void;
  onAll: () => void;
  onNone: () => void;
}) {
  return (
    <span className="filter-chips">
      <span className="muted">{label}</span>
      <button className="link-btn" title={T("Select all")} onClick={onAll}>{T("all")}</button>
      <button className="link-btn" title={T("Deselect all")} onClick={onNone}>{T("none")}</button>
      <span className="group-chips">
        {names.map((n) => (
          <button key={n} className={off.has(n) ? "chip off" : "chip"} title={T("Click to include / exclude")} onClick={() => onToggle(n)}>
            {n}
          </button>
        ))}
      </span>
    </span>
  );
}

// Compare / within / Order rows. colorOf(i) colours the i-th included category.
export function GroupSelectorControls({
  sel,
  colorOf,
  orderHint = "Click to include / exclude, drag to reorder",
}: {
  sel: GroupSelection;
  colorOf?: (i: number) => string;
  orderHint?: string;
}) {
  const [dragKey, setDragKey] = useState<string | null>(null);
  return (
    <>
      <div className="stats-controls">
        <span className="muted">{T("Compare")}</span>
        <select value={sel.groupBy} onChange={(e) => sel.setGroupBy(e.target.value as GroupBy)} title={T("What to compare")}>
          <option value="group">{T("groups")}</option>
          <option value="subgroup">{T("subgroups")}</option>
          <option value="group+subgroup">{T("group / subgroup combinations")}</option>
        </select>
        {sel.groupBy !== "group" && (
          <FilterChips label={T("within groups")} names={sel.allGroupNames} off={sel.groupsOff}
            onToggle={sel.toggleGroup} onAll={() => sel.setGroupsAll(true)} onNone={() => sel.setGroupsAll(false)} />
        )}
        {sel.groupBy !== "subgroup" && (
          <FilterChips label={T("within subgroups")} names={sel.allSubNames} off={sel.subsOff}
            onToggle={sel.toggleSub} onAll={() => sel.setSubsAll(true)} onNone={() => sel.setSubsAll(false)} />
        )}
        {sel.allOrigins.length > 1 && (
          <FilterChips label={T("within folders")} names={sel.allOrigins} off={sel.originsOff}
            onToggle={sel.toggleOrigin} onAll={() => sel.setOriginsAll(true)} onNone={() => sel.setOriginsAll(false)} />
        )}
      </div>
      <div className="stats-controls">
        <span className="muted" title={orderHint}>{T("Order")}</span>
        <button className="link-btn" onClick={() => sel.setCategoriesAll(true)}>{T("all")}</button>
        <button className="link-btn" onClick={() => sel.setCategoriesAll(false)}>{T("none")}</button>
        <div className="group-chips">
          {sel.allCategories.map((g) => {
            const i = sel.categories.indexOf(g);
            return (
              <button
                key={g}
                draggable
                className={(i < 0 ? "chip off" : "chip") + (dragKey === g ? " dragging" : "")}
                title={`${sel.samplesFor(g).length} sample(s) · click: include/exclude · drag: reorder`}
                onClick={() => sel.toggleCategory(g)}
                onDragStart={(e) => { e.dataTransfer.setData("text/plain", g); setDragKey(g); }}
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => { e.preventDefault(); if (dragKey) sel.reorder(dragKey, g); setDragKey(null); }}
                onDragEnd={() => setDragKey(null)}
              >
                {i >= 0 && colorOf && <span className="swatch" style={{ background: colorOf(i) }} />}
                {g}
                <span className="chip-n">{sel.samplesFor(g).length}</span>
              </button>
            );
          })}
          {sel.allCategories.length === 0 && <span className="muted">{T("no samples match the filters")}</span>}
        </div>
      </div>
    </>
  );
}
