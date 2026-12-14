import { useEffect, useRef } from "react";
import type { PlotData } from "./api";
import { drawTicks } from "./axes";

// A simple viridis-ish colormap (dark -> green -> yellow) for density.
function viridis(t: number): [number, number, number] {
  // t in [0,1]; piecewise gradient through a few control colors.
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
      return [
        Math.round(ca[0] + f * (cb[0] - ca[0])),
        Math.round(ca[1] + f * (cb[1] - ca[1])),
        Math.round(ca[2] + f * (cb[2] - ca[2])),
      ];
    }
  }
  return stops[stops.length - 1][1];
}

const PAD = { left: 48, right: 12, top: 12, bottom: 40 };

export function PlotCanvas({ data, width = 360, height = 320, transform = "" }: {
  data: PlotData;
  width?: number;
  height?: number;
  transform?: string;   // used for axis ticks
}) {
  const ref = useRef<HTMLCanvasElement>(null);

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

    ctx.fillStyle = "#0b0d12";
    ctx.fillRect(PAD.left, PAD.top, plotW, plotH);

    if (data.kind === "density") {
      drawDensity(ctx, data, plotW, plotH);
    } else {
      drawHistogram(ctx, data, plotW, plotH);
    }

    // Axes frame + ticks + labels.
    ctx.strokeStyle = "#444a57";
    ctx.lineWidth = 1;
    ctx.strokeRect(PAD.left, PAD.top, plotW, plotH);
    drawTicks(ctx, {
      width, height, transform,
      x: [data.x_min, data.x_max],
      y: data.kind === "density" ? [data.y_min, data.y_max] : undefined,
    });
    ctx.fillStyle = "#c7ccd6";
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
  }, [data, width, height, transform]);

  return <canvas ref={ref} className="plot-canvas" />;

  function drawDensity(
    ctx: CanvasRenderingContext2D,
    d: Extract<PlotData, { kind: "density" }>,
    plotW: number,
    plotH: number
  ) {
    const ny = d.counts.length;
    const nx = ny > 0 ? d.counts[0].length : 0;
    if (nx === 0 || ny === 0) return;
    let maxc = 0;
    for (const row of d.counts) for (const c of row) if (c > maxc) maxc = c;
    if (maxc === 0) return;
    const cw = plotW / nx;
    const ch = plotH / ny;
    // Log scale makes sparse populations visible (standard for cytometry).
    const logMax = Math.log1p(maxc);
    for (let yi = 0; yi < ny; yi++) {
      for (let xi = 0; xi < nx; xi++) {
        const c = d.counts[yi][xi];
        if (c === 0) continue;
        const t = Math.log1p(c) / logMax;
        const [r, g, b] = viridis(t);
        ctx.fillStyle = `rgb(${r},${g},${b})`;
        // y axis is inverted on canvas (row 0 = bottom of data).
        const px = PAD.left + xi * cw;
        const py = PAD.top + (ny - 1 - yi) * ch;
        ctx.fillRect(px, py, Math.ceil(cw), Math.ceil(ch));
      }
    }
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
    ctx.fillStyle = "#4c8dff";
    for (let i = 0; i < n; i++) {
      const h = (d.counts[i] / maxc) * plotH;
      ctx.fillRect(PAD.left + i * bw, PAD.top + plotH - h, Math.ceil(bw), h);
    }
  }
}
