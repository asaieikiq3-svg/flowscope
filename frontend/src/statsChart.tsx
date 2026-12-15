import { useState } from "react";
import type { GroupStatsResult, StatsRow } from "./api";
import { colorAt } from "./palette";
import { T as tr } from "./i18n";

// On-screen group comparison chart. Chart types: dot (points + mean ± error,
// the default), bar, box, violin, line. Vertical or horizontal; the value axis
// range can be fixed (click the value axis); optional dashed reference line
// (e.g. the Control level after normalisation). The exported figure
// (backend/stats.py stats_figure) draws the same options.

export type ChartKind = "dot" | "bar" | "box" | "violin" | "line";
export type ErrKind = "sem" | "sd" | "ci95" | "none";
export const CHART_KINDS: { id: ChartKind; label: string }[] = [
  { id: "dot", label: "Dot + mean" },
  { id: "bar", label: "Bar" },
  { id: "box", label: "Box" },
  { id: "violin", label: "Violin" },
  { id: "line", label: "Line (means)" },
];
export const ERR_KINDS: { id: ErrKind; label: string }[] = [
  { id: "sem", label: "± SEM" },
  { id: "sd", label: "± SD" },
  { id: "ci95", label: "95% CI" },
  { id: "none", label: "no error bar" },
];

export interface ChartOptions {
  kind: ChartKind;
  err: ErrKind;
  points: boolean;              // overlay individual samples (dot always shows them)
  horizontal: boolean;          // categories on the y axis
  range: [number, number] | null;
  refLine: number | null;       // dashed line at this value
  style: MarkerStyle;
}

export type Shape = "circle" | "square" | "triangle" | "diamond";
export const SHAPES: Shape[] = ["circle", "square", "triangle", "diamond"];
export interface MarkerStyle {
  pointSize: number;            // radius in px (figure: scaled to points)
  pointShape: Shape;
  pointFill: "filled" | "hollow";
  pointColor: string;           // "group" or a colour
  pointAlpha: number;           // 0..1
  meanMarker: "line" | "dot" | "both" | "none";
  meanSize: number;
  meanShape: Shape;
  meanColor: string;            // "auto" (white on screen, black in figure), "group" or a colour
}
export const DEFAULT_STYLE: MarkerStyle = {
  pointSize: 3, pointShape: "circle", pointFill: "filled", pointColor: "group", pointAlpha: 0.85,
  meanMarker: "line", meanSize: 4, meanShape: "circle", meanColor: "auto",
};

export function Marker({ x, y, r, shape, fill, stroke, opacity = 1, strokeWidth = 1 }: {
  x: number; y: number; r: number; shape: Shape; fill: string; stroke: string; opacity?: number; strokeWidth?: number;
}) {
  const common = { fill, stroke, opacity, strokeWidth };
  if (shape === "square") return <rect x={x - r} y={y - r} width={2 * r} height={2 * r} {...common} />;
  if (shape === "triangle") return <path d={`M ${x} ${y - r * 1.15} L ${x + r} ${y + r * 0.75} L ${x - r} ${y + r * 0.75} Z`} {...common} />;
  if (shape === "diamond") return <path d={`M ${x} ${y - r * 1.2} L ${x + r} ${y} L ${x} ${y + r * 1.2} L ${x - r} ${y} Z`} {...common} />;
  return <circle cx={x} cy={y} r={r} {...common} />;
}

// Two-sided 95% t quantiles for df 1..30 (beyond: 1.96).
const T95 = [12.706, 4.303, 3.182, 2.776, 2.571, 2.447, 2.365, 2.306, 2.262, 2.228, 2.201, 2.179, 2.16, 2.145, 2.131,
  2.12, 2.11, 2.101, 2.093, 2.086, 2.08, 2.074, 2.069, 2.064, 2.06, 2.056, 2.052, 2.048, 2.045, 2.042];

