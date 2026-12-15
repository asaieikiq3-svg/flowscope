import type { MouseEvent as ReactMouseEvent, ReactNode } from "react";
import { useEffect, useRef, useState } from "react";
import { T } from "./i18n";

// Wraps a plot (canvas + optional gate SVG) and adds:
// - mouse-wheel zoom around the cursor
// - drag to pan (only when not editing a gate; while editing, drags belong to
//   the gate)
// - double-click to reset the view (only when not editing)
// - clickable axis-label hot spots (onAxisClick: change channel)
// - clickable tick-label hot spots (onTickClick: type the axis range)
//
// The view is expressed in DISPLAY (transformed) units, the same space as the
// plot extents and the gates, so gates stay aligned when zooming.

export type Range = [number, number];
export interface View {
  x?: Range;
  y?: Range;
}

// Must match the padding used by PlotCanvas / GatePlot / HistogramGate.
export const PLOT_W = 320;
export const PLOT_H = 300;
export const PAD = { left: 48, right: 12, top: 12, bottom: 40 };
const INNER_W = PLOT_W - PAD.left - PAD.right;
const INNER_H = PLOT_H - PAD.top - PAD.bottom;

export function ZoomPanLayer({
  extent,
  zoomY,
  editing,
  onViewChange,
  onAxisClick,
  onTickClick,
  children,
}: {
  // Currently plotted extent (from the server response).
  extent: { x_min: number; x_max: number; y_min?: number; y_max?: number };
  zoomY: boolean;                   // false for histograms (count axis)
  editing: boolean;
  onViewChange: (v: View | null) => void;
  onAxisClick: (axis: "x" | "y") => void;
  onTickClick: (axis: "x" | "y") => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  // Pixel offset applied while panning, until the re-binned data arrives.
  const [offset, setOffset] = useState<{ dx: number; dy: number } | null>(null);
  const panRef = useRef<{ startX: number; startY: number } | null>(null);
  const extentRef = useRef(extent);
  extentRef.current = extent;
  const propsRef = useRef({ zoomY, onViewChange });
  propsRef.current = { zoomY, onViewChange };

  // New data (new extent) arrived: drop the temporary pan offset.
  const extentKey = `${extent.x_min},${extent.x_max},${extent.y_min},${extent.y_max}`;
  useEffect(() => {
    if (!panRef.current) setOffset(null);
  }, [extentKey]);

  // Wheel zoom. React's onWheel is passive (cannot preventDefault, so the page
  // would scroll), hence a native listener with { passive: false }.
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    function onWheel(e: WheelEvent) {
      const r = el!.getBoundingClientRect();
      const px = e.clientX - r.left;
      const py = e.clientY - r.top;
      if (px < PAD.left || px > PAD.left + INNER_W || py < PAD.top || py > PAD.top + INNER_H) return;
      e.preventDefault();
      const ex = extentRef.current;
      const { zoomY: zy, onViewChange: change } = propsRef.current;
      const factor = Math.exp(e.deltaY * 0.0015); // >1 zooms out, <1 zooms in
      const fx = (px - PAD.left) / INNER_W;
      const cx = ex.x_min + fx * (ex.x_max - ex.x_min);
      const next: View = {
        x: [cx - (cx - ex.x_min) * factor, cx + (ex.x_max - cx) * factor],
      };
      if (zy && ex.y_min !== undefined && ex.y_max !== undefined) {
        const fy = 1 - (py - PAD.top) / INNER_H;
        const cy = ex.y_min + fy * (ex.y_max - ex.y_min);
        next.y = [cy - (cy - ex.y_min) * factor, cy + (ex.y_max - cy) * factor];
      }
      change(next);
    }
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, []);

  function onMouseDown(e: ReactMouseEvent) {
    if (editing || e.button !== 0) return;
    const r = ref.current!.getBoundingClientRect();
    const px = e.clientX - r.left;
    const py = e.clientY - r.top;
    if (px < PAD.left || px > PAD.left + INNER_W || py < PAD.top || py > PAD.top + INNER_H) return;
    e.preventDefault();
    panRef.current = { startX: e.clientX, startY: e.clientY };
    setOffset({ dx: 0, dy: 0 });
  }

  // Window-level listeners so a pan continues even if the cursor leaves the
  // plot. Registered once; current props are read through propsRef.
  useEffect(() => {
    function onMove(e: MouseEvent) {
      const p = panRef.current;
      if (!p) return;
      const { zoomY: zy } = propsRef.current;
      setOffset({ dx: e.clientX - p.startX, dy: zy ? e.clientY - p.startY : 0 });
    }
    function onUp(e: MouseEvent) {
      const p = panRef.current;
      if (!p) return;
      panRef.current = null;
      const { zoomY: zy, onViewChange: change } = propsRef.current;
      const dx = e.clientX - p.startX;
      const dy = zy ? e.clientY - p.startY : 0;
      if (Math.abs(dx) < 2 && Math.abs(dy) < 2) {
        setOffset(null);
        return;
      }
      const ex = extentRef.current;
      const sx = ((ex.x_max - ex.x_min) * dx) / INNER_W;
      const next: View = { x: [ex.x_min - sx, ex.x_max - sx] };
      if (zy && ex.y_min !== undefined && ex.y_max !== undefined) {
        const sy = ((ex.y_max - ex.y_min) * dy) / INNER_H; // screen down = data down
        next.y = [ex.y_min + sy, ex.y_max + sy];
      }
      // Keep the visual offset until the new extent arrives (see effect above);
      // fall back to clearing it if the request fails or is slow.
      change(next);
      window.setTimeout(() => setOffset(null), 3000);
    }
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
    return () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
  }, []);

  return (
    <div
      ref={ref}
      className="zoom-layer"
      style={{ position: "relative", width: PLOT_W, height: PLOT_H, cursor: editing ? undefined : panRef.current ? "grabbing" : "grab" }}
      onMouseDown={onMouseDown}
      onDoubleClick={() => { if (!editing) onViewChange(null); }}
    >
      {/* Clip the panned image to the plot frame. */}
      <div style={{ position: "absolute", inset: 0, overflow: "hidden" }}>
        <div style={offset ? { transform: `translate(${offset.dx}px, ${offset.dy}px)` } : undefined}>
          {children}
        </div>
      </div>
      {/* Tick-label hot spots: click to type the axis range. */}
      <button
        className="axis-hotspot axis-ticks"
        title={T("Click to set the X range")}
        style={{ left: PAD.left, top: PAD.top + INNER_H + 1, width: INNER_W, height: 17 }}
        onMouseDown={(e) => e.stopPropagation()}
        onClick={() => onTickClick("x")}
      />
      {zoomY && (
        <button
          className="axis-hotspot axis-ticks"
          title={T("Click to set the Y range")}
          style={{ left: 25, top: PAD.top, width: PAD.left - 26, height: INNER_H }}
          onMouseDown={(e) => e.stopPropagation()}
          onClick={() => onTickClick("y")}
        />
      )}
      {/* Axis label hot spots (sit outside the plotting area). */}
      <button
        className="axis-hotspot axis-x"
        title={T("Click to change the X channel")}
        style={{ left: PAD.left, top: PAD.top + INNER_H + 18, width: INNER_W, height: PLOT_H - (PAD.top + INNER_H + 18) }}
        onMouseDown={(e) => e.stopPropagation()}
        onClick={() => onAxisClick("x")}
      />
      {zoomY && (
        <button
          className="axis-hotspot axis-y"
          title={T("Click to change the Y channel")}
          style={{ left: 0, top: PAD.top, width: 24, height: INNER_H }}
          onMouseDown={(e) => e.stopPropagation()}
          onClick={() => onAxisClick("y")}
        />
      )}
    </div>
  );
}
