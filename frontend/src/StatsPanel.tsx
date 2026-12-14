import { useEffect, useState } from "react";
import {
  api,
  type GroupBy,
  type GroupStatsRequest,
  type GroupStatsResult,
  type SampleMeta,
  type StatsMetric,
} from "./api";
import { ChannelPicker } from "./ChannelPicker";
import { type Gate, resolveChain } from "./gates";

// Group statistics: pick a gate (population) and a metric (% / count / MFI),
// compare it between groups. Every sample is gated with the same (shared) gate
// chain on the backend, so the values match what the plots show.

const METRICS: { id: StatsMetric; label: string }[] = [
  { id: "percent_parent", label: "% of parent" },
  { id: "percent_total", label: "% of total" },
  { id: "count", label: "Count" },
  { id: "median", label: "Median MFI" },
  { id: "geo_mean", label: "Geo-mean MFI" },
];

const PALETTE = ["#E69F00", "#56B4E9", "#009E73", "#F0E442", "#0072B2", "#D55E00", "#CC79A7", "#999999"];

function groupKey(s: SampleMeta, by: GroupBy): string {
  const g = s.group ?? "ungrouped";
  if (by === "subgroup") return s.subgroup ?? "—";
  if (by === "group+subgroup") return s.subgroup ? `${g} / ${s.subgroup}` : g;
  return g;
}

export function stars(p: number | null | undefined): string {
  if (p == null || !isFinite(p)) return "n.s.";
  if (p < 1e-4) return "****";
  if (p < 1e-3) return "***";
  if (p < 1e-2) return "**";
  if (p < 0.05) return "*";
  return "n.s.";
}

const fmt = (v: number | null | undefined, d = 2) =>
  v == null || !isFinite(v) ? "—" : Math.abs(v) >= 1e4 ? v.toExponential(2) : v.toFixed(d);
const fmtP = (p: number | null | undefined) =>
  p == null || !isFinite(p) ? "—" : p < 1e-4 ? p.toExponential(1) : p.toFixed(4);

// "Gate 1 › Gate 2" so nested gates are recognisable.
function gatePath(gates: Gate[], g: Gate): string {
  const byId = new Map(gates.map((x) => [x.id, x]));
  const names: string[] = [];
  const seen = new Set<string>();
  let cur: Gate | undefined = g;
  while (cur && !seen.has(cur.id)) {
    seen.add(cur.id);
    names.unshift(cur.name);
    cur = cur.parentId ? byId.get(cur.parentId) : undefined;
  }
  return names.join(" › ");
}

