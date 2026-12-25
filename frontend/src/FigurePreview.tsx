import { type ReactNode, useEffect, useRef, useState } from "react";
import { T } from "./i18n";

// Shows the figure exactly as it is exported (SVG rendered by the backend
// with matplotlib), plus transparent hit areas on top:
// - points: hover -> info strip BELOW the figure (never covers the cursor),
//   click -> onPointClick
// - axis titles: click -> edit the label
// - value-axis tick area: click -> set the range
// - double-click anywhere on the plot area -> style menu

export interface PreviewPoint {
  sample_ids: string[];
  x: number;      // SVG points (origin top-left)
  y: number;
  group?: string;
  value?: number;
}
export interface PreviewData {
  svg: string;
  width: number;   // pt
  height: number;  // pt
  points: PreviewPoint[];
  axes: { x0: number; x1: number; y0: number; y1: number };
}

type Axis = "left" | "bottom";

export function FigurePreview({
  data,
  scale,
  activeIds,
  onPointClick,
  describe,
  onLabelClick,
  onRangeClick,
  rangeAxis,
  onDoubleClick,
  busy,
}: {
  data: PreviewData;
  scale?: number;                                   // screen px per pt (default: fit the width)
  activeIds?: string[];
  onPointClick?: (p: PreviewPoint) => void;
  describe?: (p: PreviewPoint) => ReactNode;        // info strip content
  onLabelClick?: (axis: Axis) => void;
  onRangeClick?: () => void;
  rangeAxis?: Axis;                                 // which axis carries the values
  onDoubleClick?: () => void;
  busy?: boolean;
}) {
  const [hover, setHover] = useState<PreviewPoint | null>(null);
  // Fit the available width (wider panel = bigger figure).
  const boxRef = useRef<HTMLDivElement>(null);
  const [boxW, setBoxW] = useState(480);
  useEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const ro = new ResizeObserver((es) => setBoxW(es[0].contentRect.width));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const k = scale ?? Math.max(1, Math.min(3.5, (boxW - 4) / data.width));
  const W = data.width * k;
  const H = data.height * k;
  const s = (v: number) => v * k;
  const ax = data.axes;
  // Render the SVG at the screen size (matplotlib writes width/height in pt).
  const svg = data.svg
    .replace(/<svg([^>]*?)\swidth="[^"]*"/, `<svg$1 width="${W}px"`)
    .replace(/<svg([^>]*?)\sheight="[^"]*"/, `<svg$1 height="${H}px"`);
  const TICK = 20;   // pt next to the axis holding the tick labels

  return (
    <div ref={boxRef} className={busy ? "fig-preview stale" : "fig-preview"}>
      <div className="fig-stage" style={{ width: W, height: H }} onDoubleClick={onDoubleClick}
        title={onDoubleClick ? T("Double-click: graph style") : undefined}>
        <div className="fig-svg" dangerouslySetInnerHTML={{ __html: svg }} />
        {/* value-axis range (tick labels) */}
        {onRangeClick && rangeAxis === "left" && (
          <div className="fig-hit range" style={{ left: s(ax.x0 - TICK), top: s(ax.y0), width: s(TICK), height: s(ax.y1 - ax.y0) }}
            title={T("Click to set the axis range")} onClick={onRangeClick} />
        )}
        {onRangeClick && rangeAxis === "bottom" && (
          <div className="fig-hit range" style={{ left: s(ax.x0), top: s(ax.y1), width: s(ax.x1 - ax.x0), height: s(TICK * 0.7) }}
            title={T("Click to set the axis range")} onClick={onRangeClick} />
        )}
        {/* axis titles */}
        {onLabelClick && (
          <>
            <div className="fig-hit label" style={{ left: 0, top: s(ax.y0), width: Math.max(0, s(ax.x0 - TICK)), height: s(ax.y1 - ax.y0) }}
              title={T("Click to edit the axis label")} onClick={() => onLabelClick("left")} />
            <div className="fig-hit label" style={{ left: s(ax.x0), top: s(ax.y1 + TICK * 0.7), width: s(ax.x1 - ax.x0), height: Math.max(0, H - s(ax.y1 + TICK * 0.7)) }}
              title={T("Click to edit the axis label")} onClick={() => onLabelClick("bottom")} />
          </>
        )}
        {/* points */}
        {data.points.map((p, i) => {
          const active = !!activeIds && p.sample_ids.some((id) => activeIds.includes(id));
          return (
            <div
              key={i}
              className={active ? "fig-point active" : "fig-point"}
              style={{ left: s(p.x) - 7, top: s(p.y) - 7 }}
              onMouseEnter={() => setHover(p)}
              onMouseLeave={() => setHover((h) => (h === p ? null : h))}
              onClick={(e) => { e.stopPropagation(); onPointClick?.(p); }}
              onDoubleClick={(e) => e.stopPropagation()}
            />
          );
        })}
      </div>
      <div className="fig-info">
        {hover && describe ? describe(hover) : <span className="muted">{T("Hover a point for details · click it to open the sample · double-click the graph for style")}</span>}
      </div>
    </div>
  );
}

// Small inline editor for an axis label (empty = automatic label).
export function LabelEditor({
  value,
  auto,
  onApply,
  onClose,
}: {
  value: string | null;
  auto: string;
  onApply: (v: string | null) => void;
  onClose: () => void;
}) {
  const [v, setV] = useState(value ?? auto);
  return (
    <div className="mgr-row axis-range-editor" onKeyDown={(e) => { if (e.key === "Enter") onApply(v); if (e.key === "Escape") onClose(); }}>
      <span className="muted">{T("Axis label")}</span>
      <input className="small-input wide" value={v} onChange={(e) => setV(e.target.value)} autoFocus />
      <button className="seg active" onClick={() => onApply(v)}>{T("Apply")}</button>
      <button className="link-btn" onClick={() => onApply(null)}>{T("automatic")}</button>
      <button className="link-btn" onClick={onClose}>{T("cancel")}</button>
    </div>
  );
}
