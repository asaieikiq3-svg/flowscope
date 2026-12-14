import { useEffect, useMemo, useState } from "react";
import { api, type SampleMeta } from "./api";
import { SampleTree } from "./SampleTree";
import { SampleManager } from "./SampleManager";
import { FolderBrowser } from "./FolderBrowser";
import { PlotPanel } from "./PlotPanel";

// Layout: compact load bar on top, an optional "Manage samples" section
// (groups / subgroups / markers), then a sample browser sidebar next to the
// plot grid. Clicking a sample in the sidebar shows it in every plot.
export function App() {
  const [path, setPath] = useState("");
  const [samples, setSamples] = useState<SampleMeta[]>([]);
  const [status, setStatus] = useState<string>("");
  const [loading, setLoading] = useState(false);
  const [backendOk, setBackendOk] = useState<boolean | null>(null);
  const [manageOpen, setManageOpen] = useState(false);
  const [browseOpen, setBrowseOpen] = useState(false);
  // n increments on every pick so re-clicking the same sample re-syncs plots.
  const [active, setActive] = useState<{ id: string; n: number } | null>(null);
  const [labelsRev, setLabelsRev] = useState(0);

  // Check the backend is reachable at startup.
  useEffect(() => {
    api
      .health()
      .then((h) => {
        setBackendOk(true);
        if (h.samples > 0) refresh();
      })
      .catch(() => setBackendOk(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function refresh() {
    setSamples(await api.samples());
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

  function pick(id: string) {
    setActive((prev) => ({ id, n: (prev?.n ?? 0) + 1 }));
  }

  const totalEvents = useMemo(
    () => samples.reduce((a, s) => a + s.n_events, 0),
    [samples]
  );

  return (
    <div className="app">
      <header>
        <h1>FlowScope</h1>
        <div className="load-bar">
          <input
            type="text"
            placeholder="C:\\Lab\\data  or  C:\\Lab\\experiment.atx"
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
            title="Pick several folders and load them at once"
          >
            📂 Browse…
          </button>
          <button
            className={manageOpen ? "seg active" : "seg"}
            onClick={() => setManageOpen(!manageOpen)}
            disabled={samples.length === 0}
            title="Groups, subgroups and marker names"
          >
            ⚙ Manage samples
          </button>
        </div>
        <span className="muted">
          {samples.length} samples · {totalEvents.toLocaleString()} events
          {status && ` · ${status}`}
        </span>
      </header>

      {backendOk === false && (
        <div className="banner error">
          Backend not reachable. Is the Python API running on port 8000?
        </div>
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
            onLabelsChanged={() => setLabelsRev((r) => r + 1)}
          />
        </section>
      )}

      <div className="workspace">
        <aside className="panel sidebar">
          <SampleTree samples={samples} activeId={active?.id ?? null} onPick={pick} />
        </aside>
        <section className="panel main">
          <PlotPanel samples={samples} activeSample={active} rev={labelsRev} />
        </section>
      </div>
    </div>
  );
}