export function errHalf(vals: number[], kind: ErrKind): number {
  const n = vals.length;
  if (n < 2 || kind === "none") return 0;
  const m = vals.reduce((a, b) => a + b, 0) / n;
  const sd = Math.sqrt(vals.reduce((a, b) => a + (b - m) ** 2, 0) / (n - 1));
  if (kind === "sd") return sd;
  const sem = sd / Math.sqrt(n);
  return kind === "ci95" ? sem * (n - 1 <= 30 ? T95[n - 2] : 1.96) : sem;
}

function quantile(sorted: number[], q: number): number {
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos), hi = Math.ceil(pos);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}

function kde(vals: number[], lo: number, hi: number, n = 40): [number, number][] {
  const m = vals.reduce((a, b) => a + b, 0) / vals.length;
  const sd = Math.sqrt(vals.reduce((a, b) => a + (b - m) ** 2, 0) / Math.max(1, vals.length - 1)) || (hi - lo) / 10 || 1;
  const bw = 1.06 * sd * Math.pow(vals.length, -0.2);
  const out: [number, number][] = [];
  for (let i = 0; i <= n; i++) {
    const x = lo + ((hi - lo) * i) / n;
    let d = 0;
    for (const v of vals) d += Math.exp(-0.5 * ((x - v) / bw) ** 2);
    out.push([x, d]);
  }
  return out;
}

function niceTicks(lo: number, hi: number): number[] {
  const span = hi - lo;
  if (!(span > 0)) return [lo];
  const raw = span / 5;
  const mag = Math.pow(10, Math.floor(Math.log10(raw)));
  const step = [1, 2, 5, 10].map((m) => m * mag).find((s) => s >= raw) ?? 10 * mag;
  const out: number[] = [];
  for (let v = Math.ceil(lo / step) * step; v <= hi + step * 1e-9; v += step) out.push(+v.toPrecision(10));
  return out;
}
const fmtTick = (v: number) => (Math.abs(v) >= 1e4 ? v.toExponential(0) : String(+v.toPrecision(3)));

export function starsOf(p: number | null | undefined): string {
  if (p == null || !isFinite(p)) return "n.s.";
  if (p < 1e-4) return "****";
  if (p < 1e-3) return "***";
  if (p < 1e-2) return "**";
  if (p < 0.05) return "*";
  return "n.s.";
}

