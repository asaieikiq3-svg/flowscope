import { useEffect, useState } from "react";
import { api, type SessionInfo } from "./api";
import { T } from "./i18n";

// Save / open / delete named sessions. A session stores the loaded folders and
// files, groups / subgroups, marker names, plots and gates. "_autosave" is
// written automatically a few seconds after every change.
export function SessionPanel({
  onSave,
  onOpen,
  onClose,
}: {
  onSave: (name: string) => Promise<string>;   // returns a status message
  onOpen: (name: string) => Promise<void>;
  onClose: () => void;
}) {
  const [list, setList] = useState<SessionInfo[]>([]);
  const [name, setName] = useState(() => `session_${new Date().toISOString().slice(0, 10)}`);
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);

  const reload = () => api.sessions().then(setList).catch((e) => setMsg(`Error: ${(e as Error).message}`));
  useEffect(() => { reload(); }, []);

  async function save() {
    if (!name.trim()) return;
    if (list.some((s) => s.name === name.trim()) && !window.confirm(`Overwrite session "${name.trim()}"?`)) return;
    setBusy(true);
    try {
      setMsg(await onSave(name.trim()));
      reload();
    } finally {
      setBusy(false);
    }
  }

  async function open(n: string) {
    setBusy(true);
    try {
      await onOpen(n);
    } finally {
      setBusy(false);
    }
  }

  async function remove(n: string) {
    if (!window.confirm(`Delete session "${n}"?`)) return;
    await api.deleteSession(n);
    reload();
  }

  const label = (n: string) =>
    n === "_autosave" ? "⟳ autosave (latest)" : n === "_autosave_previous" ? "⟳ autosave (previous run)" : n;

  return (
    <div className="session-panel">
      <div className="fb-head">
        <b>{T("Sessions")}</b>
        <button className="icon-btn" title={T("Close")} onClick={onClose}>✕</button>
      </div>
      <div className="mgr-row">
        <input type="text" className="small-input" value={name} onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter") save(); }} />
        <button onClick={save} disabled={busy}>{T("💾 Save")}</button>
        {msg && <span className="muted">{msg}</span>}
      </div>
      <table className="mgr-table">
        <thead><tr><th>{T("Session")}</th><th>{T("Saved")}</th><th>{T("Samples")}</th><th>{T("Plots")}</th><th>{T("Gates")}</th><th></th></tr></thead>
        <tbody>
          {list.map((s) => (
            <tr key={s.name}>
              <td>{label(s.name)}</td>
              <td className="muted">{s.saved_at}</td>
              <td>{s.n_samples}</td><td>{s.n_plots}</td><td>{s.n_gates}</td>
              <td>
                <button className="seg" disabled={busy} onClick={() => open(s.name)}>{T("Open")}</button>
                {" "}
                <button className="icon-btn danger" title={T("Delete")} onClick={() => remove(s.name)}>🗑</button>
              </td>
            </tr>
          ))}
          {list.length === 0 && <tr><td colSpan={6} className="muted">{T("No saved sessions yet.")}</td></tr>}
        </tbody>
      </table>
      <p className="muted">
        Opening a session replaces the current work: the saved folders/files are re-read from disk, then groups, markers,
        plots and gates are restored. Work is also autosaved a few seconds after every change.
      </p>
    </div>
  );
}
