import { useEffect, useState } from "react";
import { api, type MarkerInfo, type SampleMeta } from "./api";
import { matchesQuery } from "./SampleTree";
import { T } from "./i18n";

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
  const [tab, setTab] = useState<"groups" | "auto" | "rename" | "reps" | "markers">("groups");
  return (
    <div className="manager">
      <div className="param-buttons">
        <button className={tab === "groups" ? "seg active" : "seg"} onClick={() => setTab("groups")}>
          {T("Groups / subgroups")}
        </button>
        <button className={tab === "auto" ? "seg active" : "seg"} onClick={() => setTab("auto")}>
          {T("Auto from names")}
        </button>
        <button className={tab === "rename" ? "seg active" : "seg"} onClick={() => setTab("rename")}>
          {T("Rename groups")}
        </button>
        <button className={tab === "reps" ? "seg active" : "seg"} onClick={() => setTab("reps")}>
          {T("Experiments (Rep)")}
        </button>
        <button className={tab === "markers" ? "seg active" : "seg"} onClick={() => setTab("markers")}>
          {T("Marker names")}
        </button>
      </div>
      {tab === "groups" ? (
        <GroupEditor samples={samples} onChanged={onChanged} />
      ) : tab === "auto" ? (
        <AutoAssign samples={samples} onChanged={onChanged} />
      ) : tab === "reps" ? (
        <RepEditor samples={samples} onChanged={onChanged} />
      ) : tab === "rename" ? (
        <GroupRenamer samples={samples} onChanged={onChanged} />
      ) : (
        <MarkerEditor samples={samples} onChanged={onLabelsChanged} />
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
        <input type="text" placeholder={T("Search")} value={query} onChange={(e) => setQuery(e.target.value)} />
        <select value={origin} onChange={(e) => setOrigin(e.target.value)} title={T("Folder / .atx")}>
          <option value="">{T("All folders")}</option>
          {origins.map((o) => <option key={o} value={o}>{o}</option>)}
        </select>
        <span className="muted">{visible.length} / {samples.length} shown · {targets.length} checked</span>
      </div>

      <div className="mgr-row">
        <input className="small-input" list="fs-groups" placeholder={T("Group")} value={bulkGroup}
          onChange={(e) => setBulkGroup(e.target.value)} />
        <button className="seg" onClick={() => apply("group")}>{T("Set group")}</button>
        <input className="small-input" list="fs-subs" placeholder={T("Subgroup (empty = clear)")} value={bulkSub}
          onChange={(e) => setBulkSub(e.target.value)} />
        <button className="seg" onClick={() => apply("subgroup")}>{T("Set subgroup")}</button>
        {msg && <span className="muted">{msg}</span>}
      </div>
      <datalist id="fs-groups">{groups.map((g) => <option key={g} value={g} />)}</datalist>
      <datalist id="fs-subs">{subs.map((g) => <option key={g} value={g} />)}</datalist>

      <div className="mgr-table-wrap">
        <table className="mgr-table">
          <thead>
            <tr>
              <th><input type="checkbox" checked={allChecked} onChange={toggleAll} title={T("Check all shown")} /></th>
              <th>{T("Sample")}</th><th>{T("Folder")}</th><th>{T("Group")}</th><th>{T("Subgroup")}</th><th>{T("Events")}</th>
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

function MarkerEditor({ samples, onChanged }: { samples: SampleMeta[]; onChanged: () => void }) {
  const [rows, setRows] = useState<MarkerInfo[]>([]);
  const [err, setErr] = useState("");
  // "" = all folders; otherwise names apply to that folder/.atx only
  // (different antibody panels in different folders).
  const [origin, setOrigin] = useState("");
  const origins = [...new Set(samples.map((s) => s.origin ?? "—"))];

  useEffect(() => {
    api.markers(origin || undefined).then(setRows).catch((e) => setErr((e as Error).message));
  }, [origin]);

  async function save(det: string, marker: string) {
    try {
      const r = await api.setMarker(det, marker, origin || undefined);
      setRows((prev) => prev.map((x) => (x.detector === det ? r : x)));
      onChanged();
    } catch (e) {
      setErr((e as Error).message);
    }
  }

  return (
    <div className="marker-editor">
      <div className="mgr-row">
        <select value={origin} onChange={(e) => setOrigin(e.target.value)} title={T("Which folder the names apply to")}>
          <option value="">{T("All folders")}</option>
          {origins.map((o) => <option key={o} value={o}>{o}</option>)}
        </select>
        <span className="muted">
          Name the molecule on each detector (e.g. BL1 → CD4). Different antibody panels: pick the folder and name its
          markers separately; "All folders" overwrites every folder.
        </span>
      </div>
      {err && <div className="banner error">Error: {err}</div>}
      <table className="mgr-table">
        <thead><tr><th>{T("Detector")}</th><th>Fluor</th><th>{T("Marker")}</th><th>{T("Shown as")}</th></tr></thead>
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
      <td className="muted">
        {r.label}
        {r.varies && r.varies.length > 1 && <span className="adjusted-badge" title={r.varies.join("\n")}> differs by folder: {r.varies.join(" / ")}</span>}
      </td>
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
        <select value={origin} onChange={(e) => setOrigin(e.target.value)} title={T("Scope")}>
          <option value="">{T("All folders")}</option>
          {origins.map((o) => <option key={o} value={o}>{o}</option>)}
        </select>
        <span className="muted">{T("Edit a name and press Enter. Renaming to an existing name merges the two.")}</span>
      </div>
      {msg && <div className="muted">{msg}</div>}
      <BulkRename
        groups={count("group").map(([n]) => n)}
        subs={count("subgroup").map(([n]) => n)}
        origin={origin}
        onDone={(m) => { setMsg(m); onChanged(); }}
      />
      <div className="rename-cols">
        {(["group", "subgroup"] as const).map((field) => (
          <table key={field} className="mgr-table">
            <thead><tr><th>{field === "group" ? "Group" : "Subgroup"}</th><th>{T("Samples")}</th></tr></thead>
            <tbody>
              {count(field).map(([name, n]) => (
                <RenameRow key={`${origin}|${name}`} name={name} n={n} onRename={(v) => rename(field, name, v)} />
              ))}
              {count(field).length === 0 && <tr><td colSpan={2} className="muted">{T("none")}</td></tr>}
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


// Bulk rename: find / replace (optionally regex), add a prefix / suffix, with
// a live preview of every name that will change. Applied in one request, so
// all names change simultaneously.
function BulkRename({
  groups,
  subs,
  origin,
  onDone,
}: {
  groups: string[];
  subs: string[];
  origin: string;
  onDone: (msg: string) => void;
}) {
  const [field, setField] = useState<"group" | "subgroup">("group");
  const [find, setFind] = useState("");
  const [repl, setRepl] = useState("");
  const [regex, setRegex] = useState(false);
  const [caseSens, setCaseSens] = useState(false);
  const [prefix, setPrefix] = useState("");
  const [suffix, setSuffix] = useState("");
  const [onlyMatching, setOnlyMatching] = useState(true);

  const names = field === "group" ? groups : subs;

  let pattern: RegExp | null = null;
  let patErr = "";
  if (find) {
    try {
      const src = regex ? find : find.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      pattern = new RegExp(src, caseSens ? "g" : "gi");
    } catch (e) {
      patErr = (e as Error).message;
    }
  }

  const preview: [string, string][] = names
    .map((old): [string, string] => {
      const hit = pattern ? new RegExp(pattern.source, pattern.flags.replace("g", "")).test(old) : true;
      if (pattern && !hit && onlyMatching) return [old, old];
      let nv = pattern ? old.replace(pattern, repl) : old;
      if (!pattern || hit || !onlyMatching) nv = `${prefix}${nv}${suffix}`;
      return [old, nv.trim()];
    })
    .filter(([o, n]) => o !== n);

  const emptyGroup = field === "group" && preview.some(([, n]) => !n);
  const merged = new Set(preview.map(([, n]) => n)).size < preview.length ||
    preview.some(([, n]) => names.includes(n) && !preview.some(([o]) => o === n));

  async function apply() {
    if (preview.length === 0 || emptyGroup) return;
    try {
      const r = await api.bulkRename({ field, mapping: Object.fromEntries(preview), origin: origin || undefined });
      onDone(`Renamed ${preview.length} ${field}(s) on ${r.changed} sample(s).`);
      setFind(""); setRepl(""); setPrefix(""); setSuffix("");
    } catch (e) {
      onDone(`Error: ${(e as Error).message}`);
    }
  }

  return (
    <div className="bulk-rename">
      <div className="mgr-row">
        <b>{T("Bulk rename")}</b>
        <select value={field} onChange={(e) => setField(e.target.value as "group" | "subgroup")}>
          <option value="group">{T("groups")}</option>
          <option value="subgroup">{T("subgroups")}</option>
        </select>
        <input className="small-input" placeholder={T("Find")} value={find} onChange={(e) => setFind(e.target.value)} />
        <span className="muted">→</span>
        <input className="small-input" placeholder={T("Replace with")} value={repl} onChange={(e) => setRepl(e.target.value)} />
        <label className="export-check" title="Regular expression, e.g. ^Sample_ or _(\d+)h$ → $1h">
          <input type="checkbox" checked={regex} onChange={(e) => setRegex(e.target.checked)} /> {T("regex")}
        </label>
        <label className="export-check">
          <input type="checkbox" checked={caseSens} onChange={(e) => setCaseSens(e.target.checked)} /> {T("match case")}
        </label>
      </div>
      <div className="mgr-row">
        <input className="small-input" placeholder={T("Add prefix")} value={prefix} onChange={(e) => setPrefix(e.target.value)} />
        <input className="small-input" placeholder={T("Add suffix")} value={suffix} onChange={(e) => setSuffix(e.target.value)} />
        {find && (
          <label className="export-check" title={T("Prefix / suffix only on names that match Find")}>
            <input type="checkbox" checked={onlyMatching} onChange={(e) => setOnlyMatching(e.target.checked)} /> {T("only matching names")}
          </label>
        )}
        <span className="spacer" />
        <button className="seg active" disabled={preview.length === 0 || emptyGroup || !!patErr} onClick={apply}>
          Apply to {preview.length} name(s)
        </button>
      </div>
      {patErr && <div className="range-err">Invalid pattern: {patErr}</div>}
      {emptyGroup && <div className="range-err">{T("A group name would become empty.")}</div>}
      {merged && preview.length > 0 && <div className="muted">Note: some names become identical and will be merged.</div>}
      {preview.length > 0 && (
        <div className="mgr-table-wrap bulk-preview">
          <table className="mgr-table">
            <thead><tr><th>{T("Before")}</th><th></th><th>{T("After")}</th></tr></thead>
            <tbody>
              {preview.map(([o, n]) => (
                <tr key={o}><td>{o}</td><td className="muted">→</td><td><b>{n || "(none)"}</b></td></tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}


// Auto-assign groups / subgroups from sample names: take a token after
// splitting by a delimiter, capture with a regular expression, or look for
// keywords. Live preview; unmatched samples are left unchanged.
function AutoAssign({ samples, onChanged }: { samples: SampleMeta[]; onChanged: () => void }) {
  const [field, setField] = useState<"subgroup" | "group">("subgroup");
  const [method, setMethod] = useState<"token" | "regex" | "keywords">("token");
  const [delim, setDelim] = useState("_");
  const [index, setIndex] = useState(2);           // 1-based; negative = from the end
  const [count, setCount] = useState(1);           // tokens to join
  const [pattern, setPattern] = useState("(Control|Drug[A-Z])");
  const [keywords, setKeywords] = useState("Control, DrugA, DrugB");
  const [caseSens, setCaseSens] = useState(false);
  const [stripExt, setStripExt] = useState(true);
  const [origin, setOrigin] = useState("");
  const [query, setQuery] = useState("");
  const [msg, setMsg] = useState("");

  const origins = [...new Set(samples.map((s) => s.origin ?? "—"))];
  const scoped = samples.filter((s) => (!origin || (s.origin ?? "—") === origin) && matchesQuery(s, query));

  let reErr = "";
  let re: RegExp | null = null;
  if (method === "regex") {
    try { re = new RegExp(pattern, caseSens ? "" : "i"); } catch (e) { reErr = (e as Error).message; }
  }
  const kws = keywords.split(",").map((k) => k.trim()).filter(Boolean);

  function extract(nameRaw: string): string | null {
    const name = stripExt ? nameRaw.replace(/\.(fcs|atx)$/i, "") : nameRaw;
    if (method === "token") {
      if (!delim) return null;
      const parts = name.split(delim);
      const start = index > 0 ? index - 1 : parts.length + index;
      if (start < 0 || start >= parts.length) return null;
      const v = parts.slice(start, start + Math.max(1, count)).join(delim).trim();
      return v || null;
    }
    if (method === "regex") {
      if (!re) return null;
      const m = re.exec(name);
      if (!m) return null;
      return (m[1] ?? m[0]).trim() || null;
    }
    const low = caseSens ? name : name.toLowerCase();
    // Longest keyword first so "DrugAB" wins over "DrugA".
    const hit = [...kws].sort((a, b) => b.length - a.length).find((k) => low.includes(caseSens ? k : k.toLowerCase()));
    return hit ?? null;
  }

  const preview = scoped.map((s) => ({ s, cur: (field === "group" ? s.group : s.subgroup) ?? "", v: extract(s.name) }));
  const changes = preview.filter((p) => p.v !== null && p.v !== p.cur);
  const values = [...new Set(preview.map((p) => p.v).filter((v): v is string => !!v))];

  async function apply() {
    if (changes.length === 0) return;
    try {
      const r = await api.assign(field, Object.fromEntries(changes.map((c) => [c.s.id, c.v as string])));
      setMsg(`Set ${field} on ${r.changed} sample(s).`);
      onChanged();
    } catch (e) {
      setMsg(`Error: ${(e as Error).message}`);
    }
  }

  return (
    <div className="auto-assign">
      <div className="mgr-row">
        <span className="muted">{T("Set")}</span>
        <select value={field} onChange={(e) => setField(e.target.value as "subgroup" | "group")}>
          <option value="subgroup">{T("subgroup")}</option>
          <option value="group">{T("group")}</option>
        </select>
        <span className="muted">{T("from the sample name by")}</span>
        <select value={method} onChange={(e) => setMethod(e.target.value as "token" | "regex" | "keywords")}>
          <option value="token">{T("splitting at a delimiter")}</option>
          <option value="keywords">{T("finding keywords")}</option>
          <option value="regex">{T("regular expression")}</option>
        </select>
        <select value={origin} onChange={(e) => setOrigin(e.target.value)} title={T("Samples to change")}>
          <option value="">{T("All folders")}</option>
          {origins.map((o) => <option key={o} value={o}>{o}</option>)}
        </select>
        <input type="text" className="small-input" placeholder={T("Filter samples")} value={query} onChange={(e) => setQuery(e.target.value)} />
      </div>
      <div className="mgr-row">
        {method === "token" && (
          <>
            <span className="muted">{T("delimiter")}</span>
            <input className="small-input tiny" value={delim} onChange={(e) => setDelim(e.target.value)} />
            <span className="muted">{T("take part #")}</span>
            <input className="small-input tiny" type="number" value={index} onChange={(e) => setIndex(Number(e.target.value) || 1)}
              title={T("1 = first part; -1 = last part")} />
            <span className="muted">{T("and join")}</span>
            <input className="small-input tiny" type="number" min={1} value={count} onChange={(e) => setCount(Math.max(1, Number(e.target.value) || 1))} />
            <span className="muted">{T("part(s)")}</span>
          </>
        )}
        {method === "keywords" && (
          <>
            <span className="muted">{T("keywords (comma-separated)")}</span>
            <input className="small-input wide" value={keywords} onChange={(e) => setKeywords(e.target.value)} />
          </>
        )}
        {method === "regex" && (
          <>
            <span className="muted">{T("pattern (group 1 = value)")}</span>
            <input className="small-input wide" value={pattern} onChange={(e) => setPattern(e.target.value)} />
          </>
        )}
        {method !== "token" && (
          <label className="export-check"><input type="checkbox" checked={caseSens} onChange={(e) => setCaseSens(e.target.checked)} /> {T("match case")}</label>
        )}
        <label className="export-check"><input type="checkbox" checked={stripExt} onChange={(e) => setStripExt(e.target.checked)} /> {T("ignore .fcs")}</label>
        <span className="spacer" />
        <button className="seg active" disabled={changes.length === 0 || !!reErr} onClick={apply}>
          Apply to {changes.length} sample(s)
        </button>
      </div>
      {reErr && <div className="range-err">Invalid pattern: {reErr}</div>}
      {msg && <div className="muted">{msg}</div>}
      <div className="muted">
        Found values: {values.length ? values.join(", ") : "—"} · {preview.filter((p) => p.v === null).length} sample(s) not matched (left unchanged)
      </div>
      <div className="mgr-table-wrap bulk-preview">
        <table className="mgr-table">
          <thead><tr><th>{T("Sample")}</th><th>{T("Folder")}</th><th>Current {field}</th><th></th><th>{T("New")}</th></tr></thead>
          <tbody>
            {preview.map(({ s, cur, v }) => (
              <tr key={s.id} className={v !== null && v !== cur ? "checked" : undefined}>
                <td className="sample-name">{s.name}</td>
                <td className="muted">{s.origin ?? "—"}</td>
                <td className="muted">{cur || "—"}</td>
                <td className="muted">→</td>
                <td>{v === null ? <span className="muted">{T("(no match)")}</span> : <b>{v}</b>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}


// Which folders belong to the same experiment (Rep). Folders measured on the
// same day (e.g. two panels, or split exports) get the same Rep label; Control
// pairing, replicate averaging and the mixed model all use the Rep.
function dateIn(name: string): string | null {
  const m = name.match(/(20\d{2})[-_.]?(\d{2})[-_.]?(\d{2})/) ?? name.match(/(?<!\d)(\d{2})(\d{2})(\d{2})(?!\d)/);
  if (!m) return null;
  return m[1].length === 4 ? `${m[1]}-${m[2]}-${m[3]}` : `20${m[1]}-${m[2]}-${m[3]}`;
}

function RepEditor({ samples, onChanged }: { samples: SampleMeta[]; onChanged: () => void }) {
  const [reps, setReps] = useState<Record<string, string>>({});
  const [msg, setMsg] = useState("");
  useEffect(() => { api.reps().then(setReps).catch((e) => setMsg(`Error: ${(e as Error).message}`)); }, [samples.length]);

  const origins = Object.keys(reps);
  const nOf = (o: string) => samples.filter((s) => (s.origin ?? "—") === o).length;
  const labels = [...new Set(Object.values(reps))];

  async function save(next: Record<string, string>) {
    try {
      setReps(await api.setReps(next));
      setMsg("Saved.");
      onChanged();
    } catch (e) {
      setMsg(`Error: ${(e as Error).message}`);
    }
  }

  function byDate() {
    const next: Record<string, string> = {};
    let n = 0;
    for (const o of origins) {
      const d = dateIn(o);
      if (d) { next[o] = d; n++; } else next[o] = reps[o];
    }
    setMsg(n ? `Found a date in ${n} folder name(s); press Save to apply.` : "No date found in the folder names.");
    setReps(next);
  }

  return (
    <div className="rep-editor">
      <div className="mgr-row">
        <span className="muted">
          {T("Folders with the same Rep label are treated as one experiment (same day): Control pairing, replicate averaging and the mixed-model blocks use it.")}
        </span>
      </div>
      <div className="mgr-row">
        <button className="seg" onClick={byDate} title={T("Use the date in each folder name (e.g. 20260914) as its Rep")}>
          {T("Rep = date in folder name")}
        </button>
        <button className="seg" onClick={() => setReps(Object.fromEntries(origins.map((o) => [o, o])))}>{T("one Rep per folder")}</button>
        <span className="spacer" />
        <button className="seg active" onClick={() => save(reps)}>{T("Save")}</button>
        {msg && <span className="muted">{msg}</span>}
      </div>
      <datalist id="fs-reps">{labels.map((l) => <option key={l} value={l} />)}</datalist>
      <table className="mgr-table">
        <thead><tr><th>{T("Folder / .atx")}</th><th>{T("Samples")}</th><th>{T("Experiment (Rep)")}</th><th>{T("Folders in this Rep")}</th></tr></thead>
        <tbody>
          {origins.map((o) => (
            <tr key={o}>
              <td className="sample-name">{o}</td>
              <td className="muted">{nOf(o)}</td>
              <td>
                <input className="group-edit wide-edit" list="fs-reps" value={reps[o] ?? ""}
                  onChange={(e) => setReps({ ...reps, [o]: e.target.value })} />
              </td>
              <td className="muted">{origins.filter((x) => (reps[x] || x) === (reps[o] || o)).length}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
