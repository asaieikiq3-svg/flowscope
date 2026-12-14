import { useEffect, useState } from "react";
import { api, type MarkerInfo, type SampleMeta } from "./api";
import { matchesQuery } from "./SampleTree";

// "Manage samples" (port of the Streamlit Load tab): search + folder filter,
// per-sample group/subgroup editing, bulk assignment to the checked samples,
// and the marker (molecule) name editor.
export function SampleManager({
  samples,
  onChanged,
  onLabelsChanged,
}: {
  samples: SampleMeta[];
  onChanged: () => void;        // groups changed -> reload sample list
  onLabelsChanged: () => void;  // marker renamed -> refetch plot labels
}) {
  const [tab, setTab] = useState<"groups" | "rename" | "markers">("groups");
  return (
    <div className="manager">
      <div className="param-buttons">
        <button className={tab === "groups" ? "seg active" : "seg"} onClick={() => setTab("groups")}>
          Groups / subgroups
        </button>
        <button className={tab === "rename" ? "seg active" : "seg"} onClick={() => setTab("rename")}>
          Rename groups
        </button>
        <button className={tab === "markers" ? "seg active" : "seg"} onClick={() => setTab("markers")}>
          Marker names
        </button>
      </div>
      {tab === "groups" ? (
        <GroupEditor samples={samples} onChanged={onChanged} />
      ) : tab === "rename" ? (
        <GroupRenamer samples={samples} onChanged={onChanged} />
      ) : (
        <MarkerEditor onChanged={onLabelsChanged} />
      )}
    </div>
  );
}