export function StatsPanel({ samples, gates }: { samples: SampleMeta[]; gates: Gate[] }) {
  const [gateId, setGateId] = useState<string>("");
  const [metric, setMetric] = useState<StatsMetric>("percent_parent");
  const [channel, setChannel] = useState<string | null>(null);
  const [groupBy, setGroupBy] = useState<GroupBy>("group");
  const [excluded, setExcluded] = useState<Set<string>>(new Set());
  const [parametric, setParametric] = useState(true);
  const [equalVar, setEqualVar] = useState(false);
  const [res, setRes] = useState<GroupStatsResult | null>(null);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [showRows, setShowRows] = useState(false);
  const [figFmt, setFigFmt] = useState("pdf");

  const allGroups = [...new Set(samples.map((s) => groupKey(s, groupBy)))];
  const groups = allGroups.filter((g) => !excluded.has(g));
  const needsChannel = metric === "median" || metric === "geo_mean";
  const gate = gates.find((g) => g.id === gateId);
  const chain = gateId ? resolveChain(gates, gateId) : [];

  const req: GroupStatsRequest = {
    gate_chain: chain,
    channel: needsChannel ? channel ?? undefined : undefined,
    metric,
    group_by: groupBy,
    groups,
    parametric,
    equal_var: equalVar,
  };
  const reqKey = JSON.stringify(req) + samples.map((s) => `${s.id}:${s.group}:${s.subgroup}`).join("|");

  // Recompute (debounced) whenever anything changes, including gate edits.
  useEffect(() => {
    if (needsChannel && !channel) { setRes(null); return; }
    let alive = true;
    const t = setTimeout(() => {
      setBusy(true);
      setErr("");
      api
        .groupStats(req)
        .then((r) => alive && setRes(r))
        .catch((e) => alive && setErr((e as Error).message))
        .finally(() => alive && setBusy(false));
    }, 300);
    return () => { alive = false; clearTimeout(t); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reqKey]);

  async function downloadFigure() {
    try {
      const blob = await api.statsFigure({ ...req, fmt: figFmt, title: gate?.name ?? "" });
      saveBlob(blob, `flowscope_stats.${figFmt}`);
    } catch (e) {
      setErr((e as Error).message);
    }
  }

  function downloadCsv() {
    if (!res) return;
    const head = ["sample", "group", "n_total", "n_parent", "n_gate", "percent_parent", "percent_total", "median", "geo_mean", "value"];
    const esc = (v: unknown) => {
      const s = v == null ? "" : String(v);
      return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const lines = [head.join(",")].concat(
      res.rows.map((r) =>
        [r.name, r.group, r.n_total, r.n_parent, r.n_gate, r.percent_parent, r.percent_total, r.median, r.geo_mean, r.value]
          .map(esc).join(",")
      )
    );
    saveBlob(new Blob([lines.join("\n")], { type: "text/csv" }), "flowscope_stats.csv");
  }

  const cmp = res?.comparison;
  return (
    <div className="stats-panel">
      <div className="stats-controls">
        <select value={gateId} onChange={(e) => setGateId(e.target.value)} title="Population (gate)">
          <option value="">All events</option>
          {gates.map((g) => <option key={g.id} value={g.id}>{gatePath(gates, g)}</option>)}
        </select>
        <div className="param-buttons">
          {METRICS.map((m) => (
            <button key={m.id} className={metric === m.id ? "seg active" : "seg"} onClick={() => setMetric(m.id)}>
              {m.label}
            </button>
          ))}
        </div>
        {needsChannel && samples[0] && (
          <ChannelPicker sampleId={samples[0].id} label="MFI channel" value={channel} onChange={setChannel} />
        )}
      </div>

      <div className="stats-controls">
        <select value={groupBy} onChange={(e) => { setGroupBy(e.target.value as GroupBy); setExcluded(new Set()); }} title="Compare by">
          <option value="group">by group</option>
          <option value="subgroup">by subgroup</option>
          <option value="group+subgroup">by group / subgroup</option>
        </select>
        <div className="group-chips" title="Click to include / exclude a group">
          {allGroups.map((g) => (
            <button
              key={g}
              className={excluded.has(g) ? "chip off" : "chip"}
              onClick={() => setExcluded((prev) => {
                const n = new Set(prev);
                if (n.has(g)) n.delete(g); else n.add(g);
                return n;
              })}
            >
              {g}
            </button>
          ))}
        </div>
        <div className="param-buttons">
          <button className={parametric ? "seg active" : "seg"} onClick={() => setParametric(true)}>Parametric</button>
          <button className={!parametric ? "seg active" : "seg"} onClick={() => setParametric(false)}>Non-parametric</button>
        </div>
        {parametric && (
          <label className="export-check" title="Student's t instead of Welch's (2 groups)">
            <input type="checkbox" checked={equalVar} onChange={(e) => setEqualVar(e.target.checked)} />
            equal variance
          </label>
        )}
      </div>

      {err && <div className="banner error">Error: {err}</div>}
      {needsChannel && !channel && <p className="muted">Pick the MFI channel.</p>}
      {busy && <p className="muted">Computing…</p>}

      {res && (
        <div className="stats-result">
          <div className="stats-left">
            <DotPlot res={res} />
          </div>
          <div className="stats-right">
            <div className="stats-test">
              {cmp ? (
                <>
                  <b>{cmp.test}</b> · p = <b>{fmtP(cmp.p_value)}</b>{" "}
                  <span className={cmp.p_value != null && cmp.p_value < 0.05 ? "sig" : "muted"}>{stars(cmp.p_value)}</span>
                </>
              ) : (
                <span className="muted">Need at least two groups with values to compare.</span>
              )}
            </div>
            <table className="mgr-table">
              <thead><tr><th>Group</th><th>n</th><th>Mean</th><th>SD</th><th>SEM</th>{cmp && <th>Shapiro p</th>}</tr></thead>
              <tbody>
                {res.summary.map((s) => (
                  <tr key={s.group}>
                    <td>{s.group}</td><td>{s.n}</td><td>{fmt(s.mean)}</td><td>{fmt(s.sd)}</td><td>{fmt(s.sem)}</td>
                    {cmp && <td className="muted">{fmtP(cmp.normality[s.group])}</td>}
                  </tr>
                ))}
              </tbody>
            </table>
            {cmp?.posthoc && (
              <>
                <div className="muted stats-sub">Post-hoc: {cmp.posthoc.method}</div>
                <table className="mgr-table">
                  <thead><tr><th>A</th><th>B</th><th>p-adj</th><th></th></tr></thead>
                  <tbody>
                    {cmp.posthoc.pairs.map((p) => (
                      <tr key={`${p.a}|${p.b}`}>
                        <td>{p.a}</td><td>{p.b}</td><td>{fmtP(p.p)}</td>
                        <td className={p.p != null && p.p < 0.05 ? "sig" : "muted"}>{stars(p.p)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </>
            )}
            <div className="mgr-row stats-actions">
              <select value={figFmt} onChange={(e) => setFigFmt(e.target.value)}>
                {["pdf", "svg", "png", "tiff"].map((f) => <option key={f} value={f}>{f.toUpperCase()}</option>)}
              </select>
              <button className="seg" onClick={downloadFigure}>⬇ Figure (Nature)</button>
              <button className="seg" onClick={downloadCsv}>⬇ CSV</button>
              <button className="link-btn" onClick={() => setShowRows(!showRows)}>
                {showRows ? "▾" : "▸"} per-sample values ({res.rows.length})
              </button>
            </div>
          </div>
          {showRows && (
            <div className="mgr-table-wrap stats-rows">
              <table className="mgr-table">
                <thead>
                  <tr><th>Sample</th><th>Group</th><th>Total</th><th>Parent</th><th>Gate</th><th>% parent</th><th>% total</th><th>Median</th><th>Geo-mean</th></tr>
                </thead>
                <tbody>
                  {res.rows.map((r) => (
                    <tr key={r.sample_id}>
                      <td className="sample-name">{r.name}</td><td>{r.group}</td>
                      {r.error ? (
                        <td colSpan={7} className="muted">{r.error}</td>
                      ) : (
                        <>
                          <td>{r.n_total?.toLocaleString()}</td><td>{r.n_parent?.toLocaleString()}</td>
                          <td>{r.n_gate?.toLocaleString()}</td><td>{fmt(r.percent_parent)}</td>
                          <td>{fmt(r.percent_total)}</td><td>{fmt(r.median, 1)}</td><td>{fmt(r.geo_mean, 1)}</td>
                        </>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function saveBlob(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  URL.revokeObjectURL(url);
}

// Quick on-screen dot plot: points per sample + mean ± SEM per group.
function DotPlot({ res }: { res: GroupStatsResult }) {
  const W = 340, H = 240, L = 60, R = 10, T = 12, B = 44;
  const groups = res.summary.map((s) => s.group);
  const pts = res.rows.filter((r) => r.value != null && isFinite(r.value) && groups.includes(r.group));
  if (groups.length === 0 || pts.length === 0) return <p className="muted">No values.</p>;
  const vals = pts.map((r) => r.value as number);
  let lo = Math.min(0, ...vals);
  let hi = Math.max(...vals);
  if (hi === lo) hi = lo + 1;
  hi += (hi - lo) * 0.08;
  lo = lo < 0 ? lo - (hi - lo) * 0.05 : lo;
  const pw = W - L - R, ph = H - T - B;
  const xOf = (i: number) => L + ((i + 0.5) / groups.length) * pw;
  const yOf = (v: number) => T + (1 - (v - lo) / (hi - lo)) * ph;
  const ticks = niceTicks(lo, hi);
  // Deterministic jitter so points do not dance on every refresh.
  const jitter = (s: string) => {
    let h = 0;
    for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
    return ((Math.abs(h) % 1000) / 1000 - 0.5) * Math.min(28, pw / groups.length / 3);
  };
  return (
    <svg width={W} height={H} className="dot-plot">
      <rect x={L} y={T} width={pw} height={ph} fill="#0b0d12" stroke="#444a57" />
      {ticks.map((t) => (
        <g key={t}>
          <line x1={L - 4} x2={L} y1={yOf(t)} y2={yOf(t)} stroke="#6b7280" />
          <text x={L - 6} y={yOf(t)} textAnchor="end" dominantBaseline="middle" className="dp-tick">{fmtTick(t)}</text>
        </g>
      ))}
      {groups.map((g, i) => {
        const s = res.summary[i];
        const c = PALETTE[i % PALETTE.length];
        return (
          <g key={g}>
            {pts.filter((r) => r.group === g).map((r) => (
              <circle key={r.sample_id} cx={xOf(i) + jitter(r.sample_id)} cy={yOf(r.value as number)} r={3.2} fill={c} opacity={0.85}>
                <title>{`${r.name}: ${fmt(r.value)}`}</title>
              </circle>
            ))}
            {s.mean != null && (
              <>
                <line x1={xOf(i) - 14} x2={xOf(i) + 14} y1={yOf(s.mean)} y2={yOf(s.mean)} stroke="white" strokeWidth={1.5} />
                {s.sem != null && (
                  <line x1={xOf(i)} x2={xOf(i)} y1={yOf(s.mean - s.sem)} y2={yOf(s.mean + s.sem)} stroke="white" strokeWidth={1} />
                )}
              </>
            )}
            <text x={xOf(i)} y={T + ph + 14} textAnchor="middle" className="dp-label">{g}</text>
          </g>
        );
      })}
      <text x={12} y={T + ph / 2} transform={`rotate(-90 12 ${T + ph / 2})`} textAnchor="middle" className="dp-label">
        {res.metric_label}
      </text>
    </svg>
  );
}

function niceTicks(lo: number, hi: number): number[] {
  const span = hi - lo;
  const raw = span / 5;
  const mag = Math.pow(10, Math.floor(Math.log10(raw)));
  const step = [1, 2, 5, 10].map((m) => m * mag).find((s) => s >= raw) ?? 10 * mag;
  const out: number[] = [];
  for (let v = Math.ceil(lo / step) * step; v <= hi + 1e-9; v += step) out.push(+v.toPrecision(10));
  return out;
}

const fmtTick = (v: number) => (Math.abs(v) >= 1e4 ? v.toExponential(0) : String(+v.toPrecision(3)));
