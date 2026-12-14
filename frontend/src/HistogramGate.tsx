import { useEffect, useRef, useState } from "react";
import type { HistogramData } from "./api";
import type { GateShape } from "./gates";

// 1-D histogram with a range gate: drag two vertical handles to set [x_min,
// x_max]. Produces a {kind:"range"} gate in display coordinates.

const PAD = { left: 48, right: 12, top: 12, bottom: 40 };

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
  const [dragEdge, setDragEdge] = useState<"min" | "max" | null>(null);

  const plotW = width - PAD.left - PAD.right;
  const plotH = height - PAD.top - PAD.bottom;
  const toPx = (dx: number) =>
    PAD.left + ((dx - data.x_min) / (data.x_max - data.x_min || 1)) * plotW;
  const toData = (px: number) =>
    data.x_min + ((px - PAD.left) / plotW) * (data.x_max - data.x_min);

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
    if (n) {
      const maxc = Math.max(...data.counts);
      if (maxc > 0) {
        const bw = plotW / n;
        ctx.fillStyle = "#4c8dff";
        for (let i = 0; i < n; i++) {
          const h = (data.counts[i] / maxc) * plotH;
          ctx.fillRect(PAD.left + i * bw, PAD.top + plotH - h, Math.ceil(bw), h);
        }
      }
    }
    ctx.strokeStyle = "#444a57";
    ctx.lineWidth = 1;
    ctx.strokeRect(PAD.left, PAD.top, plotW, plotH);
    ctx.fillStyle = "#c7ccd6";
    ctx.font = "12px Arial";
    ctx.textAlign = "center";
    ctx.fillText(data.x_label, PAD.left + plotW / 2, height - 10);
    ctx.save();
    ctx.translate(12, PAD.top + plotH / 2);
    ctx.rotate(-Math.PI / 2);
    ctx.fillText("Count", 0, 0);
    ctx.restore();
  }, [data, width, height, plotW, plotH]);

  function local(e: React.MouseEvent) {
    const r = (e.currentTarget as SVGElement).getBoundingClientRect();
    return e.clientX - r.left;
  }

  // If there's no range yet, a drag on empty space creates one. If a range
  // exists, dragging empty space starts a NEW range only when far from both
  // edges; otherwise the edge handles (below) are used to adjust an existing
  // range — so you can move one side at a time without redrawing.
  function onDown(e: React.MouseEvent) {
    if (!editing) return;
    const px = local(e);
    if (px < PAD.left || px > PAD.left + plotW) return;
    const d = toData(px);
    onShapeChange({ kind: "range", x: xChannel, transform, x_min: d, x_max: d });
    setDragEdge("max");
  }
  function onMove(e: React.MouseEvent) {
    if (!editing || !dragEdge || shape?.kind !== "range") return;
    const d = toData(local(e));
    // Edit the side being dragged; roles are normalised on display and on the
    // backend, so crossing the other edge is harmless.
    if (dragEdge === "max") onShapeChange({ ...shape, x_max: d });
    else onShapeChange({ ...shape, x_min: d });
  }
  function onUp() {
    if (dragEdge && shape?.kind === "range") {
      // Normalise so x_min <= x_max before finishing (prevents null stats).
      const lo = Math.min(shape.x_min ?? 0, shape.x_max ?? 0);
      const hi = Math.max(shape.x_min ?? 0, shape.x_max ?? 0);
      onShapeChange({ ...shape, x_min: lo, x_max: hi });
      onFinish();
    }
    setDragEdge(null);
  }

  const overlay: React.ReactNode[] = [];
  if (shape?.kind === "range" && shape.x_min !== undefined && shape.x_max !== undefined) {
    const a = toPx(Math.min(shape.x_min, shape.x_max));
    const b = toPx(Math.max(shape.x_min, shape.x_max));
    overlay.push(
      <rect key="band" x={a} y={PAD.top} width={b - a} height={plotH}
        fill="rgba(76,141,255,0.12)" />,
      <line key="l1" x1={a} y1={PAD.top} x2={a} y2={PAD.top + plotH} stroke="#4c8dff" strokeWidth={1.5}
        style={{ cursor: "ew-resize" }}
        onMouseDown={(ev) => { if (editing) { ev.stopPropagation(); setDragEdge("min"); } }} />,
      <line key="l2" x1={b} y1={PAD.top} x2={b} y2={PAD.top + plotH} stroke="#4c8dff" strokeWidth={1.5}
        style={{ cursor: "ew-resize" }}
        onMouseDown={(ev) => { if (editing) { ev.stopPropagation(); setDragEdge("max"); } }} />
    );
  }

  return (
    <div className="gate-plot" style={{ position: "relative", width, height }}>
      <canvas ref={canvasRef} className="plot-canvas" />
      <svg className="gate-overlay" width={width} height={height}
        style={{ pointerEvents: editing ? "auto" : "none", cursor: editing ? "ew-resize" : "default" }}
        onMouseDown={onDown} onMouseMove={onMove} onMouseUp={onUp} onMouseLeave={onUp}>
        {overlay}
      </svg>
    </div>
  );
}