function GroupEditor({ samples, onChanged }: { samples: SampleMeta[]; onChanged: () => void }) {
  const [query, setQuery] = useState("");
  const [origin, setOrigin] = useState("");
  const [checked, setChecked] = useState<Set<string>>(new Set());
  const [bulkGroup, setBulkGroup] = useState("");
  const [bulkSub, setBulkSub] = useState("");
  const [msg, setMsg] = useState("");

  const origins = [...new Set(samples.map((s) => s.origin ?? "—"))];
  const groups = [...new Set(samples.map((s) => s.group ?? "").filter(Boolean))];
  const subs = [...new Set(samples.map((s) => s.subgroup ?? "").filter(Boolean))];
  const visible = samples.filter(
    (s) => matchesQuery(s, query) && (!origin || (s.origin ?? "—") === origin)
  );
  const allChecked = visible.length > 0 && visible.every((s) => checked.has(s.id));

  function toggle(id: string) {
    setChecked((prev) => {
      const n = new Set(prev);
      if (n.has(id)) n.delete(id); else n.add(id);
      return n;
    });
  }
  function toggleAll() {
    setChecked((prev) => {
      const n = new Set(prev);
      for (const s of visible) {
        if (allChecked) n.delete(s.id); else n.add(s.id);
      }
      return n;
    });
  }

  // Bulk ops act on the checked samples that are currently shown.
  const targets = visible.filter((s) => checked.has(s.id)).map((s) => s.id);

  async function apply(field: "group" | "subgroup") {
    if (targets.length === 0) { setMsg("Check samples first."); return; }
    const value = field === "group" ? bulkGroup.trim() : bulkSub.trim();
    if (field === "group" && !value) { setMsg("Enter a group name."); return; }
    try {
      await api.bulkGroup(field === "group" ? { ids: targets, group: value } : { ids: targets, subgroup: value });
      setMsg(`${field === "group" ? "Group" : "Subgroup"} set on ${targets.length} sample(s).`);
      onChanged();
    } catch (e) {
      setMsg(`Error: ${(e as Error).message}`);
    }
  }

  return (
    <div className="group-editor">
      <div className="mgr-row">
        <input type="text" placeholder="Search" value={query} onChange={(e) => setQuery(e.target.value)} />
        <select value={origin} onChange={(e) => setOrigin(e.target.value)} title="Folder / .atx">
          <option value="">All folders</option>
          {origins.map((o) => <option key={o} value={o}>{o}</option>)}
        </select>
        <span className="muted">{visible.length} / {samples.length} shown · {targets.length} checked</span>
      </div>

      <div className="mgr-row">
        <input className="small-input" list="fs-groups" placeholder="Group" value={bulkGroup}
          onChange={(e) => setBulkGroup(e.target.value)} />
        <button className="seg" onClick={() => apply("group")}>Set group</button>
        <input className="small-input" list="fs-subs" placeholder="Subgroup (empty = clear)" value={bulkSub}
          onChange={(e) => setBulkSub(e.target.value)} />
        <button className="seg" onClick={() => apply("subgroup")}>Set subgroup</button>
        {msg && <span className="muted">{msg}</span>}
      </div>
      <datalist id="fs-groups">{groups.map((g) => <option key={g} value={g} />)}</datalist>
      <datalist id="fs-subs">{subs.map((g) => <option key={g} value={g} />)}</datalist>

      <div className="mgr-table-wrap">
        <table className="mgr-table">
          <thead>
            <tr>
              <th><input type="checkbox" checked={allChecked} onChange={toggleAll} title="Check all shown" /></th>
              <th>Sample</th><th>Folder</th><th>Group</th><th>Subgroup</th><th>Events</th>
            </tr>
          </thead>
          <tbody>
            {visible.map((s) => (
              <SampleRow key={s.id} s={s} checked={checked.has(s.id)} onToggle={() => toggle(s.id)} onChanged={onChanged} />
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function SampleRow({
  s,
  checked,
  onToggle,
  onChanged,
}: {
  s: SampleMeta;
  checked: boolean;
  onToggle: () => void;
  onChanged: () => void;
}) {
  const [group, setGroup] = useState(s.group ?? "");
  const [sub, setSub] = useState(s.subgroup ?? "");
  // Follow external (bulk) changes.
  useEffect(() => setGroup(s.group ?? ""), [s.group]);
  useEffect(() => setSub(s.subgroup ?? ""), [s.subgroup]);

  async function commit() {
    const upd: { group?: string; subgroup?: string } = {};
    if (group !== (s.group ?? "") && group.trim()) upd.group = group.trim();
    if (sub !== (s.subgroup ?? "")) upd.subgroup = sub.trim();
    if (Object.keys(upd).length === 0) return;
    await api.setGroup(s.id, upd);
    onChanged();
  }
  const onKey = (e: { key: string }) => { if (e.key === "Enter") commit(); };

  return (
    <tr className={checked ? "checked" : undefined}>
      <td><input type="checkbox" checked={checked} onChange={onToggle} /></td>
      <td className="sample-name">{s.name}</td>
      <td className="muted">{s.origin ?? "—"}</td>
      <td><input className="group-edit" list="fs-groups" value={group} onChange={(e) => setGroup(e.target.value)} onBlur={commit} onKeyDown={onKey} /></td>
      <td><input className="group-edit" list="fs-subs" value={sub} onChange={(e) => setSub(e.target.value)} onBlur={commit} onKeyDown={onKey} /></td>
      <td className="muted">{s.n_events.toLocaleString()}</td>
    </tr>
  );
}

function MarkerEditor({ onChanged }: { onChanged: () => void }) {
  const [rows, setRows] = useState<MarkerInfo[]>([]);
  const [err, setErr] = useState("");

  useEffect(() => {
    api.markers().then(setRows).catch((e) => setErr((e as Error).message));
  }, []);

  async function save(det: string, marker: string) {
    try {
      const r = await api.setMarker(det, marker);
      setRows((prev) => prev.map((x) => (x.detector === det ? r : x)));
      onChanged();
    } catch (e) {
      setErr((e as Error).message);
    }
  }

  return (
    <div className="marker-editor">
      <p className="muted">Name the molecule measured on each detector (e.g. BL1 → CD4). Shown on axes and in stats.</p>
      {err && <div className="banner error">Error: {err}</div>}
      <table className="mgr-table">
        <thead><tr><th>Detector</th><th>Fluor</th><th>Marker</th><th>Shown as</th></tr></thead>
        <tbody>
          {rows.map((r) => (
            <MarkerRow key={r.detector} r={r} onSave={(m) => save(r.detector, m)} />
          ))}
        </tbody>
      </table>
    </div>
  );
}

function MarkerRow({ r, onSave }: { r: MarkerInfo; onSave: (m: string) => void }) {
  const [v, setV] = useState(r.marker);
  useEffect(() => setV(r.marker), [r.marker]);
  const commit = () => { if (v !== r.marker) onSave(v); };
  return (
    <tr>
      <td className="sample-name">{r.detector}</td>
      <td className="muted">{r.fluor || "—"}</td>
      <td>
        <input className="group-edit" value={v} onChange={(e) => setV(e.target.value)} onBlur={commit}
          onKeyDown={(e) => { if (e.key === "Enter") commit(); }} />
      </td>
      <td className="muted">{r.label}</td>
    </tr>
  );
}


// Rename a group / subgroup on every sample that has it (all folders, or one).
function GroupRenamer({ samples, onChanged }: { samples: SampleMeta[]; onChanged: () => void }) {
  const [origin, setOrigin] = useState("");
  const [msg, setMsg] = useState("");
  const origins = [...new Set(samples.map((s) => s.origin ?? "—"))];
  const scoped = samples.filter((s) => !origin || (s.origin ?? "—") === origin);

  const count = (field: "group" | "subgroup") => {
    const m = new Map<string, number>();
    for (const s of scoped) {
      const v = (field === "group" ? s.group : s.subgroup) ?? "";
      if (v) m.set(v, (m.get(v) ?? 0) + 1);
    }
    return [...m.entries()];
  };

  async function rename(field: "group" | "subgroup", old: string, next: string) {
    const nv = next.trim();
    if (nv === old) return;
    if (field === "group" && !nv) { setMsg("Group name cannot be empty."); return; }
    try {
      const r = await api.renameGroup({ field, old, new: nv, origin: origin || undefined });
      setMsg(`${field === "group" ? "Group" : "Subgroup"} "${old}" → "${nv || "(none)"}" on ${r.changed} sample(s).`);
      onChanged();
    } catch (e) {
      setMsg(`Error: ${(e as Error).message}`);
    }
  }

  return (
    <div className="group-renamer">
      <div className="mgr-row">
        <select value={origin} onChange={(e) => setOrigin(e.target.value)} title="Scope">
          <option value="">All folders</option>
          {origins.map((o) => <option key={o} value={o}>{o}</option>)}
        </select>
        <span className="muted">Edit a name and press Enter. Renaming to an existing name merges the two.</span>
      </div>
      {msg && <div className="muted">{msg}</div>}
      <div className="rename-cols">
        {(["group", "subgroup"] as const).map((field) => (
          <table key={field} className="mgr-table">
            <thead><tr><th>{field === "group" ? "Group" : "Subgroup"}</th><th>Samples</th></tr></thead>
            <tbody>
              {count(field).map(([name, n]) => (
                <RenameRow key={`${origin}|${name}`} name={name} n={n} onRename={(v) => rename(field, name, v)} />
              ))}
              {count(field).length === 0 && <tr><td colSpan={2} className="muted">none</td></tr>}
            </tbody>
          </table>
        ))}
      </div>
    </div>
  );
}

function RenameRow({ name, n, onRename }: { name: string; n: number; onRename: (v: string) => void }) {
  const [v, setV] = useState(name);
  useEffect(() => setV(name), [name]);
  return (
    <tr>
      <td>
        <input className="group-edit" value={v} onChange={(e) => setV(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter") onRename(v); if (e.key === "Escape") setV(name); }}
          onBlur={() => setV(name)} />
      </td>
      <td className="muted">{n}</td>
    </tr>
  );
}
