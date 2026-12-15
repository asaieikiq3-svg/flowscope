import { useEffect, useState } from "react";
import {
  api,
  type GroupStatsRequest,
  type GroupStatsResult,
  type SampleMeta,
  type StatsMetric,
} from "./api";
import { ChannelPicker } from "./ChannelPicker";
import { type Gate, nOverrides, resolveChain } from "./gates";
import { colorAt, colorsFor, PaletteEditor, usePalette } from "./palette";
import { GroupSelectorControls, useGroupSelection } from "./groupSelect";

export type NormalizeMode = "none" | "ratio" | "percent" | "diff" | "log2";
const NORMALIZE: { id: NormalizeMode; label: string }[] = [
  { id: "none", label: "off" },
  { id: "ratio", label: "÷ Control (ratio)" },
  { id: "percent", label: "% of Control" },
  { id: "log2", label: "log2 fold change" },
  { id: "diff", label: "− Control (difference)" },
];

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
  const sel = useGroupSelection(samples);
  const [colors, setColors] = usePalette("stats");
  // Control normalisation: each sample's value relative to the Control
  // measured in the same folder (= same day) and, optionally, same group.
  const [norm, setNorm] = useState<NormalizeMode>("none");
  const [ctrlField, setCtrlField] = useState<"subgroup" | "group">("subgroup");
  const [ctrlValue, setCtrlValue] = useState("Control");
  const [matchBy, setMatchBy] = useState<string[]>(["origin", "group"]);
  const [excludeCtrl, setExcludeCtrl] = useState(true);
  const [sig, setSig] = useState<"off" | "stars" | "p">("stars");
  const [sigPairs, setSigPairs] = useState<"all" | "vs_first">("all");
  const [sigOnly, setSigOnly] = useState(false);
  const [parametric, setParametric] = useState(true);
  const [equalVar, setEqualVar] = useState(false);
  const [res, setRes] = useState<GroupStatsResult | null>(null);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [showRows, setShowRows] = useState(false);
  const [figFmt, setFigFmt] = useState("pdf");

  const groups = sel.categories;
  const ctrlOptions = [...new Set(samples.map((s) => (ctrlField === "group" ? s.group : s.subgroup) ?? "").filter(Boolean))];
  const needsChannel = metric === "median" || metric === "geo_mean";
  const gate = gates.find((g) => g.id === gateId);
  const chain = gateId ? resolveChain(gates, gateId) : [];

  const req: GroupStatsRequest = {
    gate_chain: chain,
    channel: needsChannel ? channel ?? undefined : undefined,
    metric,
    group_by: sel.groupBy,
    groups,
    filter_groups: sel.groupsOff.size ? sel.allGroupNames.filter((g) => !sel.groupsOff.has(g)) : undefined,
    filter_subgroups: sel.subsOff.size ? sel.allSubNames.filter((g) => !sel.subsOff.has(g)) : undefined,
    filter_origins: sel.originsOff.size ? sel.allOrigins.filter((g) => !sel.originsOff.has(g)) : undefined,
    normalize: norm,
    control_field: ctrlField,
    control_value: ctrlValue,
    match_by: matchBy.filter((m) => m !== ctrlField),
    exclude_controls: excludeCtrl,
    colors: colorsFor(colors, groups.length),
    parametric,
    equal_var: equalVar,
    sig,
    sig_pairs: sigPairs,
    sig_only: sigOnly,
  };

  const reqKey = JSON.stringify(req) + samples.map((s) => `${s.id}:${s.group}:${s.subgroup}`).join("|");

  // Recompute (debounced) whenever anything changes, including gate edits.
  // While a newer request is running the old result is dimmed, so stale
  // numbers are never mistaken for the current ones.
  const [nonce, setNonce] = useState(0);
  useEffect(() => {
    if (needsChannel && !channel) { setRes(null); setBusy(false); return; }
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
  }, [reqKey, nonce]);

  // The selected gate was deleted -> back to All events (visibly).
  useEffect(() => {
    if (gateId && !gates.some((g) => g.id === gateId)) setGateId("");
  }, [gates, gateId]);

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
    const head = ["sample", "folder", "group", "n_total", "n_parent", "n_gate", "percent_parent", "percent_total", "median", "geo_mean", "raw_value", "control_value", "value"];
    const esc = (v: unknown) => {
      const s = v == null ? "" : String(v);
      return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const lines = [head.join(",")].concat(
      res.rows.map((r) =>
        [r.name, r.origin, r.group, r.n_total, r.n_parent, r.n_gate, r.percent_parent, r.percent_total, r.median, r.geo_mean, r.raw_value, r.control_value, r.value]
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
          <ChannelPicker sampleId="*" label="MFI channel" value={channel} onChange={setChannel} />
        )}
      </div>

      <GroupSelectorControls
        sel={sel}
        colorOf={(i) => colorAt(colors, i)}
        orderHint="Click to include / exclude, drag to reorder (the first one is the reference for 'vs first')"
      />

      <div className="stats-controls normalize-row">
        <span className="muted" title="Divide (or subtract) each sample's value by its own Control, e.g. drug A / Control of the same day">
          Normalize to Control
        </span>
        <select value={norm} onChange={(e) => setNorm(e.target.value as NormalizeMode)}>
          {NORMALIZE.map((n) => <option key={n.id} value={n.id}>{n.label}</option>)}
        </select>
        {norm !== "none" && (
          <>
            <span className="muted">Control =</span>
            <select value={ctrlField} onChange={(e) => {
              const f = e.target.value as "subgroup" | "group";
              setCtrlField(f);
              setMatchBy(f === "subgroup" ? ["origin", "group"] : ["origin", "subgroup"]);
            }}>
              <option value="subgroup">subgroup</option>
              <option value="group">group</option>
            </select>
            <select value={ctrlValue} onChange={(e) => setCtrlValue(e.target.value)}>
              {!ctrlOptions.includes(ctrlValue) && <option value={ctrlValue}>{ctrlValue} (not found)</option>}
              {ctrlOptions.map((o) => <option key={o} value={o}>{o}</option>)}
            </select>
            <span className="muted">paired by same</span>
            {(["origin", "group", "subgroup"] as const).filter((m) => m !== ctrlField).map((m) => (
              <label key={m} className="export-check">
                <input
                  type="checkbox"
                  checked={matchBy.includes(m)}
                  onChange={(e) => setMatchBy((prev) => (e.target.checked ? [...prev, m] : prev.filter((x) => x !== m)))}
                />
                {m === "origin" ? "folder (day)" : m}
              </label>
            ))}
            <label className="export-check" title="Controls become 1 (or 100 %, 0) after normalisation">
              <input type="checkbox" checked={excludeCtrl} onChange={(e) => setExcludeCtrl(e.target.checked)} />
              hide Controls
            </label>
          </>
        )}
      </div>

      <div className="stats-controls">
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
        <span className="muted">Significance bars</span>
        <select value={sig} onChange={(e) => setSig(e.target.value as "off" | "stars" | "p")}>
          <option value="off">off</option>
          <option value="stars">stars (*)</option>
          <option value="p">p values</option>
        </select>
        {sig !== "off" && (
          <>
            <select value={sigPairs} onChange={(e) => setSigPairs(e.target.value as "all" | "vs_first")}>
              <option value="all">all pairs</option>
              <option value="vs_first">vs first ({groups[0] ?? "—"})</option>
            </select>
            <label className="export-check">
              <input type="checkbox" checked={sigOnly} onChange={(e) => setSigOnly(e.target.checked)} />
              only p &lt; 0.05
            </label>
          </>
        )}
      </div>

      <PaletteEditor colors={colors} onChange={setColors} labels={groups} />

      {res && needsChannel && (res.channel_labels?.length ?? 0) > 1 && (
        <div className="banner error">
          ⚠ {channel} carries different markers in different samples ({(res.channel_labels ?? []).join(" / ")}) —
          probably different antibody panels. Use "within folders" (or groups) to compare only samples with the same panel.
        </div>
      )}
      {res && (res.rows ?? []).some((r) => r.error) && (
        <div className="banner info">
          {res.rows.filter((r) => r.error).length} sample(s) skipped (missing channels, e.g. another panel) — see per-sample values.
        </div>
      )}
      {chain.some((g) => g.overrides) && (
        <div className="muted">Per-sample ranges in use: {gates.filter((g) => nOverrides(g) > 0).map((g) => `${g.name} (${nOverrides(g)})`).join(", ")}</div>
      )}

      {res && norm !== "none" && res.n_no_control > 0 && (
        <div className="banner info">
          {res.n_no_control} sample(s) have no {ctrlField} "{ctrlValue}" in the same {matchBy.filter((m) => m !== ctrlField).map((m) => (m === "origin" ? "folder" : m)).join(" + ") || "data set"} and were left out — see per-sample values.
        </div>
      )}

      {err && <div className="banner error">Error: {err}</div>}
      {needsChannel && !channel && <p className="muted">Pick the MFI channel.</p>}
      <div className="mgr-row">
        <button className="seg" title="Recompute now" onClick={() => setNonce((n) => n + 1)} disabled={busy}>↻ Recompute</button>
        {busy && <span className="muted">Computing… (showing the previous result)</span>}
      </div>

      {res && (
        <div className={busy ? "stats-result stale" : "stats-result"}>
          <div className="stats-left">
            <DotPlot res={res} sig={sig} colors={colors} />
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
                  <tr><th>Sample</th><th>Group</th><th>Total</th><th>Parent</th><th>Gate</th><th>% parent</th><th>% total</th><th>Median</th><th>Geo-mean</th><th>Channel</th>{norm !== "none" && <><th>Value</th><th>Control</th><th>Normalized</th></>}</tr>
                </thead>
                <tbody>
                  {res.rows.map((r) => (
                    <tr key={r.sample_id}>
                      <td className="sample-name">{r.name}</td><td>{r.group}</td>
                      {r.error ? (
                        <td colSpan={norm !== "none" ? 11 : 8} className="muted">{r.error}</td>
                      ) : (
                        <>
                          <td>{r.n_total?.toLocaleString()}</td><td>{r.n_parent?.toLocaleString()}</td>
                          <td>{r.n_gate?.toLocaleString()}</td><td>{fmt(r.percent_parent)}</td>
                          <td>{fmt(r.percent_total)}</td><td>{fmt(r.median, 1)}</td><td>{fmt(r.geo_mean, 1)}</td>
                          <td className="muted">{r.channel_label ?? ""}</td>
                          {norm !== "none" && (
                            <>
                              <td>{fmt(r.raw_value)}</td>
                              <td className="muted" title={r.control_names?.join(", ") ?? ""}>{fmt(r.control_value)}</td>
                              <td><b>{fmt(r.value, 3)}</b></td>
                            </>
                          )}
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
function DotPlot({ res, sig, colors }: { res: GroupStatsResult; sig: "off" | "stars" | "p"; colors: string[] }) {
  const W = 340, H = 260, L = 60, R = 10, T = 12, B = 44;
  const groups = res.summary.map((s) => s.group);
  const pts = res.rows.filter((r) => r.value != null && isFinite(r.value) && groups.includes(r.group));
  if (groups.length === 0 || pts.length === 0) return <p className="muted">No values.</p>;
  const vals = pts.map((r) => r.value as number);
  const brackets = sig === "off" ? [] : res.brackets ?? [];
  let lo = Math.min(0, ...vals);
  const dataHi = Math.max(...vals);
  let hi = dataHi;
  if (hi === lo) hi = lo + 1;
  const bStep = (hi - lo) * 0.1;
  hi += (hi - lo) * 0.08 + bStep * brackets.length;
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
        const c = colorAt(colors, i);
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
      {brackets.map((b, level) => {
        const i1 = groups.indexOf(b.a);
        const i2 = groups.indexOf(b.b);
        if (i1 < 0 || i2 < 0) return null;
        const x1 = xOf(Math.min(i1, i2));
        const x2 = xOf(Math.max(i1, i2));
        const y = yOf(dataHi + bStep * (level + 0.6));
        const tick = Math.max(3, (yOf(0) - yOf(bStep)) * 0.25);
        const label = sig === "p" ? (b.p == null ? "p = n/a" : b.p < 1e-4 ? "p < 0.0001" : `p = ${b.p.toPrecision(2)}`) : stars(b.p);
        const isSig = b.p != null && b.p < 0.05;
        return (
          <g key={`${b.a}|${b.b}`}>
            <path d={`M ${x1} ${y + tick} V ${y} H ${x2} V ${y + tick}`} fill="none" stroke="#c7ccd6" strokeWidth={1} />
            <text x={(x1 + x2) / 2} y={y - 2} textAnchor="middle" className={isSig ? "dp-sig" : "dp-ns"}>{label}</text>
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
