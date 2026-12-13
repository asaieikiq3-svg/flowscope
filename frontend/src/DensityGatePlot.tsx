import { useEffect, useRef, useState } from "react";
import type { DensityData } from "./api";

// Density plot with a polygon-gating overlay. The canvas draws the density; an
// SVG on top handles gate drawing/editing. Both use the SAME data<->pixel
// mapping so the polygon lines up with the heatmap exactly.

const PAD = { left: 48, right: 12, top: 12, bottom: 40 };

function viridis(t: number): string {
  const stops: [number, [number, number, number]][] = [
    [0.0, [68, 1, 84]],
    [0.25, [59, 82, 139]],
    [0.5, [33, 145, 140]],
    [0.75, [94, 201, 98]],
    [1.0, [253, 231, 37]],
  ];
  for (let i = 0; i < stops.length - 1; i++) {
    const [a, ca] = stops[i];
    const [b, cb] = stops[i + 1];
    if (t >= a && t <= b) {
      const f = (t - a) / (b - a || 1);
      const c = [0, 1, 2].map((k) => Math.round(ca[k] + f * (cb[k] - ca[k])));
      return `rgb(${c[0]},${c[1]},${c[2]})`;
    }
  }
  return "rgb(253,231,37)";
}

export type Pt = { x: number; y: number }; // DATA coordinates

export function DensityGatePlot({
  data,
  width = 320,
  height = 300,
  polygon,
  closed,
  readOnly = false,
  onPolygonChange,
  onClose,
}: {
  data: DensityData;
  width?: number;
  height?: number;
  polygon: Pt[];
  closed: boolean;
  readOnly?: boolean;
  onPolygonChange: (pts: Pt[]) => void;
  onClose: () => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [dragIdx, setDragIdx] = useState<number | null>(null);

  const plotW = width - PAD.left - PAD.right;
  const plotH = height - PAD.top - PAD.bottom;

  // Data <-> pixel mapping (y is inverted: data max at top).
  const dataToPx = (p: Pt) => ({
    px: PAD.left + ((p.x - data.x_min) / (data.x_max - data.x_min || 1)) * plotW,
    py: PAD.top + (1 - (p.y - data.y_min) / (data.y_max - data.y_min || 1)) * plotH,
  });
  const pxToData = (px: number, py: number): Pt => ({
    x: data.x_min + ((px - PAD.left) / plotW) * (data.x_max - data.x_min),
    y: data.y_min + (1 - (py - PAD.top) / plotH) * (data.y_max - data.y_min),
  });

  // Draw the density heatmap on the canvas.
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

    const ny = data.counts.length;
    const nx = ny > 0 ? data.counts[0].length : 0;
    if (nx && ny) {
      let maxc = 0;
      for (const row of data.counts) for (const c of row) if (c > maxc) maxc = c;
      if (maxc > 0) {
        const logMax = Math.log1p(maxc);
        const cw = plotW / nx;
        const ch = plotH / ny;
        for (let yi = 0; yi < ny; yi++) {
          for (let xi = 0; xi < nx; xi++) {
            const c = data.counts[yi][xi];
            if (!c) continue;
            ctx.fillStyle = viridis(Math.log1p(c) / logMax);
            ctx.fillRect(
              PAD.left + xi * cw,
              PAD.top + (ny - 1 - yi) * ch,
              Math.ceil(cw),
              Math.ceil(ch)
            );
          }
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
    ctx.fillText(data.y_label, 0, 0);
    ctx.restore();
  }, [data, width, height, plotW, plotH]);

  // --- gate interaction on the SVG overlay --------------------------------

  function localXY(e: React.MouseEvent): { px: number; py: number } {
    const rect = (e.currentTarget as SVGElement).getBoundingClientRect();
    return { px: e.clientX - rect.left, py: e.clientY - rect.top };
  }

  function onSvgClick(e: React.MouseEvent) {
    if (readOnly || closed || dragIdx !== null) return;
    const { px, py } = localXY(e);
    // Ignore clicks outside the plot area.
    if (px < PAD.left || px > PAD.left + plotW || py < PAD.top || py > PAD.top + plotH)
      return;
    // Click near the first vertex closes the polygon (>= 3 points).
    if (polygon.length >= 3) {
      const first = dataToPx(polygon[0]);
      const dist = Math.hypot(px - first.px, py - first.py);
      if (dist <= 10) {
        onClose();
        return;
      }
    }
    onPolygonChange([...polygon, pxToData(px, py)]);
  }

  function onSvgDoubleClick() {
    if (readOnly) return;
    if (!closed && polygon.length >= 3) onClose();
  }

  function onVertexDown(i: number, e: React.MouseEvent) {
    if (readOnly) return;
    e.stopPropagation();
    setDragIdx(i);
  }

  function onSvgMove(e: React.MouseEvent) {
    if (dragIdx === null) return;
    const { px, py } = localXY(e);
    const next = polygon.slice();
    next[dragIdx] = pxToData(px, py);
    onPolygonChange(next);
  }

  function onSvgUp() {
    setDragIdx(null);
  }

  const pxPts = polygon.map(dataToPx);
  const pointsAttr = pxPts.map((p) => `${p.px},${p.py}`).join(" ");

  return (
    <div className="gate-plot" style={{ position: "relative", width, height }}>
      <canvas ref={canvasRef} className="plot-canvas" />
      <svg
        className="gate-overlay"
        width={width}
        height={height}
        style={{ pointerEvents: readOnly ? "none" : "auto", cursor: readOnly ? "default" : "crosshair" }}
        onClick={onSvgClick}
        onDoubleClick={onSvgDoubleClick}
        onMouseMove={onSvgMove}
        onMouseUp={onSvgUp}
        onMouseLeave={onSvgUp}
      >
        {polygon.length > 0 && (
          <polyline
            points={pointsAttr + (closed && pxPts.length ? ` ${pxPts[0].px},${pxPts[0].py}` : "")}
            // Fill the region only while actively editing; once read-only (draw
            // mode off) show just the outline so the plot colors stay true.
            fill={closed && !readOnly ? "rgba(76,141,255,0.12)" : "none"}
            stroke="#4c8dff"
            strokeWidth={1.5}
          />
        )}
        {!readOnly &&
          pxPts.map((p, i) => (
            <circle
              key={i}
              cx={p.px}
              cy={p.py}
              r={i === 0 && !closed ? 6 : 4}
              fill={i === 0 && !closed ? "#ffd166" : "#4c8dff"}
              stroke="white"
              strokeWidth={1}
              style={{ cursor: "grab" }}
              onMouseDown={(e) => onVertexDown(i, e)}
            />
          ))}
      </svg>
    </div>
  );
}
