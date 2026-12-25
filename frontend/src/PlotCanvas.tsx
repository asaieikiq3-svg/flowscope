import { useEffect, useRef } from "react";
import type { PlotData } from "./api";
import { drawTicks } from "./axes";
import { type Colormap, type DensityStyle, drawDensityStyled } from "./densityStyles";
import { pc, useThemeRev } from "./theme";

const PAD = { left: 48, right: 12, top: 12, bottom: 40 };

export function PlotCanvas({ data, width = 360, height = 320, transform = "", densityStyle = "pseudocolor", cmap = "viridis" }: {
  data: PlotData;
  densityStyle?: DensityStyle;
  cmap?: Colormap;
  width?: number;
  height?: number;
  transform?: string;   // used for axis ticks
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const themeRev = useThemeRev();

  useEffect(() => {
    const cv = ref.current;
    if (!cv) return;
    const ctx = cv.getContext("2d");
    if (!ctx) return;

    const dpr = window.devicePixelRatio || 1;
    cv.width = width * dpr;
    cv.height = height * dpr;
    cv.style.width = `${width}px`;
    cv.style.height = `${height}px`;
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, width, height);

    const plotW = width - PAD.left - PAD.right;
    const plotH = height - PAD.top - PAD.bottom;

    ctx.fillStyle = pc().bg;
    ctx.fillRect(PAD.left, PAD.top, plotW, plotH);

    if (data.kind === "density") {
      drawDensity(ctx, data, plotW, plotH);
    } else {
      drawHistogram(ctx, data, plotW, plotH);
    }

    // Axes frame + ticks + labels.
    ctx.strokeStyle = pc().frame;
    ctx.lineWidth = 1;
    ctx.strokeRect(PAD.left, PAD.top, plotW, plotH);
    drawTicks(ctx, {
      width, height, transform,
      x: [data.x_min, data.x_max],
      y: data.kind === "density" ? [data.y_min, data.y_max] : undefined,
    });
    ctx.fillStyle = pc().text;
    ctx.font = "12px Arial";
    ctx.textAlign = "center";
    const xlab = data.x_label;
    ctx.fillText(xlab, PAD.left + plotW / 2, height - 10);
    if (data.kind === "density") {
      ctx.save();
      ctx.translate(12, PAD.top + plotH / 2);
      ctx.rotate(-Math.PI / 2);
      ctx.fillText(data.y_label, 0, 0);
      ctx.restore();
    } else {
      ctx.save();
      ctx.translate(12, PAD.top + plotH / 2);
      ctx.rotate(-Math.PI / 2);
      ctx.fillText("Count", 0, 0);
      ctx.restore();
    }
  }, [data, width, height, transform, densityStyle, cmap, themeRev]);

  return <canvas ref={ref} className="plot-canvas" />;

  function drawDensity(
    ctx: CanvasRenderingContext2D,
    d: Extract<PlotData, { kind: "density" }>,
    plotW: number,
    plotH: number
  ) {
    drawDensityStyled(ctx, d, PAD.left, PAD.top, plotW, plotH, densityStyle, cmap);
  }

  function drawHistogram(
    ctx: CanvasRenderingContext2D,
    d: Extract<PlotData, { kind: "histogram" }>,
    plotW: number,
    plotH: number
  ) {
    const n = d.counts.length;
    if (n === 0) return;
    const maxc = Math.max(...d.counts);
    if (maxc === 0) return;
    const bw = plotW / n;
    ctx.fillStyle = pc().hist;
    for (let i = 0; i < n; i++) {
      const h = (d.counts[i] / maxc) * plotH;
      ctx.fillRect(PAD.left + i * bw, PAD.top + plotH - h, Math.ceil(bw), h);
    }
  }
}
