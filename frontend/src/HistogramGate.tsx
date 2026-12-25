import { useEffect, useRef, useState } from "react";
import type { HistogramData } from "./api";
import type { GateShape } from "./gates";
import { drawTicks } from "./axes";
import { T } from "./i18n";
import { pc, useThemeRev } from "./theme";

// 1-D histogram with a range gate in display coordinates ({kind:"range"}).
//
// While editing, a mousedown is hit-tested against the existing range:
// - within 8 px of the left/right edge -> drag that edge only
// - inside the band                    -> move the whole range
// - anywhere else                      -> start a new range
// Edges are normalised (x_min <= x_max) after every drag, so crossing one edge
// over the other is harmless.

const PAD = { left: 48, right: 12, top: 12, bottom: 40 };
const EDGE_HIT_PX = 8;

// Sort the two edges; null = open-ended and always stays on its own side.
function normalise(a: number | null, b: number | null): { lo: number | null; hi: number | null } {
  if (a !== null && b !== null) return a <= b ? { lo: a, hi: b } : { lo: b, hi: a };
  return { lo: a, hi: b };
}

type Drag =
  | { kind: "edge"; side: "min" | "max" }
  | { kind: "move"; lastX: number }
  | null;

export function HistogramGate({
  data,
  editing,
  shape,
  transform,
  xChannel,
  label,
  width = 320,
  height = 300,
  onShapeChange,
  onFinish,
}: {
  data: HistogramData;
  editing: boolean;
  shape: GateShape | null;
  transform: string;
  xChannel: string;
  label?: string;              // gate name (+ %) drawn above the band
  width?: number;
  height?: number;
  onShapeChange: (s: GateShape) => void;
  onFinish: () => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const themeRev = useThemeRev();
  const svgRef = useRef<SVGSVGElement>(null);
  const [drag, setDrag] = useState<Drag>(null);
  const [hover, setHover] = useState<"edge" | "band" | null>(null);

  const plotW = width - PAD.left - PAD.right;
  const plotH = height - PAD.top - PAD.bottom;
  const toPx = (dx: number) => PAD.left + ((dx - data.x_min) / (data.x_max - data.x_min || 1)) * plotW;
  const toData = (px: number) => data.x_min + ((px - PAD.left) / plotW) * (data.x_max - data.x_min);

  useEffect(() => {
    const cv = canvasRef.current;
    if (!cv) return;
    const ctx = cv.getContext("2d");
    if (!ctx) return;
    const dpr = window.devicePixelRatio || 1;
    cv.width = width * dpr;
    cv.height = height * dpr;
    cv.style.width = `${width}px`;
    cv.style.height = `${height}px`;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);
    ctx.fillStyle = pc().bg;
    ctx.fillRect(PAD.left, PAD.top, plotW, plotH);
    const n = data.counts.length;
    let maxc = 0;
    for (const c of data.counts) if (c > maxc) maxc = c;
    if (n && maxc > 0) {
      const bw = plotW / n;
      ctx.fillStyle = pc().hist;
      for (let i = 0; i < n; i++) {
        const h = (data.counts[i] / maxc) * plotH;
        ctx.fillRect(PAD.left + i * bw, PAD.top + plotH - h, Math.ceil(bw), h);
      }
    }
    ctx.strokeStyle = pc().frame;
    ctx.lineWidth = 1;
    ctx.strokeRect(PAD.left, PAD.top, plotW, plotH);
    drawTicks(ctx, { width, height, transform, x: [data.x_min, data.x_max] });
    ctx.fillStyle = pc().text;
    ctx.font = "12px Arial";
    ctx.textAlign = "center";
    ctx.fillText(data.x_label, PAD.left + plotW / 2, height - 10);
    ctx.save();
    ctx.translate(12, PAD.top + plotH / 2);
    ctx.rotate(-Math.PI / 2);
    ctx.fillText("Count", 0, 0);
    ctx.restore();
  }, [data, width, height, plotW, plotH, transform, themeRev]);

  function localX(e: React.MouseEvent) {
    return e.clientX - svgRef.current!.getBoundingClientRect().left;
  }

  const leftPx = PAD.left;
  const rightPx = PAD.left + plotW;
  const clampPx = (px: number) => Math.min(rightPx, Math.max(leftPx, px));
  // Pixel position of an edge; open (null) edges sit on the plot border.
  const edgePx = (v: number | null, side: "min" | "max") =>
    v === null ? (side === "min" ? leftPx : rightPx) : clampPx(toPx(v));

  const range =
    shape?.kind === "range" && shape.x_min !== undefined && shape.x_max !== undefined
      ? normalise(shape.x_min, shape.x_max)
      : null;

  function hitTest(px: number): Drag {
    if (!range) return null;
    const a = edgePx(range.lo, "min");
    const b = edgePx(range.hi, "max");
    if (Math.abs(px - a) <= EDGE_HIT_PX) return { kind: "edge", side: "min" };
    if (Math.abs(px - b) <= EDGE_HIT_PX) return { kind: "edge", side: "max" };
    if (px > a && px < b) return { kind: "move", lastX: toData(px) };
    return null;
  }

  function onDown(e: React.MouseEvent) {
    if (!editing) return;
    const px = localX(e);
    if (px < PAD.left - EDGE_HIT_PX || px > PAD.left + plotW + EDGE_HIT_PX) return;
    const hit = hitTest(px);
    if (hit && range && shape) {
      // Work on a normalised copy so 'min'/'max' match the visible edges.
      onShapeChange({ ...shape, x_min: range.lo, x_max: range.hi });
      setDrag(hit);
      return;
    }
    if (px < PAD.left || px > PAD.left + plotW) return;
    const d = toData(px);
    onShapeChange({ kind: "range", x: xChannel, transform, x_min: d, x_max: d });
    setDrag({ kind: "edge", side: "max" });
  }

  function onMove(e: React.MouseEvent) {
    const px = localX(e);
    if (!drag) {
      // Cursor feedback only.
      const hit = editing ? hitTest(px) : null;
      setHover(hit ? (hit.kind === "edge" ? "edge" : "band") : null);
      return;
    }
    if (!editing || shape?.kind !== "range") return;
    const d = toData(px);
    if (drag.kind === "move") {
      // Open (null) edges stay open; only finite edges shift.
      const dx = d - drag.lastX;
      const shift = (v: number | null | undefined) => (v == null ? null : v + dx);
      onShapeChange({ ...shape, x_min: shift(shape.x_min), x_max: shift(shape.x_max) });
      setDrag({ kind: "move", lastX: d });
    } else if (drag.side === "min") {
      onShapeChange({ ...shape, x_min: d });
    } else {
      onShapeChange({ ...shape, x_max: d });
    }
  }

  function onUp() {
    if (!drag) return;
    setDrag(null);
    if (shape?.kind === "range") {
      let { lo, hi } = normalise(shape.x_min ?? null, shape.x_max ?? null);
      // An edge released at (or beyond) the plot border becomes open-ended, so
      // the gate also catches events off-scale on that side (FlowJo-style).
      if (lo !== null && toPx(lo) <= leftPx + EDGE_HIT_PX) lo = null;
      if (hi !== null && toPx(hi) >= rightPx - EDGE_HIT_PX) hi = null;
      onShapeChange({ ...shape, x_min: lo, x_max: hi });
      onFinish();
    }
  }

  const overlay: React.ReactNode[] = [];
  if (range) {
    const a = edgePx(range.lo, "min");
    const b = edgePx(range.hi, "max");
    const mid = PAD.top + plotH / 2;
    overlay.push(
      <rect key="band" x={a} y={PAD.top} width={Math.max(0, b - a)} height={plotH}
        fill="rgba(76,141,255,0.15)" style={{ pointerEvents: "none" }} />,
      <line key="l1" x1={a} y1={PAD.top} x2={a} y2={PAD.top + plotH}
        stroke="#ffd166" strokeWidth={2} style={{ pointerEvents: "none" }} />,
      <line key="l2" x1={b} y1={PAD.top} x2={b} y2={PAD.top + plotH}
        stroke="#ffd166" strokeWidth={2} style={{ pointerEvents: "none" }} />
    );
    if (label && !drag) {
      overlay.push(
        <text key="label" x={(a + b) / 2} y={PAD.top + 12} textAnchor="middle" className="gate-label">{label}</text>
      );
    }
    // Arrow marks an open-ended side (includes everything beyond the border).
    if (range.lo === null) {
      overlay.push(
        <path key="openL" d={`M ${a - 2} ${mid} l 9 -6 v 12 z`} fill="#ffd166"
          style={{ pointerEvents: "none" }}><title>{T("Open-ended: includes all events below")}</title></path>
      );
    }
    if (range.hi === null) {
      overlay.push(
        <path key="openR" d={`M ${b + 2} ${mid} l -9 -6 v 12 z`} fill="#ffd166"
          style={{ pointerEvents: "none" }}><title>{T("Open-ended: includes all events above")}</title></path>
      );
    }
  }

  const cursor = !editing
    ? "default"
    : drag?.kind === "move" || hover === "band"
    ? "move"
    : "ew-resize";

  return (
    <div className="gate-plot" style={{ position: "relative", width, height }}>
      <canvas ref={canvasRef} className="plot-canvas" />
      <svg ref={svgRef} className="gate-overlay" width={width} height={height}
        style={{ pointerEvents: editing ? "auto" : "none", cursor }}
        onMouseDown={onDown} onMouseMove={onMove} onMouseUp={onUp}
        onMouseLeave={() => { onUp(); setHover(null); }}>
        {overlay}
      </svg>
    </div>
  );
}
