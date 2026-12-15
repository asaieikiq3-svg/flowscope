import { useEffect, useState } from "react";
import { api, type FsListing } from "./api";
import { T } from "./i18n";

// Folder picker for the local machine (served by the local Python API).
// Navigate by clicking folder names, tick any number of folders (also across
// different parents), optionally include their subfolders, then load all at once.
export function FolderBrowser({
  onLoaded,
  onClose,
}: {
  onLoaded: (msg: string) => void;
  onClose: () => void;
}) {
  const [listing, setListing] = useState<FsListing | null>(null);
  const [jump, setJump] = useState("");
  const [picked, setPicked] = useState<string[]>([]);
  const [recursive, setRecursive] = useState(true);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);

  async function open(path: string) {
    setErr("");
    try {
      const l = await api.fsList(path);
      setListing(l);
      setJump(l.path);
      localStorage.setItem("fs-last-dir", l.path);
    } catch (e) {
      setErr((e as Error).message);
    }
  }

  useEffect(() => {
    open(localStorage.getItem("fs-last-dir") ?? "");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const toggle = (p: string) =>
    setPicked((prev) => (prev.includes(p) ? prev.filter((x) => x !== p) : [...prev, p]));

  async function load() {
    if (picked.length === 0) return;
    setBusy(true);
    setErr("");
    try {
      const r = await api.loadMany(picked, recursive);
      const bad = Object.entries(r.errors);
      onLoaded(
        `Loaded ${r.count} sample(s) from ${picked.length} folder(s)` +
          (bad.length ? ` · skipped: ${bad.map(([p, m]) => `${p} (${m})`).join(", ")}` : "")
      );
      setPicked([]);
      onClose();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const here = listing?.path ?? "";
  return (
    <div className="folder-browser">
      <div className="fb-head">
        <b>{T("Load folders")}</b>
        <button className="icon-btn" title={T("Close")} onClick={onClose}>✕</button>
      </div>
      <div className="mgr-row">
        <button className="seg icon" title={T("Up")} disabled={listing?.parent == null} onClick={() => open(listing?.parent ?? "")}>⬆</button>
        <button className="seg icon" title={T("Drives / home")} onClick={() => open("")}>🖴</button>
        <input
          type="text"
          className="fb-path"
          value={jump}
          placeholder={T("Type a folder path and press Enter")}
          onChange={(e) => setJump(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter") open(jump.trim()); }}
        />
      </div>
      {err && <div className="banner error">Error: {err}</div>}

      <div className="fb-list">
        {here && (
          <label className="fb-item fb-here">
            <input type="checkbox" checked={picked.includes(here)} onChange={() => toggle(here)} />
            <span>{T("This folder")}</span>
            <span className="muted">({listing?.files.length ?? 0} files)</span>
          </label>
        )}
        {listing?.dirs.map((d) => (
          <div key={d.path} className="fb-item">
            {here && <input type="checkbox" checked={picked.includes(d.path)} onChange={() => toggle(d.path)} />}
            <button className="link-btn fb-dir" onClick={() => open(d.path)} title={T("Open")}>📁 {d.name}</button>
            {d.n_files > 0 && <span className="fb-count">{d.n_files} files</span>}
          </div>
        ))}
        {listing && listing.dirs.length === 0 && <p className="muted">{T("No subfolders.")}</p>}
      </div>

      {picked.length > 0 && (
        <div className="fb-picked">
          {picked.map((p) => (
            <span key={p} className="chip" title={p}>
              {p.split(/[\\/]/).filter(Boolean).pop() ?? p}
              <button className="chip-x" onClick={() => toggle(p)}>×</button>
            </span>
          ))}
        </div>
      )}

      <div className="mgr-row fb-actions">
        <label className="export-check" title={T("Also load every subfolder that contains .fcs/.atx (each becomes its own folder in the list)")}>
          <input type="checkbox" checked={recursive} onChange={(e) => setRecursive(e.target.checked)} />
          {T("include subfolders")}
        </label>
        <span className="spacer" />
        <button onClick={load} disabled={busy || picked.length === 0}>
          {busy ? "Loading…" : `Load ${picked.length} folder(s)`}
        </button>
      </div>
    </div>
  );
}
