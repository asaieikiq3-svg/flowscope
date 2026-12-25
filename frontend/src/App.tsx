import { useEffect, useMemo, useRef, useState } from "react";
import { api, API_VERSION, type SampleMeta, type SessionInfo } from "./api";
import { SessionPanel } from "./SessionPanel";
import { SampleTree } from "./SampleTree";
import { SampleManager } from "./SampleManager";
import { FolderBrowser } from "./FolderBrowser";
import { collectDropped, uploadFile } from "./dropload";
import { type PanelState, PlotPanel } from "./PlotPanel";
import { getLang, type Lang, setLang, T } from "./i18n";
import { applyTheme, getTheme, setTheme, type Theme } from "./theme";
import { HelpPanel } from "./HelpPanel";
import { Splitter, useStoredWidth } from "./Splitter";
import { appTitleParts, applyUltra, FUN_MODE_AVAILABLE, isUltra, NORMAL_NAME, setUltra, silly, ULTRA_NAME } from "./funMode"; // funMode

// Layout: compact load bar on top, an optional "Manage samples" section
// (groups / subgroups / markers), then a sample browser sidebar next to the
// plot grid. Clicking a sample in the sidebar shows it in every plot.
export function App() {
  const [path, setPath] = useState("");
  const [samples, setSamples] = useState<SampleMeta[]>([]);
  const [loading, setLoading] = useState(false);
  const [backendOk, setBackendOk] = useState<boolean | null>(null);
  const [manageOpen, setManageOpen] = useState(false);
  const [browseOpen, setBrowseOpen] = useState(false);
  // n increments on every pick so re-clicking the same sample re-syncs plots.
  const [active, setActive] = useState<{ id: string; n: number } | null>(null);
  const [labelsRev, setLabelsRev] = useState(0);
  // Language / app name: changing them re-renders the whole app.
  const [, setUiRev] = useState(0);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  // Sample list column: drag the divider to resize, hide with ☰.
  const [sideW, dragSide, resetSide] = useStoredWidth("fs-side-w", 230, 150, () => window.innerWidth * 0.4);
  const [sideHidden, setSideHidden] = useState(localStorage.getItem("fs-side-hidden") === "1");
  useEffect(() => { localStorage.setItem("fs-side-hidden", sideHidden ? "1" : "0"); }, [sideHidden]);
  useEffect(() => { applyTheme(); applyUltra(); document.documentElement.lang = getLang(); }, []); // funMode
  // Status messages (joke mode adds an emoji).
  const [statusRaw, setStatusRaw] = useState("");
  const setStatus = (m: string) => setStatusRaw(silly(m)); // funMode: silly()
  const status = statusRaw;

  // --- sessions -----------------------------------------------------------
  const [sessionOpen, setSessionOpen] = useState(false);
  const [apiOld, setApiOld] = useState<number | null>(null);
  const [appVersion, setAppVersion] = useState("");
  const [restore, setRestore] = useState<{ state: PanelState; n: number } | null>(null);
  const [autoOffer, setAutoOffer] = useState<SessionInfo | null>(null);
  const panelRef = useRef<PanelState | null>(null);
  const samplesRef = useRef<SampleMeta[]>([]);
  samplesRef.current = samples;
  const autoTimer = useRef<number | undefined>(undefined);
  const restoringRef = useRef(false);
  // Autosave is paused until the startup check is done, and — when an
  // autosave exists — until the user picks Restore or dismiss. Otherwise a
  // freshly opened (empty) tab would overwrite the saved work.
  const blockedRef = useRef(true);
  const dirtyRef = useRef(false);

  function canAutosave() {
    return !blockedRef.current && !restoringRef.current && samplesRef.current.length > 0 && !!panelRef.current;
  }

  // Autosave a few seconds after the last change (plots, gates, groups...).
  function scheduleAutosave() {
    dirtyRef.current = true;
    window.clearTimeout(autoTimer.current);
    autoTimer.current = window.setTimeout(() => {
      if (!canAutosave()) return;
      dirtyRef.current = false;
      api.saveSession("_autosave", { panel: panelRef.current }).catch(() => {});
    }, 4000);
  }

  // Save immediately when the tab is hidden or closed (sendBeacon survives
  // the page unloading), so the last seconds of work are not lost.
  useEffect(() => {
    const flush = () => {
      if (!dirtyRef.current || !canAutosave()) return;
      dirtyRef.current = false;
      window.clearTimeout(autoTimer.current);
      const body = new Blob([JSON.stringify({ name: "_autosave", ui: { panel: panelRef.current } })], { type: "application/json" });
      if (!navigator.sendBeacon("/api/sessions/save", body)) {
        fetch("/api/sessions/save", { method: "POST", body, keepalive: true, headers: { "Content-Type": "application/json" } }).catch(() => {});
      }
    };
    const onVis = () => { if (document.visibilityState === "hidden") flush(); };
    window.addEventListener("pagehide", flush);
    document.addEventListener("visibilitychange", onVis);
    return () => {
      window.removeEventListener("pagehide", flush);
      document.removeEventListener("visibilitychange", onVis);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function saveSession(name: string): Promise<string> {
    try {
      const r = await api.saveSession(name, { panel: panelRef.current });
      return `Saved "${r.name}" (${r.saved_at})`;
    } catch (e) {
      return `Error: ${(e as Error).message}`;
    }
  }

  async function openSession(name: string) {
    if (samplesRef.current.length > 0 && !window.confirm(`Open "${name}"? The current work is replaced (it is in the autosave).`)) return;
    restoringRef.current = true;
    setLoading(true);
    setStatus(`Opening session "${name}" (re-reading files)…`);
    try {
      const r = await api.loadSession(name);
      await refresh();
      setActive(null);
      setRestore((prev) => ({ state: r.ui?.panel ?? { specs: [], gates: [], cols: 2 }, n: (prev?.n ?? 0) + 1 }));
      setStatus(`Opened "${name}" (${r.saved_at}) · ${r.count} sample(s)` + (r.warnings.length ? ` · ⚠ ${r.warnings.join("; ")}` : ""));
      setSessionOpen(false);
      setAutoOffer(null);
      blockedRef.current = false;
    } catch (e) {
      setStatus(`Error: ${(e as Error).message}`);
    } finally {
      setLoading(false);
      restoringRef.current = false;
    }
  }

  // Check the backend is reachable at startup; offer the last autosave when
  // the API was restarted (no samples loaded).
  useEffect(() => {
    api
      .health()
      .then((h) => {
        setBackendOk(true);
        if ((h.api_version ?? 0) !== API_VERSION) setApiOld(h.api_version ?? 0);
        if (h.version) setAppVersion(h.version);
        if (h.samples > 0) refresh();
        api.sessions().then((l) => {
          const a = l.find((s) => s.name === "_autosave");
          if (a && a.n_samples > 0) setAutoOffer(a);   // stays blocked until Restore / dismiss
          else blockedRef.current = false;
        }).catch(() => { blockedRef.current = false; });
      })
      .catch(() => setBackendOk(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function refresh() {
    setSamples(await api.samples());
    scheduleAutosave();
  }

  async function onLoad() {
    if (!path.trim()) return;
    setLoading(true);
    setStatus("");
    try {
      const res = await api.load(path.trim());
      await refresh();
      setStatus(`Loaded ${res.count} sample(s).`);
    } catch (e) {
      setStatus(`Error: ${(e as Error).message}`);
    } finally {
      setLoading(false);
    }
  }

  // --- drag & drop loading (files or whole folders from Explorer) ---------
  const [dropOver, setDropOver] = useState(false);
  const hasFiles = (e: DragEvent) => !!e.dataTransfer && [...e.dataTransfer.types].includes("Files");

  useEffect(() => {
    let depth = 0; // dragenter/leave fire for every child element
    const enter = (e: DragEvent) => { if (hasFiles(e)) { depth++; setDropOver(true); } };
    const leave = (e: DragEvent) => { if (hasFiles(e) && --depth <= 0) { depth = 0; setDropOver(false); } };
    const over = (e: DragEvent) => { if (hasFiles(e)) e.preventDefault(); };
    const drop = (e: DragEvent) => {
      if (!hasFiles(e)) return;   // plot-card reordering etc.
      e.preventDefault();
      depth = 0;
      setDropOver(false);
      if (e.dataTransfer) onDropFiles(e.dataTransfer);
    };
    window.addEventListener("dragenter", enter);
    window.addEventListener("dragleave", leave);
    window.addEventListener("dragover", over);
    window.addEventListener("drop", drop);
    return () => {
      window.removeEventListener("dragenter", enter);
      window.removeEventListener("dragleave", leave);
      window.removeEventListener("dragover", over);
      window.removeEventListener("drop", drop);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function onDropFiles(dt: DataTransfer) {
    setLoading(true);
    try {
      const files = await collectDropped(dt);
      if (files.length === 0) { setStatus("No .fcs / .atx files in what was dropped."); return; }
      let n = 0;
      const failed: string[] = [];
      for (let i = 0; i < files.length; i++) {
        setStatus(`Uploading ${i + 1} / ${files.length}: ${files[i].relPath}`);
        try { n += await uploadFile(files[i]); } catch (err) { failed.push(`${files[i].relPath} (${(err as Error).message})`); }
      }
      await refresh();
      setStatus(`Loaded ${n} sample(s) from ${files.length} file(s)` + (failed.length ? ` · failed: ${failed.join(", ")}` : ""));
    } catch (err) {
      setStatus(`Error: ${(err as Error).message}`);
    } finally {
      setLoading(false);
    }
  }

  function pick(id: string) {
    setActive((prev) => ({ id, n: (prev?.n ?? 0) + 1 }));
  }

  const totalEvents = useMemo(
    () => samples.reduce((a, s) => a + s.n_events, 0),
    [samples]
  );

  return (
    <div className="app">
      {dropOver && (
        <div className="drop-overlay">
          <div>{T("Drop .fcs / .atx files or folders to load")}<br /><span className="muted">{T("folders are read recursively; each folder becomes its own group")}</span></div>
        </div>
      )}
      <header>
        <h1 title={T("Settings")} onClick={() => setSettingsOpen(!settingsOpen)} style={{ cursor: "pointer" }}>
          <span className="title-text">{appTitleParts().text}</span>
          {appTitleParts().emoji && <span className="title-emoji">{appTitleParts().emoji}</span>}
        </h1>
        {appVersion && <span className="muted app-version">v{appVersion}</span>}
        <div className="load-bar">
          <input
            type="text"
            placeholder={T("Path, 📂 Browse, or drag & drop files / folders anywhere")}
            value={path}
            onChange={(e) => setPath(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && onLoad()}
          />
          <button onClick={onLoad} disabled={loading || backendOk === false}>
            {loading ? "Loading…" : "Load"}
          </button>
          <button
            className={browseOpen ? "seg active" : "seg"}
            onClick={() => setBrowseOpen(!browseOpen)}
            disabled={backendOk === false}
            title={T("Pick several folders and load them at once")}
          >
            {T("📂 Browse…")}
          </button>
          <button
            className={manageOpen ? "seg active" : "seg"}
            onClick={() => setManageOpen(!manageOpen)}
            disabled={samples.length === 0}
            title={T("Groups, subgroups and marker names")}
          >
            {T("⚙ Manage samples")}
          </button>
          <button className={helpOpen ? "seg active" : "seg"} onClick={() => setHelpOpen(!helpOpen)} title={T("How to use FlowScope")}>
            ❓ {T("Help")}
          </button>
          <span className="settings-wrap">
            <button className={settingsOpen ? "seg active" : "seg"} onClick={() => setSettingsOpen(!settingsOpen)} title={T("Settings")}>
              ⚙
            </button>
            {settingsOpen && (
              <div className="settings-menu">
                <div className="mgr-row">
                  <span className="muted">{T("Language")}</span>
                  <select value={getLang()} onChange={(e) => { setLang(e.target.value as Lang); setUiRev((r) => r + 1); }}>
                    <option value="en">English</option>
                    <option value="ja">日本語</option>
                  </select>
                </div>
                <div className="mgr-row">
                  <span className="muted">{T("Theme")}</span>
                  <select value={getTheme()} onChange={(e) => { setTheme(e.target.value as Theme); setUiRev((r) => r + 1); }}>
                    <option value="dark">{T("Dark")}</option>
                    <option value="light">{T("Light")}</option>
                  </select>
                </div>
                {FUN_MODE_AVAILABLE && ( /* funMode */
                  <div className="mgr-row">
                    <span className="muted">{T("App name")}</span>
                    <select value={isUltra() ? ULTRA_NAME : NORMAL_NAME}
                      onChange={(e) => { setUltra(e.target.value === ULTRA_NAME); setUiRev((r) => r + 1); }}>
                      <option value={NORMAL_NAME}>{NORMAL_NAME}</option>
                      <option value={ULTRA_NAME}>{ULTRA_NAME}</option>
                    </select>
                  </div>
                )}
                <button className="link-btn" onClick={() => setSettingsOpen(false)}>{T("Close")}</button>
              </div>
            )}
          </span>
          <button
            className={sessionOpen ? "seg active" : "seg"}
            onClick={() => setSessionOpen(!sessionOpen)}
            disabled={backendOk === false}
            title={T("Save / open the whole work (data, groups, plots, gates)")}
          >
            {T("💾 Session")}
          </button>
        </div>
        <span className="muted">
          {samples.length} samples · {totalEvents.toLocaleString()} events
          {status && ` · ${status}`}
        </span>
      </header>

      {backendOk === false && (
        <div className="banner error">
          {T("Backend not reachable. Is the Python API running on port 8000?")}
        </div>
      )}

      {helpOpen && (
        <section className="panel help-wrap">
          <HelpPanel onClose={() => setHelpOpen(false)} />
        </section>
      )}

      {apiOld !== null && (
        <div className="banner error">
          The Python API is an older version ({apiOld || "unknown"}, expected {API_VERSION}). Close the API window and
          start <b>_run_api.bat</b> again, then reload this page (Ctrl+Shift+R). Some panels will fail until then.
        </div>
      )}

      {autoOffer && (
        <div className="banner info">
          Autosaved work found ({autoOffer.saved_at}, {autoOffer.n_samples} samples, {autoOffer.n_plots} plots, {autoOffer.n_gates} gates).{" "}
          <button className="seg" onClick={() => openSession("_autosave")} disabled={loading}>{T("Restore")}</button>{" "}
          <button className="link-btn" onClick={() => {
            if (!window.confirm("Start fresh? The autosave will be overwritten by the new work (it is kept as 'autosave (previous run)' only if the API was restarted).")) return;
            setAutoOffer(null);
            blockedRef.current = false;
            scheduleAutosave();
          }}>{T("start fresh")}</button>
          <span className="muted"> {T("· autosave is paused until you choose")}</span>
        </div>
      )}

      {sessionOpen && (
        <section className="panel">
          <SessionPanel onSave={saveSession} onOpen={openSession} onClose={() => setSessionOpen(false)} />
        </section>
      )}

      {browseOpen && (
        <section className="panel">
          <FolderBrowser
            onLoaded={(msg) => { setStatus(msg); refresh(); }}
            onClose={() => setBrowseOpen(false)}
          />
        </section>
      )}

      {manageOpen && samples.length > 0 && (
        <section className="panel">
          <SampleManager
            samples={samples}
            onChanged={refresh}
            onLabelsChanged={() => { setLabelsRev((r) => r + 1); scheduleAutosave(); }}
          />
        </section>
      )}

      <div className="workspace" style={{ gridTemplateColumns: sideHidden ? "minmax(0, 1fr)" : `${sideW}px 8px minmax(0, 1fr)` }}>
        {!sideHidden && (
          <>
            <aside className="panel sidebar">
              <div className="side-head">
                <b>{T("Samples")}</b>
                <button className="icon-btn" title={T("Hide the sample list")} onClick={() => setSideHidden(true)}>«</button>
              </div>
              <SampleTree samples={samples} activeId={active?.id ?? null} onPick={pick} />
            </aside>
            <Splitter onDrag={dragSide} onReset={resetSide} title={T("Drag to resize · double-click to reset")} />
          </>
        )}
        <section className="panel main">
          {sideHidden && (
            <button className="seg show-side" onClick={() => setSideHidden(false)} title={T("Show the sample list")}>» {T("Samples")}</button>
          )}
          <PlotPanel
            samples={samples}
            activeSample={active}
            rev={labelsRev}
            restore={restore}
            onState={(s) => { panelRef.current = s; scheduleAutosave(); }}
            onPickSample={pick}
          />
        </section>
      </div>
    </div>
  );
}