export function StatsChart({
  res,
  sig,
  colors,
  opt,
  onValueAxisClick,
  onPointClick,
  activeId,
}: {
  res: GroupStatsResult;
  sig: "off" | "stars" | "p";
  colors: string[];
  opt: ChartOptions;
  onValueAxisClick?: () => void;
  onPointClick?: (sampleId: string) => void;   // open that sample in the plots
  activeId?: string | null;                     // sample shown in the plots (ringed)
}) {
  const [tip, setTip] = useState<{ x: number; y: number; r: StatsRow } | null>(null);
  const st = opt.style;
  const groups = res.summary.map((s) => s.group);
  // Statistical units (averaged per Rep) when the backend provides them.
  const pts = (res.points ?? res.rows).filter((r) => r.value != null && isFinite(r.value) && groups.includes(r.group));
  if (groups.length === 0 || pts.length === 0) return <p className="muted">{tr("No values.")}</p>;
  const H = opt.horizontal;
  const W = H ? 380 : Math.max(300, 70 + groups.length * 48);
  const Ht = H ? Math.max(220, 50 + groups.length * 34) : 280;
  const L = H ? 110 : 62, R = H ? 16 : 10, T = 12, B = H ? 40 : 48;
  const pw = W - L - R, ph = Ht - T - B;

  const byGroup = groups.map((g) => pts.filter((r) => r.group === g).map((r) => r.value as number));
  const brackets = sig === "off" ? [] : res.brackets ?? [];
  const all = byGroup.flat();
  const tops = byGroup.map((v, i) => {
    const m = res.summary[i].mean ?? 0;
    return Math.max(...v, m + errHalf(v, opt.err));
  });
  const dataHi = Math.max(...all, ...tops);
  const dataLo = Math.min(...all);
  let lo: number, hi: number;
  if (opt.range) {
    [lo, hi] = opt.range;
  } else {
    lo = opt.kind === "bar" || dataLo >= 0 ? Math.min(0, dataLo) : dataLo;
    hi = dataHi === lo ? lo + 1 : dataHi;
    if (opt.refLine != null) { lo = Math.min(lo, opt.refLine); hi = Math.max(hi, opt.refLine); }
    const span = hi - lo || 1;
    hi += span * 0.08 + span * 0.1 * brackets.length;
    if (lo < 0) lo -= span * 0.05;
  }
  const bStep = (hi - lo) * 0.09;

  // Category / value -> screen coordinates.
  const catPos = (i: number) => (H ? T + ((i + 0.5) / groups.length) * ph : L + ((i + 0.5) / groups.length) * pw);
  const valPos = (v: number) => {
    const f = (Math.min(hi, Math.max(lo, v)) - lo) / (hi - lo || 1);
    return H ? L + f * pw : T + (1 - f) * ph;
  };
  const P = (i: number | null, v: number, di = 0): [number, number] => {
    const c = i == null ? 0 : catPos(i) + di;
    return H ? [valPos(v), c] : [c, valPos(v)];
  };
  const band = (H ? ph : pw) / groups.length;
  const half = Math.min(18, band * 0.32);
  const jitter = (s: string) => {
    let h = 0;
    for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
    return ((Math.abs(h) % 1000) / 1000 - 0.5) * Math.min(28, band / 3);
  };
  const seg = (i: number, v1: number, d1: number, v2: number, d2: number) => {
    const [x1, y1] = P(i, v1, d1);
    const [x2, y2] = P(i, v2, d2);
    return `M ${x1} ${y1} L ${x2} ${y2}`;
  };
  const ticks = niceTicks(lo, hi);
  const showPoints = opt.kind === "dot" || opt.points;

  const fmtV = (v: number | null | undefined) =>
    v == null || !isFinite(v) ? "—" : Math.abs(v) >= 1e4 ? v.toExponential(2) : +v.toPrecision(4);
  return (
    <div className="chart-wrap" style={{ width: W, height: Ht }}>
    <svg width={W} height={Ht} className="dot-plot">
      <rect x={L} y={T} width={pw} height={ph} fill="#0b0d12" stroke="#444a57" />
      {/* value axis ticks (click to set the range) */}
      {ticks.map((t) => {
        const p = valPos(t);
        return H ? (
          <g key={t}>
            <line x1={p} x2={p} y1={T + ph} y2={T + ph + 4} stroke="#6b7280" />
            <text x={p} y={T + ph + 14} textAnchor="middle" className="dp-tick">{fmtTick(t)}</text>
          </g>
        ) : (
          <g key={t}>
            <line x1={L - 4} x2={L} y1={p} y2={p} stroke="#6b7280" />
            <text x={L - 6} y={p} textAnchor="end" dominantBaseline="middle" className="dp-tick">{fmtTick(t)}</text>
          </g>
        );
      })}
      {onValueAxisClick && (
        <rect
          className="axis-click"
          x={H ? L : 18} y={H ? T + ph + 1 : T} width={H ? pw : L - 19} height={H ? 18 : ph}
          onClick={onValueAxisClick}
        >
          <title>{tr("Click to set the axis range")}</title>
        </rect>
      )}

      {opt.refLine != null && opt.refLine >= lo && opt.refLine <= hi && (() => {
        const p = valPos(opt.refLine);
        return H
          ? <line x1={p} x2={p} y1={T} y2={T + ph} stroke="#c7ccd6" strokeDasharray="4 3" strokeWidth={1} />
          : <line x1={L} x2={L + pw} y1={p} y2={p} stroke="#c7ccd6" strokeDasharray="4 3" strokeWidth={1} />;
      })()}

      {opt.kind === "line" && (
        <path
          d={res.summary.map((s, i) => (s.mean == null ? "" : `${i === 0 ? "M" : "L"} ${P(i, s.mean).join(" ")}`)).join(" ")}
          fill="none" stroke="#c7ccd6" strokeWidth={1.2}
        />
      )}

      {groups.map((g, i) => {
        const vals = byGroup[i];
        const s = res.summary[i];
        const c = colorAt(colors, i);
        const m = s.mean;
        const e = errHalf(vals, opt.err);
        const parts: JSX.Element[] = [];
        if (opt.kind === "bar" && m != null) {
          const base = Math.max(lo, Math.min(hi, 0));
          const [x1, y1] = P(i, base, -half);
          const [x2, y2] = P(i, m, half);
          parts.push(<rect key="bar" x={Math.min(x1, x2)} y={Math.min(y1, y2)} width={Math.abs(x2 - x1)} height={Math.abs(y2 - y1)}
            fill={c} fillOpacity={0.55} stroke={c} />);
        }
        if (opt.kind === "box" && vals.length) {
          const sv = [...vals].sort((a, b) => a - b);
          const q1 = quantile(sv, 0.25), q2 = quantile(sv, 0.5), q3 = quantile(sv, 0.75);
          const iqr = q3 - q1;
          const wl = Math.min(...sv.filter((v) => v >= q1 - 1.5 * iqr));
          const wh = Math.max(...sv.filter((v) => v <= q3 + 1.5 * iqr));
          const [x1, y1] = P(i, q1, -half);
          const [x2, y2] = P(i, q3, half);
          parts.push(
            <rect key="box" x={Math.min(x1, x2)} y={Math.min(y1, y2)} width={Math.abs(x2 - x1)} height={Math.abs(y2 - y1)}
              fill={c} fillOpacity={0.35} stroke={c} />,
            <path key="med" d={seg(i, q2, -half, q2, half)} stroke="white" strokeWidth={1.5} />,
            <path key="w" d={`${seg(i, wl, 0, q1, 0)} ${seg(i, q3, 0, wh, 0)} ${seg(i, wl, -half / 2, wl, half / 2)} ${seg(i, wh, -half / 2, wh, half / 2)}`}
              stroke={c} strokeWidth={1} />
          );
        }
        if (opt.kind === "violin" && vals.length > 1) {
          const vmin = Math.min(...vals), vmax = Math.max(...vals);
          const pad = (vmax - vmin) * 0.15 || 1;
          const dens = kde(vals, vmin - pad, vmax + pad);
          const dm = Math.max(...dens.map((d) => d[1])) || 1;
          const side = (sgn: number) => dens.map(([v, d]) => P(i, v, (sgn * half * 1.3 * d) / dm).join(" "));
          parts.push(
            <path key="vio" d={`M ${side(1).join(" L ")} L ${side(-1).reverse().join(" L ")} Z`} fill={c} fillOpacity={0.35} stroke={c} />
          );
        }
        const meanCol = st.meanColor === "auto" ? "white" : st.meanColor === "group" ? c : st.meanColor;
        if (m != null && opt.kind !== "box" && opt.kind !== "violin") {
          if (opt.kind !== "bar" && (st.meanMarker === "line" || st.meanMarker === "both"))
            parts.push(<path key="mean" d={seg(i, m, -half * 0.8, m, half * 0.8)} stroke={meanCol} strokeWidth={1.5} />);
          if (e > 0) parts.push(
            <path key="err" d={`${seg(i, m - e, 0, m + e, 0)} ${seg(i, m + e, -4, m + e, 4)} ${seg(i, m - e, -4, m - e, 4)}`}
              stroke={meanCol} strokeWidth={1} />
          );
        }
        if (showPoints) {
          const pc = st.pointColor === "group" ? (opt.kind === "dot" ? c : "#e6e8ec") : st.pointColor;
          pts.filter((r) => r.group === g).forEach((r) => {
            const [x, y] = P(i, r.value as number, jitter(r.sample_id));
            const active = !!activeId && (r.sample_id === activeId || !!r.sample_ids?.includes(activeId));
            parts.push(
              <g
                key={r.sample_id}
                className="dp-point"
                onMouseEnter={() => setTip({ x, y, r })}
                onMouseLeave={() => setTip((t) => (t?.r.sample_id === r.sample_id ? null : t))}
                onClick={() => onPointClick?.(r.sample_id)}
              >
                {active && <circle cx={x} cy={y} r={st.pointSize + 4} fill="none" stroke="#ffd166" strokeWidth={2} />}
                <Marker x={x} y={y} r={st.pointSize} shape={st.pointShape}
                  fill={st.pointFill === "filled" ? pc : "none"} stroke={pc} opacity={st.pointAlpha}
                  strokeWidth={st.pointFill === "filled" ? 0.5 : 1.2} />
                {/* larger invisible hit area */}
                <circle cx={x} cy={y} r={Math.max(6, st.pointSize + 3)} fill="transparent" />
              </g>
            );
          });
        }
        if (m != null && opt.kind !== "box" && opt.kind !== "violin" && (st.meanMarker === "dot" || st.meanMarker === "both")) {
          const [x, y] = P(i, m);
          parts.push(<Marker key="meandot" x={x} y={y} r={st.meanSize} shape={st.meanShape} fill={meanCol} stroke="#0b0d12" strokeWidth={0.8} />);
        }
        if (opt.kind === "violin" && m != null) parts.push(<circle key="vm" cx={P(i, m)[0]} cy={P(i, m)[1]} r={2.5} fill="white" />);
        const [lx, ly] = H ? [L - 6, catPos(i)] : [catPos(i), T + ph + 14];
        parts.push(
          <text key="lab" x={lx} y={ly} textAnchor={H ? "end" : "middle"} dominantBaseline={H ? "middle" : "auto"} className="dp-label">{g}</text>
        );
        return <g key={g}>{parts}</g>;
      })}

      {brackets.map((b, level) => {
        const i1 = groups.indexOf(b.a);
        const i2 = groups.indexOf(b.b);
        if (i1 < 0 || i2 < 0) return null;
        const v = dataHi + bStep * (level + 0.6);
        const a = catPos(Math.min(i1, i2));
        const z = catPos(Math.max(i1, i2));
        const p = valPos(v);
        const tick = 4;
        const label = sig === "p" ? (b.p == null ? "p = n/a" : b.p < 1e-4 ? "p < 0.0001" : `p = ${b.p.toPrecision(2)}`) : starsOf(b.p);
        const cls = b.p != null && b.p < 0.05 ? "dp-sig" : "dp-ns";
        return H ? (
          <g key={`${b.a}|${b.b}`}>
            <path d={`M ${p - tick} ${a} H ${p} V ${z} H ${p - tick}`} fill="none" stroke="#c7ccd6" />
            <text x={p + 3} y={(a + z) / 2} dominantBaseline="middle" className={cls}>{label}</text>
          </g>
        ) : (
          <g key={`${b.a}|${b.b}`}>
            <path d={`M ${a} ${p + tick} V ${p} H ${z} V ${p + tick}`} fill="none" stroke="#c7ccd6" />
            <text x={(a + z) / 2} y={p - 2} textAnchor="middle" className={cls}>{label}</text>
          </g>
        );
      })}

      {H ? (
        <text x={L + pw / 2} y={Ht - 6} textAnchor="middle" className="dp-label">{res.metric_label}</text>
      ) : (
        <text x={12} y={T + ph / 2} transform={`rotate(-90 12 ${T + ph / 2})`} textAnchor="middle" className="dp-label">
          {res.metric_label}
        </text>
      )}
    </svg>
    {tip && (
      <div className="chart-tip" style={{ left: Math.min(tip.x + 10, W - 170), top: Math.max(0, tip.y - 70) }}>
        <b>{tip.r.name}</b>
        <div>{tip.r.group} · Rep {tip.r.rep ?? tip.r.origin ?? "—"}</div>
        {(tip.r.n_avg ?? 1) > 1 && <div className="muted">mean of: {tip.r.names?.join(", ")}</div>}
        <div>value <b>{fmtV(tip.r.value)}</b>{tip.r.raw_value != null && <> (raw {fmtV(tip.r.raw_value)}, Control {fmtV(tip.r.control_value)})</>}</div>
        {tip.r.n_gate != null && <div className="muted">{tip.r.n_gate.toLocaleString()} events in gate</div>}
        {onPointClick && <div className="muted">{tr("click to open in the plots")}</div>}
      </div>
    )}
    </div>
  );
}
