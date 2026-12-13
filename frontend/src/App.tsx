import { useEffect, useMemo, useState } from "react";
import { api, type SampleMeta } from "./api";
import { SampleTree } from "./SampleTree";
import { PlotPanel } from "./PlotPanel";

// M1 shell: load data by local path, then show samples grouped by origin/group
// in a collapsible tree (fixing the "sample list is hard to read" complaint).
export function App() {
  const [path, setPath] = useState("");
  const [samples, setSamples] = useState<SampleMeta[]>([]);
  const [status, setStatus] = useState<string>("");
  const [loading, setLoading] = useState(false);
  const [backendOk, setBackendOk] = useState<boolean | null>(null);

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

  const totalEvents = useMemo(
    () => samples.reduce((a, s) => a + s.n_events, 0),
    [samples]
  );

  return (
    <div className="app">
      <header>
        <h1>FlowScope</h1>
        <span className="tagline">The strongest FlowJo — local, React + Python</span>
      </header>

      {backendOk === false && (
        <div className="banner error">
          Backend not reachable. Is the Python API running on port 8000?
        </div>
      )}

      <section className="panel">
        <h2>Load data</h2>
        <div className="row">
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
        </div>
        {status && <p className="status">{status}</p>}
      </section>

      <section className="panel">
        <h2>
          Samples <span className="muted">({samples.length} samples, {totalEvents.toLocaleString()} events)</span>
        </h2>
        <SampleTree samples={samples} onChanged={refresh} />
      </section>

      <section className="panel">
        <h2>Plot</h2>
        <PlotPanel samples={samples} />
      </section>
    </div>
  );
}
