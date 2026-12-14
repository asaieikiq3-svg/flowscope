import { useEffect, useRef, useState } from "react";
import type { DensityData } from "./api";
import type { GateKind, GateShape } from "./gates";

// Density plot with a multi-shape gating overlay. Canvas draws the density; an
// SVG on top draws/edits the gate. All shape params are in DISPLAY coordinates.
// The in-progress gate lives entirely in `shape` (single source of truth) to
// avoid state desync.

const PAD = { left: 48, right: 12, top: 12, bottom: 40 };

function viridis(t: number): string {
  const stops: [number, [number, number, number]][] = [
    [0.0, [68, 1, 84]], [0.25, [59, 82, 139]], [0.5, [33, 145, 140]],
    [0.75, [94, 201, 98]], [1.0, [253, 231, 37]],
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

type DragState =
  | { kind: "rect"; corner: "min" | "max" }
  | { kind: "ellipse" }           // dragging the radius handle
  | { kind: "poly"; idx: number } // dragging vertex idx
  | { kind: "quad" }
  | { kind: "move"; lastX: number; lastY: number } // move whole shape
  | null;

export function GatePlot({
  data,
  tool,
  shape,
  editing,
  transform,
  xChannel,
  yChannel,
  width = 320,
  height = 300,
  onShapeChange,
  onFinish,
}: {
  data: DensityData;
  tool: GateKind;
  shape: GateShape | null;
  editing: boolean;
  transform: string;
  xChannel: string;
  yChannel: string;
  width?: number;
  height?: number;
  onShapeChange: (s: GateShape) => void;
  onFinish: () => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [drag, setDrag] = useState<DragState>(null);

  const plotW = width - PAD.left - PAD.right;
  const plotH = height - PAD.top - PAD.bottom;
  const toPx = (dx: number, dy: number) => ({
    px: PAD.left + ((dx - data.x_min) / (data.x_max - data.x_min || 1)) * plotW,
    py: PAD.top + (1 - (dy - data.y_min) / (data.y_max - data.y_min || 1)) * plotH,
  });
  const toData = (px: number, py: number) => ({
    x: data.x_min + ((px - PAD.left) / plotW) * (data.x_max - data.x_min),
    y: data.y_min + (1 - (py - PAD.top) / plotH) * (data.y_max - data.y_min),
  });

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
    const nx = ny ? data.counts[0].length : 0;
    if (nx && ny) {
      let maxc = 0;
      for (const row of data.counts) for (const c of row) if (c > maxc) maxc = c;
      if (maxc > 0) {
        const logMax = Math.log1p(maxc);
        const cw = plotW / nx;
        const ch = plotH / ny;
        for (let yi = 0; yi < ny; yi++)
          for (let xi = 0; xi < nx; xi++) {
            const c = data.counts[yi][xi];
            if (!c) continue;
            ctx.fillStyle = viridis(Math.log1p(c) / logMax);
            ctx.fillRect(PAD.left + xi * cw, PAD.top + (ny - 1 - yi) * ch, Math.ceil(cw), Math.ceil(ch));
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

  function local(e: React.MouseEvent) {
    const r = (e.currentTarget as SVGElement).getBoundingClientRect();
    return { px: e.clientX - r.left, py: e.clientY - r.top };
  }
  function inPlot(px: number, py: number) {
    return px >= PAD.left && px <= PAD.left + plotW && py >= PAD.top && py <= PAD.top + plotH;
  }

  const base = { x: xChannel, y: yChannel, transform };

  // Start drawing a new shape on empty-area mousedown (rect/ellipse/quadrant).
  function onDown(e: React.MouseEvent) {
    if (!editing || drag) return;
    const { px, py } = local(e);
    if (!inPlot(px, py)) return;
    const d = toData(px, py);
    if (tool === "rectangle") {
      onShapeChange({ ...base, kind: "rectangle", x_min: d.x, x_max: d.x, y_min: d.y, y_max: d.y });
      setDrag({ kind: "rect", corner: "max" });
    } else if (tool === "ellipse") {
      onShapeChange({ ...base, kind: "ellipse", cx: d.x, cy: d.y, rx: 0, ry: 0, angle: 0 });
      setDrag({ kind: "ellipse" });
    } else if (tool === "quadrant") {
      onShapeChange({ ...base, kind: "quadrant", x_split: d.x, y_split: d.y, quadrant: "UR" });
      onFinish();
    }
  }

  function translate(s: GateShape, dx: number, dy: number): GateShape {
    if (s.kind === "rectangle")
      return { ...s, x_min: (s.x_min ?? 0) + dx, x_max: (s.x_max ?? 0) + dx, y_min: (s.y_min ?? 0) + dy, y_max: (s.y_max ?? 0) + dy };
    if (s.kind === "ellipse")
      return { ...s, cx: (s.cx ?? 0) + dx, cy: (s.cy ?? 0) + dy };
    if (s.kind === "quadrant")
      return { ...s, x_split: (s.x_split ?? 0) + dx, y_split: (s.y_split ?? 0) + dy };
    if (s.kind === "polygon")
      return { ...s, vertices: (s.vertices ?? []).map(([a, b]) => [a + dx, b + dy]) };
    return s;
  }

  function startMove(ev: React.MouseEvent, enabled: boolean) {
    if (!enabled) return;
    ev.stopPropagation();
    const { px, py } = local(ev);
    const d = toData(px, py);
    setDrag({ kind: "move", lastX: d.x, lastY: d.y });
  }

  function onMove(e: React.MouseEvent) {
    if (!editing || !drag || !shape) return;
    const { px, py } = local(e);
    const d = toData(px, py);
    if (drag.kind === "move") {
      onShapeChange(translate(shape, d.x - drag.lastX, d.y - drag.lastY));
      setDrag({ kind: "move", lastX: d.x, lastY: d.y });
      return;
    }
    if (drag.kind === "rect" && shape.kind === "rectangle") {
      if (drag.corner === "max") onShapeChange({ ...shape, x_max: d.x, y_max: d.y });
      else onShapeChange({ ...shape, x_min: d.x, y_min: d.y });
    } else if (drag.kind === "ellipse" && shape.kind === "ellipse") {
      onShapeChange({ ...shape, rx: Math.abs(d.x - (shape.cx ?? 0)), ry: Math.abs(d.y - (shape.cy ?? 0)) });
    } else if (drag.kind === "poly" && shape.kind === "polygon") {
      const verts = (shape.vertices ?? []).slice();
      verts[drag.idx] = [d.x, d.y];
      onShapeChange({ ...shape, vertices: verts });
    } else if (drag.kind === "quad" && shape.kind === "quadrant") {
      onShapeChange({ ...shape, x_split: d.x, y_split: d.y });
    }
  }

  function onUp() {
    // Finishing a freshly-drawn rect/ellipse; vertex/handle drags also settle
    // here and recompute stats (onFinish is idempotent for an existing shape).
    if (drag) onFinish();
    setDrag(null);
  }

  // Polygon: click to add a vertex; click the first (yellow) point or
  // double-click to close.
  function onClick(e: React.MouseEvent) {
    if (!editing || tool !== "polygon" || drag) return;
    const { px, py } = local(e);
    if (!inPlot(px, py)) return;
    const d = toData(px, py);
    const verts = shape?.kind === "polygon" ? (shape.vertices ?? []) : [];
    if (verts.length >= 3) {
      const first = toPx(verts[0][0], verts[0][1]);
      if (Math.hypot(px - first.px, py - first.py) <= 12) {
        onFinish(); // close using the existing vertices
        return;
      }
    }
    onShapeChange({ ...base, kind: "polygon", vertices: [...verts, [d.x, d.y]] });
  }

  function onDouble() {
    if (!editing || tool !== "polygon") return;
    const verts = shape?.kind === "polygon" ? (shape.vertices ?? []) : [];
    if (verts.length >= 3) onFinish();
  }

  // --- render current shape --------------------------------------------
  const overlay: React.ReactNode[] = [];
  if (shape) {
    if (shape.kind === "polygon" && shape.vertices) {
      const pts = shape.vertices.map((v) => toPx(v[0], v[1]));
      const closedPoly = pts.length >= 3;
      overlay.push(
        <polygon key="poly" points={pts.map((p) => `${p.px},${p.py}`).join(" ")}
          fill={closedPoly ? "rgba(76,141,255,0.06)" : "none"} stroke="#4c8dff" strokeWidth={1.5}
          style={{ cursor: editing && closedPoly ? "move" : "default" }}
          onMouseDown={(ev) => startMove(ev, editing && closedPoly)} />
      );
      if (editing)
        pts.forEach((p, i) =>
          overlay.push(
            <circle key={`pv${i}`} cx={p.px} cy={p.py} r={i === 0 ? 6 : 4}
              fill={i === 0 ? "#ffd166" : "#4c8dff"} stroke="white" strokeWidth={1}
              style={{ cursor: "grab" }}
              onMouseDown={(ev) => { ev.stopPropagation(); setDrag({ kind: "poly", idx: i }); }} />
          )
        );
    } else if (shape.kind === "rectangle") {
      const a = toPx(shape.x_min ?? 0, shape.y_min ?? 0);
      const b = toPx(shape.x_max ?? 0, shape.y_max ?? 0);
      overlay.push(
        <rect key="rect" x={Math.min(a.px, b.px)} y={Math.min(a.py, b.py)}
          width={Math.abs(b.px - a.px)} height={Math.abs(b.py - a.py)}
          fill="rgba(76,141,255,0.06)" stroke="#4c8dff" strokeWidth={1.5}
          style={{ cursor: editing ? "move" : "default" }}
          onMouseDown={(ev) => startMove(ev, editing)} />
      );
      if (editing) {
        overlay.push(
          <circle key="rmin" cx={a.px} cy={a.py} r={5} fill="#4c8dff" stroke="white"
            style={{ cursor: "nwse-resize" }}
            onMouseDown={(ev) => { ev.stopPropagation(); setDrag({ kind: "rect", corner: "min" }); }} />,
          <circle key="rmax" cx={b.px} cy={b.py} r={5} fill="#4c8dff" stroke="white"
            style={{ cursor: "nwse-resize" }}
            onMouseDown={(ev) => { ev.stopPropagation(); setDrag({ kind: "rect", corner: "max" }); }} />
        );
      }
    } else if (shape.kind === "ellipse") {
      const c = toPx(shape.cx ?? 0, shape.cy ?? 0);
      const edge = toPx((shape.cx ?? 0) + (shape.rx ?? 0), (shape.cy ?? 0) + (shape.ry ?? 0));
      overlay.push(
        <ellipse key="ell" cx={c.px} cy={c.py}
          rx={Math.abs(edge.px - c.px)} ry={Math.abs(edge.py - c.py)}
          fill="rgba(76,141,255,0.06)" stroke="#4c8dff" strokeWidth={1.5}
          style={{ cursor: editing ? "move" : "default" }}
          onMouseDown={(ev) => startMove(ev, editing)} />
      );
      if (editing)
        overlay.push(
          <circle key="eh" cx={edge.px} cy={edge.py} r={5} fill="#4c8dff" stroke="white"
            style={{ cursor: "nwse-resize" }}
            onMouseDown={(ev) => { ev.stopPropagation(); setDrag({ kind: "ellipse" }); }} />
        );
    } else if (shape.kind === "quadrant") {
      const c = toPx(shape.x_split ?? 0, shape.y_split ?? 0);
      overlay.push(
        <line key="qv" x1={c.px} y1={PAD.top} x2={c.px} y2={PAD.top + plotH} stroke="#4c8dff" strokeWidth={1.2} />,
        <line key="qh" x1={PAD.left} y1={c.py} x2={PAD.left + plotW} y2={c.py} stroke="#4c8dff" strokeWidth={1.2} />
      );
      if (editing)
        overlay.push(
          <circle key="qc" cx={c.px} cy={c.py} r={6} fill="#ffd166" stroke="white"
            style={{ cursor: "move" }}
            onMouseDown={(ev) => { ev.stopPropagation(); setDrag({ kind: "quad" }); }} />
        );
    }
  }

  return (
    <div className="gate-plot" style={{ position: "relative", width, height }}>
      <canvas ref={canvasRef} className="plot-canvas" />
      <svg className="gate-overlay" width={width} height={height}
        style={{ pointerEvents: editing ? "auto" : "none", cursor: editing ? "crosshair" : "default" }}
        onMouseDown={onDown} onMouseMove={onMove} onMouseUp={onUp} onMouseLeave={onUp}
        onClick={onClick} onDoubleClick={onDouble}>
        {overlay}
      </svg>
    </div>
  );
}
