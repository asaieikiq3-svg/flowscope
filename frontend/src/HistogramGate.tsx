import { useEffect, useRef, useState } from "react";
import type { HistogramData } from "./api";
import type { GateShape } from "./gates";
import { drawTicks } from "./axes";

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
  width?: number;
  height?: number;
  onShapeChange: (s: GateShape) => void;
  onFinish: () => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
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
    ctx.fillStyle = "#0b0d12";
    ctx.fillRect(PAD.left, PAD.top, plotW, plotH);
    const n = data.counts.length;
    let maxc = 0;
    for (const c of data.counts) if (c > maxc) maxc = c;
    if (n && maxc > 0) {
      const bw = plotW / n;
      ctx.fillStyle = "#4c8dff";
      for (let i = 0; i < n; i++) {
        const h = (data.counts[i] / maxc) * plotH;
        ctx.fillRect(PAD.left + i * bw, PAD.top + plotH - h, Math.ceil(bw), h);
      }
    }
    ctx.strokeStyle = "#444a57";
    ctx.lineWidth = 1;
    ctx.strokeRect(PAD.left, PAD.top, plotW, plotH);
    drawTicks(ctx, { width, height, transform, x: [data.x_min, data.x_max] });
    ctx.fillStyle = "#c7ccd6";
    ctx.font = "12px Arial";
    ctx.textAlign = "center";
    ctx.fillText(data.x_label, PAD.left + plotW / 2, height - 10);
    ctx.save();
    ctx.translate(12, PAD.top + plotH / 2);
    ctx.rotate(-Math.PI / 2);
    ctx.fillText("Count", 0, 0);
    ctx.restore();
  }, [data, width, height, plotW, plotH, transform]);

  function localX(e: React.MouseEvent) {
    return e.clientX - svgRef.current!.getBoundingClientRect().left;
  }

  const range =
    shape?.kind === "range" && shape.x_min !== undefined && shape.x_max !== undefined
      ? { lo: Math.min(shape.x_min, shape.x_max), hi: Math.max(shape.x_min, shape.x_max) }
      : null;

  function hitTest(px: number): Drag {
    if (!range) return null;
    const a = toPx(range.lo);
    const b = toPx(range.hi);
    if (Math.abs(px - a) <= EDGE_HIT_PX) return { kind: "edge", side: "min" };
    if (Math.abs(px - b) <= EDGE_HIT_PX) return { kind: "edge", side: "max" };
    if (px > a && px < b) return { kind: "move", lastX: toData(px) };
    return null;
  }

  function onDown(e: React.MouseEvent) {
    if (!editing) return;
    const px = localX(e);
    if (px < PAD.left || px > PAD.left + plotW) return;
    const hit = hitTest(px);
    if (hit && range && shape) {
      // Work on a normalised copy so 'min'/'max' match the visible edges.
      onShapeChange({ ...shape, x_min: range.lo, x_max: range.hi });
      setDrag(hit);
      return;
    }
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
      const dx = d - drag.lastX;
      onShapeChange({ ...shape, x_min: (shape.x_min ?? 0) + dx, x_max: (shape.x_max ?? 0) + dx });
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
      const lo = Math.min(shape.x_min ?? 0, shape.x_max ?? 0);
      const hi = Math.max(shape.x_min ?? 0, shape.x_max ?? 0);
      onShapeChange({ ...shape, x_min: lo, x_max: hi });
      onFinish();
    }
  }

  const overlay: React.ReactNode[] = [];
  if (range) {
    const a = toPx(range.lo);
    const b = toPx(range.hi);
    overlay.push(
      <rect key="band" x={a} y={PAD.top} width={Math.max(0, b - a)} height={plotH}
        fill="rgba(76,141,255,0.15)" style={{ pointerEvents: "none" }} />,
      <line key="l1" x1={a} y1={PAD.top} x2={a} y2={PAD.top + plotH}
        stroke="#ffd166" strokeWidth={2} style={{ pointerEvents: "none" }} />,
      <line key="l2" x1={b} y1={PAD.top} x2={b} y2={PAD.top + plotH}
        stroke="#ffd166" strokeWidth={2} style={{ pointerEvents: "none" }} />
    );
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
