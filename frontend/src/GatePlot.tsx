import { useEffect, useRef, useState } from "react";
import type { DensityData } from "./api";
import type { GateKind, GateShape } from "./gates";
import { drawTicks } from "./axes";

// Density plot with a multi-shape gating overlay. Canvas draws the density; an
// SVG on top draws/edits the gate. All shape params are in DISPLAY coordinates.
//
// Interaction rules:
// - While a polygon is being drawn (not completed), clicks only add vertices.
//   It closes only via the first (yellow) vertex or a double-click.
// - Once a gate is completed: drag a handle to resize/reshape, drag the body to
//   move the whole shape.
// - All mouse coordinates are measured against the SVG element (svgRef), never
//   against the element under the cursor, so moves never jump.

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
  | { kind: "ellipse" }
  | { kind: "poly"; idx: number }
  | { kind: "quad" }
  | { kind: "move"; lastX: number; lastY: number }
  | null;

export function GatePlot({
  data,
  tool,
  shape,
  editing,
  completed,
  transform,
  xChannel,
  yChannel,
  label,
  width = 320,
  height = 300,
  onShapeChange,
  onFinish,
}: {
  data: DensityData;
  tool: GateKind;
  shape: GateShape | null;
  editing: boolean;
  completed: boolean;          // has the current gate been closed/finished?
  transform: string;
  xChannel: string;
  yChannel: string;
  label?: string;              // e.g. "Gate 1  42.3%", drawn next to the gate
  width?: number;
  height?: number;
  onShapeChange: (s: GateShape) => void;
  onFinish: () => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const [drag, setDrag] = useState<DragState>(null);
  // Set when a drag actually moved, so the click that follows mouseup is ignored.
  const movedRef = useRef(false);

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
    drawTicks(ctx, { width, height, transform, x: [data.x_min, data.x_max], y: [data.y_min, data.y_max] });
    ctx.fillStyle = "#c7ccd6";
    ctx.font = "12px Arial";
    ctx.textAlign = "center";
    ctx.fillText(data.x_label, PAD.left + plotW / 2, height - 10);
    ctx.save();
    ctx.translate(12, PAD.top + plotH / 2);
    ctx.rotate(-Math.PI / 2);
    ctx.fillText(data.y_label, 0, 0);
    ctx.restore();
  }, [data, width, height, plotW, plotH, transform]);

  // Mouse position relative to the SVG (not to whatever element was hit).
  function local(e: React.MouseEvent) {
    const r = svgRef.current!.getBoundingClientRect();
    return { px: e.clientX - r.left, py: e.clientY - r.top };
  }
  function inPlot(px: number, py: number) {
    return px >= PAD.left && px <= PAD.left + plotW && py >= PAD.top && py <= PAD.top + plotH;
  }

  const base = { x: xChannel, y: yChannel, transform };
  const polyDrawing = tool === "polygon" && !completed;

  function translate(s: GateShape, dx: number, dy: number): GateShape {
    if (s.kind === "rectangle")
      return { ...s, x_min: (s.x_min ?? 0) + dx, x_max: (s.x_max ?? 0) + dx, y_min: (s.y_min ?? 0) + dy, y_max: (s.y_max ?? 0) + dy };
    if (s.kind === "ellipse") return { ...s, cx: (s.cx ?? 0) + dx, cy: (s.cy ?? 0) + dy };
    if (s.kind === "quadrant") return { ...s, x_split: (s.x_split ?? 0) + dx, y_split: (s.y_split ?? 0) + dy };
    if (s.kind === "polygon") return { ...s, vertices: (s.vertices ?? []).map(([a, b]) => [a + dx, b + dy]) };
    return s;
  }

  function startDrag(ev: React.MouseEvent, state: DragState) {
    ev.stopPropagation();
    movedRef.current = false;
    setDrag(state);
  }

  function startMove(ev: React.MouseEvent) {
    if (!editing || !completed) return; // move only finished gates
    const { px, py } = local(ev);
    const d = toData(px, py);
    startDrag(ev, { kind: "move", lastX: d.x, lastY: d.y });
  }

  // Start a new rect/ellipse/quadrant on mousedown in empty plot area.
  function onDown(e: React.MouseEvent) {
    if (!editing || drag || tool === "polygon") return;
    const { px, py } = local(e);
    if (!inPlot(px, py)) return;
    const d = toData(px, py);
    movedRef.current = false;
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

  function onMove(e: React.MouseEvent) {
    if (!editing || !drag || !shape) return;
    movedRef.current = true;
    const { px, py } = local(e);
    const d = toData(px, py);
    if (drag.kind === "move") {
      onShapeChange(translate(shape, d.x - drag.lastX, d.y - drag.lastY));
      setDrag({ kind: "move", lastX: d.x, lastY: d.y });
    } else if (drag.kind === "rect" && shape.kind === "rectangle") {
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
    if (!drag) return;
    const wasPolyVertexWhileDrawing = drag.kind === "poly" && polyDrawing;
    setDrag(null);
    if (shape?.kind === "rectangle") {
      // Normalise so min <= max on both axes (a top-left -> bottom-right drag
      // otherwise yields y_min > y_max and selects nothing).
      onShapeChange({
        ...shape,
        x_min: Math.min(shape.x_min ?? 0, shape.x_max ?? 0),
        x_max: Math.max(shape.x_min ?? 0, shape.x_max ?? 0),
        y_min: Math.min(shape.y_min ?? 0, shape.y_max ?? 0),
        y_max: Math.max(shape.y_min ?? 0, shape.y_max ?? 0),
      });
    }
    // Dragging a vertex of an unfinished polygon must not finish it.
    if (!wasPolyVertexWhileDrawing) onFinish();
  }

  // Polygon drawing: click adds a vertex; first (yellow) vertex or double-click closes.
  function onClick(e: React.MouseEvent) {
    if (movedRef.current) { movedRef.current = false; return; }
    if (!editing || !polyDrawing) return;
    const { px, py } = local(e);
    if (!inPlot(px, py)) return;
    const verts = shape?.kind === "polygon" ? (shape.vertices ?? []) : [];
    if (verts.length >= 3) {
      const first = toPx(verts[0][0], verts[0][1]);
      if (Math.hypot(px - first.px, py - first.py) <= 12) { onFinish(); return; }
    }
    const d = toData(px, py);
    onShapeChange({ ...base, kind: "polygon", vertices: [...verts, [d.x, d.y]] });
  }

  function onDouble() {
    if (!editing || !polyDrawing) return;
    const verts = shape?.kind === "polygon" ? (shape.vertices ?? []) : [];
    if (verts.length >= 3) onFinish();
  }

  // --- render ---------------------------------------------------------------
  const moveCursor = editing && completed ? "move" : "default";
  const overlay: React.ReactNode[] = [];
  if (shape) {
    if (shape.kind === "polygon" && shape.vertices) {
      const pts = shape.vertices.map((v) => toPx(v[0], v[1]));
      const ptsAttr = pts.map((p) => `${p.px},${p.py}`).join(" ");
      overlay.push(
        completed ? (
          <polygon key="poly" points={ptsAttr} fill="rgba(76,141,255,0.06)" stroke="#4c8dff"
            strokeWidth={1.5} style={{ cursor: moveCursor }} onMouseDown={startMove} />
        ) : (
          // Open path while drawing: never captures clicks.
          <polyline key="poly" points={ptsAttr} fill="none" stroke="#4c8dff" strokeWidth={1.5}
            style={{ pointerEvents: "none" }} />
        )
      );
      if (editing)
        pts.forEach((p, i) => {
          const isFirstWhileDrawing = i === 0 && !completed;
          overlay.push(
            <circle key={`pv${i}`} cx={p.px} cy={p.py} r={isFirstWhileDrawing ? 7 : 4}
              fill={isFirstWhileDrawing ? "#ffd166" : "#4c8dff"} stroke="white" strokeWidth={1}
              style={{ cursor: isFirstWhileDrawing ? "pointer" : "grab" }}
              onMouseDown={(ev) => {
                // While drawing, the yellow first vertex closes on click
                // (handled by onClick), so do not start a drag on it.
                if (isFirstWhileDrawing) return;
                startDrag(ev, { kind: "poly", idx: i });
              }} />
          );
        });
    } else if (shape.kind === "rectangle") {
      const a = toPx(shape.x_min ?? 0, shape.y_min ?? 0);
      const b = toPx(shape.x_max ?? 0, shape.y_max ?? 0);
      overlay.push(
        <rect key="rect" x={Math.min(a.px, b.px)} y={Math.min(a.py, b.py)}
          width={Math.abs(b.px - a.px)} height={Math.abs(b.py - a.py)}
          fill="rgba(76,141,255,0.06)" stroke="#4c8dff" strokeWidth={1.5}
          style={{ cursor: moveCursor }} onMouseDown={startMove} />
      );
      if (editing && completed)
        overlay.push(
          <circle key="rmin" cx={a.px} cy={a.py} r={5} fill="#4c8dff" stroke="white"
            style={{ cursor: "nwse-resize" }} onMouseDown={(ev) => startDrag(ev, { kind: "rect", corner: "min" })} />,
          <circle key="rmax" cx={b.px} cy={b.py} r={5} fill="#4c8dff" stroke="white"
            style={{ cursor: "nwse-resize" }} onMouseDown={(ev) => startDrag(ev, { kind: "rect", corner: "max" })} />
        );
    } else if (shape.kind === "ellipse") {
      const c = toPx(shape.cx ?? 0, shape.cy ?? 0);
      const edge = toPx((shape.cx ?? 0) + (shape.rx ?? 0), (shape.cy ?? 0) + (shape.ry ?? 0));
      overlay.push(
        <ellipse key="ell" cx={c.px} cy={c.py}
          rx={Math.abs(edge.px - c.px)} ry={Math.abs(edge.py - c.py)}
          fill="rgba(76,141,255,0.06)" stroke="#4c8dff" strokeWidth={1.5}
          style={{ cursor: moveCursor }} onMouseDown={startMove} />
      );
      if (editing && completed)
        overlay.push(
          <circle key="eh" cx={edge.px} cy={edge.py} r={5} fill="#4c8dff" stroke="white"
            style={{ cursor: "nwse-resize" }} onMouseDown={(ev) => startDrag(ev, { kind: "ellipse" })} />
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
            style={{ cursor: "move" }} onMouseDown={(ev) => startDrag(ev, { kind: "quad" })} />
        );
    }
  }

  // Gate name (+ %) next to the finished gate.
  const anchor = completed && label && shape ? labelAnchor(shape) : null;
  if (anchor) {
    const x = Math.min(PAD.left + plotW - 4, Math.max(PAD.left + 4, anchor.x));
    const y = Math.min(PAD.top + plotH - 4, Math.max(PAD.top + 12, anchor.y));
    overlay.push(
      <text key="label" x={x} y={y} textAnchor={anchor.anchor} className="gate-label">{label}</text>
    );
  }

  function labelAnchor(s: GateShape): { x: number; y: number; anchor: "start" | "middle" } | null {
    if (s.kind === "polygon" && s.vertices?.length) {
      const top = s.vertices.map((v) => toPx(v[0], v[1])).reduce((a, b) => (b.py < a.py ? b : a));
      return { x: top.px, y: top.py - 6, anchor: "middle" };
    }
    if (s.kind === "rectangle") {
      const a = toPx(s.x_min ?? 0, s.y_min ?? 0);
      const b = toPx(s.x_max ?? 0, s.y_max ?? 0);
      return { x: Math.min(a.px, b.px) + 2, y: Math.min(a.py, b.py) - 4, anchor: "start" };
    }
    if (s.kind === "ellipse") {
      const c = toPx(s.cx ?? 0, s.cy ?? 0);
      const e = toPx((s.cx ?? 0) + (s.rx ?? 0), (s.cy ?? 0) + (s.ry ?? 0));
      return { x: c.px, y: c.py - Math.abs(e.py - c.py) - 4, anchor: "middle" };
    }
    if (s.kind === "quadrant") {
      const c = toPx(s.x_split ?? 0, s.y_split ?? 0);
      return { x: c.px + 6, y: c.py - 6, anchor: "start" };
    }
    return null;
  }

  return (
    <div className="gate-plot" style={{ position: "relative", width, height }}>
      <canvas ref={canvasRef} className="plot-canvas" />
      <svg ref={svgRef} className="gate-overlay" width={width} height={height}
        style={{ pointerEvents: editing ? "auto" : "none", cursor: editing ? "crosshair" : "default" }}
        onMouseDown={onDown} onMouseMove={onMove} onMouseUp={onUp} onMouseLeave={onUp}
        onClick={onClick} onDoubleClick={onDouble}>
        {overlay}
      </svg>
    </div>
  );
}
