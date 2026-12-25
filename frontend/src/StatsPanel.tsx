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
import {
  CHART_KINDS, type ChartKind, DEFAULT_STYLE, ERR_KINDS, type ErrKind, type MarkerStyle, SHAPES, type Shape, StatsChart,
} from "./statsChart";
import { ColorButton } from "./palette";
import { FigurePreview, LabelEditor, type PreviewData } from "./FigurePreview";
import { T } from "./i18n";

// Collapsible numbered section, so the many options stay readable.
function Section({ n, title, summary, children, defaultOpen = true }: {
  n: number; title: string; summary?: string; children: React.ReactNode; defaultOpen?: boolean;
}) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <div className={open ? "st-section open" : "st-section"}>
      <button className="st-head" onClick={() => setOpen(!open)}>
        <span className="st-n">{n}</span>
        <span className="st-title">{title}</span>
        {!open && summary && <span className="st-sum">{summary}</span>}
        <span className="st-twisty">{open ? "▾" : "▸"}</span>
      </button>
      {open && <div className="st-body">{children}</div>}
    </div>
  );
}

// Control level after normalisation (for the dashed reference line).
const REF_LEVEL: Record<string, number> = { ratio: 1, percent: 100, diff: 0, log2: 0 };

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

export function StatsPanel({
  samples,
  gates,
  onPickSample,
  activeId,
}: {
  samples: SampleMeta[];
  gates: Gate[];
  onPickSample?: (sampleId: string) => void;   // click a point -> open the sample in the plots
  activeId?: string | null;
}) {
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
  const [matchBy, setMatchBy] = useState<string[]>(["rep", "group"]);
  // Technical replicates (same group, same Rep) -> one averaged value.
  const [avgReps, setAvgReps] = useState(true);
  const [excludeCtrl, setExcludeCtrl] = useState(true);
  // Graph options (defaults = the original dot plot).
  const [chartKind, setChartKind] = useState<ChartKind>("dot");
  const [errKind, setErrKind] = useState<ErrKind>("sem");
  const [showPts, setShowPts] = useState(true);
  const [horizontal, setHorizontal] = useState(false);
  const [range, setRange] = useState<[number, number] | null>(null);
  const [refLine, setRefLine] = useState(true);
  const [rangeOpen, setRangeOpen] = useState(false);
  const [mstyle, setMstyle] = useState<MarkerStyle>(() => {
    try { return { ...DEFAULT_STYLE, ...JSON.parse(localStorage.getItem("fs-stats-marker") ?? "{}") }; } catch { return DEFAULT_STYLE; }
  });
  useEffect(() => { localStorage.setItem("fs-stats-marker", JSON.stringify(mstyle)); }, [mstyle]);
  const setStyle = (patch: Partial<MarkerStyle>) => setMstyle((s) => ({ ...s, ...patch }));
  // Test design
  const [testMode, setTestMode] = useState<"independent" | "mixed">("independent");
  const [blockBy, setBlockBy] = useState<"rep" | "group" | "subgroup">("rep");
  const [mixedLog, setMixedLog] = useState(true);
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
    average_replicates: avgReps,
    chart: chartKind,
    error_bar: errKind,
    show_points: showPts,
    horizontal,
    value_range: range ?? undefined,
    ref_line: norm !== "none" && refLine ? REF_LEVEL[norm] : undefined,
    test_mode: testMode,
    block_by: blockBy,
    mixed_log: mixedLog,
    point_size: mstyle.pointSize,
    point_shape: mstyle.pointShape,
    point_fill: mstyle.pointFill,
    point_color: mstyle.pointColor,
    point_alpha: mstyle.pointAlpha,
    mean_marker: mstyle.meanMarker,
    mean_size: mstyle.meanSize,
    mean_shape: mstyle.meanShape,
    mean_color: mstyle.meanColor,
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
  // Figure preview = the exported figure (SVG from the backend).
  const [preview, setPreview] = useState<(PreviewData & { auto_value_label?: string }) | null>(null);
  const [previewErr, setPreviewErr] = useState("");
  const [valueLabel, setValueLabel] = useState<string | null>(null);
  const [catLabel, setCatLabel] = useState("");
  const [labelEdit, setLabelEdit] = useState<"value" | "category" | null>(null);
  const [styleOpen, setStyleOpen] = useState(false);
  const figReq = { ...req, title: gate?.name ?? "", value_label: valueLabel ?? undefined, category_label: catLabel };
  useEffect(() => {
    if (needsChannel && !channel) { setRes(null); setPreview(null); setBusy(false); return; }
    let alive = true;
    const t = setTimeout(async () => {
      setBusy(true);
      setErr("");
      try {
        const r = await api.groupStats(req);
        if (!alive) return;
        setRes(r);
        try {
          const pv = await api.statsPreview(figReq);
          if (alive) { setPreview(pv); setPreviewErr(""); }
        } catch (e) {
          if (alive) { setPreview(null); setPreviewErr((e as Error).message); }
        }
      } catch (e) {
        if (alive && !/superseded/.test((e as Error).message)) setErr((e as Error).message);
      } finally {
        if (alive) setBusy(false);
      }
    }, 300);
    return () => { alive = false; clearTimeout(t); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reqKey, nonce, valueLabel, catLabel]);

  // The selected gate was deleted -> back to All events (visibly).
  useEffect(() => {
    if (gateId && !gates.some((g) => g.id === gateId)) setGateId("");
  }, [gates, gateId]);

  async function downloadFigure() {
    try {
      const blob = await api.statsFigure({ ...figReq, fmt: figFmt });
      saveBlob(blob, `flowscope_stats.${figFmt}`);
    } catch (e) {
      setErr((e as Error).message);
    }
  }

  function downloadCsv() {
    if (!res) return;
    const head = ["sample", "folder", "rep", "compared_group", "n_total", "n_parent", "n_gate", "percent_parent", "percent_total", "median", "geo_mean", "raw_value", "control_value", "value"];
    const esc = (v: unknown) => {
      const s = v == null ? "" : String(v);
      return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const lines = [head.join(",")].concat(
      res.rows.map((r) =>
        [r.name, r.origin, r.rep ?? r.origin, r.group, r.n_total, r.n_parent, r.n_gate, r.percent_parent, r.percent_total, r.median, r.geo_mean, r.raw_value, r.control_value, r.value]
          .map(esc).join(",")
      )
    );
    saveBlob(new Blob([lines.join("\n")], { type: "text/csv" }), "flowscope_stats.csv");
  }

  // Sort the compared groups by their mean value (from the current result).
  function sortBy(dir: 1 | -1) {
    if (!res) return;
    const mean = new Map(res.summary.map((s) => [s.group, s.mean]));
    const sorted = [...sel.categories].sort((a, b) => {
      const ma = mean.get(a), mb = mean.get(b);
      if (ma == null) return 1;
      if (mb == null) return -1;
      return dir * (ma - mb);
    });
    sel.setOrderList([...sorted, ...sel.allCategories.filter((c) => !sorted.includes(c))]);
  }

  const cmp = res?.comparison;
  const metricLabel = METRICS.find((m) => m.id === metric)?.label ?? metric;
  return (
    <div className="stats-panel">
      <Section n={1} title={T("Population & value")} summary={`${gate?.name ?? "All events"} · ${metricLabel}${needsChannel && channel ? ` · ${channel}` : ""}`}>
      <div className="stats-controls">
        <select value={gateId} onChange={(e) => setGateId(e.target.value)} title={T("Population (gate)")}>
          <option value="">{T("All events")}</option>
          {gates.map((g) => <option key={g.id} value={g.id}>{gatePath(gates, g)}</option>)}
        </select>
        <div className="param-buttons">
          {METRICS.map((m) => (
            <button key={m.id} className={metric === m.id ? "seg active" : "seg"} onClick={() => setMetric(m.id)}>
              {T(m.label)}
            </button>
          ))}
        </div>
        {needsChannel && samples[0] && (
          <ChannelPicker sampleId="*" label={T("MFI channel")} value={channel} onChange={setChannel} />
        )}
      </div>
      </Section>

      <Section n={2} title={T("Groups to compare")} summary={groups.join(" · ") || "—"}>

      <GroupSelectorControls
        sel={sel}
        colorOf={(i) => colorAt(colors, i)}
        orderHint="Click to include / exclude, drag to reorder (the first one is the reference for 'vs first')"
      />
      <div className="stats-controls">
        <label className="export-check" title={T("Several samples of the same group in the same experiment (Rep) are technical replicates: they are averaged into one value per Rep, so n = number of Reps (Reps are set in Manage samples → Experiments).")}>
          <input type="checkbox" checked={avgReps} onChange={(e) => setAvgReps(e.target.checked)} />
          {T("average replicates within each Rep (n = Reps)")}
        </label>
        {res && avgReps && (res.n_averaged ?? 0) > 0 && <span className="muted">{res.n_averaged} point(s) are means of several samples</span>}
        <span className="muted">{T("Sort by mean")}</span>
        <button className="seg" disabled={!res} onClick={() => sortBy(-1)} title={T("Highest mean first")}>{T("↓ high → low")}</button>
        <button className="seg" disabled={!res} onClick={() => sortBy(1)} title={T("Lowest mean first")}>{T("↑ low → high")}</button>
      </div>
      </Section>

      <Section n={3} title={T("Normalize to Control")} summary={norm === "none" ? "off" : `${NORMALIZE.find((x) => x.id === norm)?.label} · ${ctrlValue}`}
        defaultOpen={false}>

      <div className="stats-controls">
        <span className="muted" title={T("Divide (or subtract) each sample's value by its own Control, e.g. drug A / Control of the same day")}>
          {T("Method")}
        </span>
        <select value={norm} onChange={(e) => setNorm(e.target.value as NormalizeMode)}>
          {NORMALIZE.map((n) => <option key={n.id} value={n.id}>{T(n.label)}</option>)}
        </select>
        {norm !== "none" && (
          <>
            <span className="muted">{T("Control =")}</span>
            <select value={ctrlField} onChange={(e) => {
              const f = e.target.value as "subgroup" | "group";
              setCtrlField(f);
              setMatchBy(f === "subgroup" ? ["rep", "group"] : ["rep", "subgroup"]);
            }}>
              <option value="subgroup">{T("subgroup")}</option>
              <option value="group">{T("group")}</option>
            </select>
            <select value={ctrlValue} onChange={(e) => setCtrlValue(e.target.value)}>
              {!ctrlOptions.includes(ctrlValue) && <option value={ctrlValue}>{ctrlValue} (not found)</option>}
              {ctrlOptions.map((o) => <option key={o} value={o}>{o}</option>)}
            </select>
            <span className="muted">{T("paired by same")}</span>
            {(["rep", "group", "subgroup"] as const).filter((m) => m !== ctrlField).map((m) => (
              <label key={m} className="export-check">
                <input
                  type="checkbox"
                  checked={matchBy.includes(m)}
                  onChange={(e) => setMatchBy((prev) => (e.target.checked ? [...prev, m] : prev.filter((x) => x !== m)))}
                />
                {m === "rep" ? "experiment (Rep)" : m}
              </label>
            ))}
            <label className="export-check" title={T("Controls become 1 (or 100 %, 0) after normalisation")}>
              <input type="checkbox" checked={excludeCtrl} onChange={(e) => setExcludeCtrl(e.target.checked)} />
              {T("hide Controls")}
            </label>
          </>
        )}
      </div>
      </Section>

      <Section n={4} title={T("Test")} summary={`${testMode === "mixed" ? "Mixed model" : parametric ? "Parametric" : "Non-parametric"}${cmp ? ` · p=${fmtP(cmp.p_value)}` : ""}`}>
      <div className="stats-controls">
        <span className="muted">{T("Design")}</span>
        <div className="param-buttons">
          <button className={testMode === "independent" ? "seg active" : "seg"} onClick={() => setTestMode("independent")}
            title={T("t-test / Mann-Whitney / ANOVA / Kruskal-Wallis on independent samples")}>{T("independent groups")}</button>
          <button className={testMode === "mixed" ? "seg active" : "seg"} onClick={() => setTestMode("mixed")}
            title={T("Linear mixed model: group = fixed effect, each experiment (block) = random intercept. Corrects day-to-day shifts such as Control drift between replicates.")}>
            {T("mixed model (blocks)")}
          </button>
        </div>
        {testMode === "mixed" && (
          <>
            <span className="muted">{T("block =")}</span>
            <select value={blockBy} onChange={(e) => setBlockBy(e.target.value as "rep" | "group" | "subgroup")}>
              <option value="rep">{T("experiment (Rep)")}</option>
              <option value="group">{T("group")}</option>
              <option value="subgroup">{T("subgroup")}</option>
            </select>
            <label className="export-check" title={T("Fit on log values: effects become fold changes (recommended for MFI)")}>
              <input type="checkbox" checked={mixedLog} onChange={(e) => setMixedLog(e.target.checked)} /> {T("log scale (fold change)")}
            </label>
          </>
        )}
      </div>
      {testMode === "mixed" && norm !== "none" && (
        <div className="muted">Tip: the mixed model already removes day-to-day shifts; it is usually run on raw values (Normalize = off).</div>
      )}
      {testMode === "independent" && <div className="stats-controls">
        <div className="param-buttons">
          <button className={parametric ? "seg active" : "seg"} onClick={() => setParametric(true)}>{T("Parametric")}</button>
          <button className={!parametric ? "seg active" : "seg"} onClick={() => setParametric(false)}>{T("Non-parametric")}</button>
        </div>
        {parametric && (
          <label className="export-check" title={T("Student's t instead of Welch's (2 groups)")}>
            <input type="checkbox" checked={equalVar} onChange={(e) => setEqualVar(e.target.checked)} />
            {T("equal variance")}
          </label>
        )}
      </div>}
      </Section>

      {styleOpen && (
      <div className="style-pop">
      <div className="style-pop-head">
        <b>🎨 {T("Graph style")}</b>
        <span className="muted">{T("changes show in the preview and the exported figure")}</span>
        <span className="spacer" />
        <button className="icon-btn" title={T("Close")} onClick={() => setStyleOpen(false)}>✕</button>
      </div>
      <div className="stats-controls">
        <span className="muted">{T("Type")}</span>
        <select value={chartKind} onChange={(e) => setChartKind(e.target.value as ChartKind)}>
          {CHART_KINDS.map((c) => <option key={c.id} value={c.id}>{T(c.label)}</option>)}
        </select>
        {chartKind !== "box" && chartKind !== "violin" && (
          <select value={errKind} onChange={(e) => setErrKind(e.target.value as ErrKind)} title={T("Error bar")}>
            {ERR_KINDS.map((c) => <option key={c.id} value={c.id}>{T(c.label)}</option>)}
          </select>
        )}
        {chartKind !== "dot" && (
          <label className="export-check"><input type="checkbox" checked={showPts} onChange={(e) => setShowPts(e.target.checked)} /> {T("show samples")}</label>
        )}
        <button className={horizontal ? "seg active" : "seg"} onClick={() => setHorizontal(!horizontal)} title={T("Swap the axes")}>
          ⇄ {horizontal ? "horizontal" : "vertical"}
        </button>
        <button className={range ? "seg active" : "seg"} onClick={() => setRangeOpen(!rangeOpen)} title={T("Value axis range (or click the axis)")}>
          ↕ axis {range ? `${range[0]} – ${range[1]}` : "auto"}
        </button>
        {norm !== "none" && (
          <label className="export-check" title={`Dashed line at the Control level (${REF_LEVEL[norm]})`}>
            <input type="checkbox" checked={refLine} onChange={(e) => setRefLine(e.target.checked)} /> {T("Control line")}
          </label>
        )}
      </div>
      <div className="stats-controls">
        <span className="muted">{T("Significance bars")}</span>
        <select value={sig} onChange={(e) => setSig(e.target.value as "off" | "stars" | "p")}>
          <option value="off">{T("off")}</option>
          <option value="stars">{T("stars (*)")}</option>
          <option value="p">{T("p values")}</option>
        </select>
        {sig !== "off" && (
          <>
            <select value={sigPairs} onChange={(e) => setSigPairs(e.target.value as "all" | "vs_first")}>
              <option value="all">{T("all pairs")}</option>
              <option value="vs_first">vs first ({groups[0] ?? "—"})</option>
            </select>
            <label className="export-check">
              <input type="checkbox" checked={sigOnly} onChange={(e) => setSigOnly(e.target.checked)} />
              {T("only p < 0.05")}
            </label>
          </>
        )}
      </div>

      <PaletteEditor colors={colors} onChange={setColors} labels={groups} />
      <div className="stats-controls marker-row">
        <span className="muted">{T("Points")}</span>
        <ShapeSelect value={mstyle.pointShape} onChange={(v) => setStyle({ pointShape: v })} />
        <select value={mstyle.pointFill} onChange={(e) => setStyle({ pointFill: e.target.value as "filled" | "hollow" })}>
          <option value="filled">{T("filled")}</option>
          <option value="hollow">{T("hollow")}</option>
        </select>
        <span className="muted">{T("size")}</span>
        <input type="range" min={1} max={8} step={0.5} value={mstyle.pointSize} onChange={(e) => setStyle({ pointSize: Number(e.target.value) })} />
        <span className="muted">{T("opacity")}</span>
        <input type="range" min={0.2} max={1} step={0.05} value={mstyle.pointAlpha} onChange={(e) => setStyle({ pointAlpha: Number(e.target.value) })} />
        <ColorModeSelect value={mstyle.pointColor} onChange={(v) => setStyle({ pointColor: v })} auto={false} />
      </div>
      <div className="stats-controls marker-row">
        <span className="muted">{T("Mean")}</span>
        <select value={mstyle.meanMarker} onChange={(e) => setStyle({ meanMarker: e.target.value as MarkerStyle["meanMarker"] })}>
          <option value="line">{T("line")}</option>
          <option value="dot">{T("dot")}</option>
          <option value="both">{T("line + dot")}</option>
          <option value="none">{T("none")}</option>
        </select>
        {(mstyle.meanMarker === "dot" || mstyle.meanMarker === "both") && (
          <>
            <ShapeSelect value={mstyle.meanShape} onChange={(v) => setStyle({ meanShape: v })} />
            <span className="muted">{T("size")}</span>
            <input type="range" min={2} max={10} step={0.5} value={mstyle.meanSize} onChange={(e) => setStyle({ meanSize: Number(e.target.value) })} />
          </>
        )}
        <ColorModeSelect value={mstyle.meanColor} onChange={(v) => setStyle({ meanColor: v })} auto />
        <button className="link-btn" onClick={() => setMstyle(DEFAULT_STYLE)}>{T("reset style")}</button>
      </div>
      </div>
      )}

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
      {needsChannel && !channel && <p className="muted">{T("Pick the MFI channel.")}</p>}
      <div className="mgr-row">
        <button className="seg" title={T("Recompute now")} onClick={() => setNonce((n) => n + 1)} disabled={busy}>{T("↻ Recompute")}</button>
        {busy && <span className="muted">{T("Computing… (showing the previous result)")}</span>}
      </div>

      {res && (
        <div className={busy ? "stats-result stale" : "stats-result"}>
          <div className="stats-left">
            <div className="mgr-row fig-actions">
              <button className={styleOpen ? "seg active" : "seg"} onClick={() => setStyleOpen(!styleOpen)}>🎨 {T("Graph style")}</button>
              <button className={horizontal ? "seg active" : "seg"} onClick={() => setHorizontal(!horizontal)} title={T("Swap the axes")}>⇄</button>
              <button className={range ? "seg active" : "seg"} onClick={() => setRangeOpen(!rangeOpen)} title={T("Value axis range (or click the axis)")}>
                ↕ {range ? `${range[0]} – ${range[1]}` : T("auto")}
              </button>
            </div>
            {rangeOpen && (
        <AxisRangeEditor
          range={range}
          onApply={(r) => { setRange(r); setRangeOpen(false); }}
          onClose={() => setRangeOpen(false)}
        />
      )}
            {labelEdit && (
              <LabelEditor
                value={labelEdit === "value" ? valueLabel : catLabel}
                auto={labelEdit === "value" ? preview?.auto_value_label ?? "" : ""}
                onApply={(v) => { if (labelEdit === "value") setValueLabel(v); else setCatLabel(v ?? ""); setLabelEdit(null); }}
                onClose={() => setLabelEdit(null)}
              />
            )}
            {preview ? (
              <FigurePreview
                data={preview}
                busy={busy}
                activeIds={activeId ? [activeId] : []}
                onPointClick={(pt) => pt.sample_ids[0] && onPickSample?.(pt.sample_ids[0])}
                describe={(pt) => {
                  const rs = res.rows.filter((r) => pt.sample_ids.includes(r.sample_id));
                  return (
                    <span>
                      <b>{rs.map((r) => r.name).join(", ") || "—"}</b>
                      {" · "}{pt.group}{rs[0] && <> · {T("Folder")} {rs[0].origin ?? "—"} · Rep {rs[0].rep ?? rs[0].origin ?? "—"}</>}
                      {" · "}{T("value")} <b>{fmt(pt.value, 3)}</b>
                      {rs.length > 1 && <span className="muted"> ({T("mean of")} {rs.length})</span>}
                      {rs.length === 1 && rs[0].raw_value != null && <span className="muted"> ({T("raw")} {fmt(rs[0].raw_value)}, Control {fmt(rs[0].control_value)})</span>}
                    </span>
                  );
                }}
                rangeAxis={horizontal ? "bottom" : "left"}
                onRangeClick={() => setRangeOpen(true)}
                onLabelClick={(a) => setLabelEdit((a === "left") !== horizontal ? "value" : "category")}
                onDoubleClick={() => setStyleOpen(true)}
              />
            ) : (
              <>
                {previewErr && <div className="muted">{T("Preview unavailable")}: {previewErr}</div>}
                <StatsChart
                  res={res}
                  sig={sig}
                  colors={colors}
                  opt={{
                    kind: chartKind, err: errKind, points: showPts, horizontal, range, style: mstyle,
                    refLine: norm !== "none" && refLine ? REF_LEVEL[norm] : null,
                  }}
                  onValueAxisClick={() => setRangeOpen(true)}
                  onPointClick={onPickSample}
                  activeId={activeId}
                />
              </>
            )}
          </div>
          <div className="stats-right">
            <div className="stats-test">
              {cmp ? (
                <>
                  <b>{cmp.test}</b> · p = <b>{fmtP(cmp.p_value)}</b>{" "}
                  <span className={cmp.p_value != null && cmp.p_value < 0.05 ? "sig" : "muted"}>{stars(cmp.p_value)}</span>
                </>
              ) : (
                <span className="muted">{T("Need at least two groups with values to compare.")}</span>
              )}
            </div>
            <table className="mgr-table">
              <thead><tr><th>{T("Group")}</th><th>n</th><th>{T("Mean")}</th><th>SD</th><th>SEM</th>{cmp && <th>{T("Shapiro p")}</th>}</tr></thead>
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
                  <thead><tr><th>A</th><th>B</th>{cmp.posthoc.pairs.some((p) => p.estimate != null) && <th>{T("Estimate")}</th>}<th>p-adj</th><th></th></tr></thead>
                  <tbody>
                    {cmp.posthoc.pairs.map((p) => (
                      <tr key={`${p.a}|${p.b}`}>
                        <td>{p.a}</td><td>{p.b}</td>
                        {cmp.posthoc!.pairs.some((x) => x.estimate != null) && <td>{fmt(p.estimate, 3)}</td>}
                        <td>{fmtP(p.p)}</td>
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
              <button className="seg" onClick={downloadFigure}>{T("⬇ Figure (Nature)")}</button>
              <button className="seg" onClick={downloadCsv}>{T("⬇ CSV")}</button>
              <button className="link-btn" onClick={() => setShowRows(!showRows)}>
                {showRows ? "▾" : "▸"} per-sample values ({res.rows.length})
              </button>
            </div>
          </div>
          {showRows && (
            <div className="mgr-table-wrap stats-rows">
              <table className="mgr-table">
                <thead>
                  <tr><th>{T("Sample")}</th><th>{T("Group")}</th><th>{T("Total")}</th><th>{T("Parent")}</th><th>{T("Gate")}</th><th>{T("% parent")}</th><th>{T("% total")}</th><th>{T("Median")}</th><th>{T("Geo-mean")}</th><th>{T("Channel")}</th>{norm !== "none" && <><th>{T("Value")}</th><th>{T("Control")}</th><th>{T("Normalized")}</th></>}</tr>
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

// Min / max editor for the value axis ("auto" = fit the data).
function AxisRangeEditor({
  range,
  onApply,
  onClose,
}: {
  range: [number, number] | null;
  onApply: (r: [number, number] | null) => void;
  onClose: () => void;
}) {
  const [lo, setLo] = useState(range ? String(range[0]) : "");
  const [hi, setHi] = useState(range ? String(range[1]) : "");
  const [err, setErr] = useState("");
  const apply = () => {
    const a = parseFloat(lo), b = parseFloat(hi);
    if (!isFinite(a) || !isFinite(b) || a === b) { setErr("Enter two different numbers"); return; }
    onApply(a < b ? [a, b] : [b, a]);
  };
  return (
    <div className="mgr-row axis-range-editor" onKeyDown={(e) => { if (e.key === "Enter") apply(); if (e.key === "Escape") onClose(); }}>
      <span className="muted">{T("Value axis")}</span>
      <input className="small-input tiny" value={lo} placeholder="min" onChange={(e) => setLo(e.target.value)} autoFocus />
      <span className="muted">–</span>
      <input className="small-input tiny" value={hi} placeholder="max" onChange={(e) => setHi(e.target.value)} />
      <button className="seg active" onClick={apply}>{T("Apply")}</button>
      <button className="link-btn" onClick={() => onApply(null)}>{T("auto")}</button>
      <button className="link-btn" onClick={onClose}>{T("cancel")}</button>
      {err && <span className="range-err">{err}</span>}
    </div>
  );
}

function ShapeSelect({ value, onChange }: { value: Shape; onChange: (v: Shape) => void }) {
  const icon: Record<Shape, string> = { circle: "●", square: "■", triangle: "▲", diamond: "◆" };
  return (
    <span className="param-buttons">
      {SHAPES.map((s) => (
        <button key={s} title={s} className={value === s ? "seg icon active" : "seg icon"} onClick={() => onChange(s)}>{icon[s]}</button>
      ))}
    </span>
  );
}

// "group" colour / auto / a custom colour (colour panel).
function ColorModeSelect({ value, onChange, auto }: { value: string; onChange: (v: string) => void; auto: boolean }) {
  const custom = value !== "group" && value !== "auto";
  return (
    <span className="color-mode">
      <select value={custom ? "custom" : value} onChange={(e) => onChange(e.target.value === "custom" ? "#000000" : e.target.value)}>
        {auto && <option value="auto">{T("black / white")}</option>}
        <option value="group">{T("group colour")}</option>
        <option value="custom">{T("custom colour")}</option>
      </select>
      {custom && <ColorButton value={value} onChange={onChange} />}
    </span>
  );
}
