import { pc } from "./theme";
// Axis tick marks and labels, shared by all canvas renderers.
//
// Plot extents are in DISPLAY (transformed) units. For "linear" the display
// value is the raw value; for "log10" it is log10(raw), so a tick at display
// value n is labelled 10^n. logicle/asinh would need the inverse transform to
// place meaningful raw-value ticks, so they get no ticks for now.

export const PAD = { left: 48, right: 12, top: 12, bottom: 40 };

const SUP: Record<string, string> = {
  "-": "⁻", "0": "⁰", "1": "¹", "2": "²", "3": "³", "4": "⁴",
  "5": "⁵", "6": "⁶", "7": "⁷", "8": "⁸", "9": "⁹",
};
const superscript = (n: number) => String(n).split("").map((c) => SUP[c] ?? c).join("");

function formatLinear(v: number): string {
  const a = Math.abs(v);
  if (a >= 1e6) return `${+(v / 1e6).toFixed(1)}M`;
  if (a >= 1e3) return `${+(v / 1e3).toFixed(1)}k`;
  if (a >= 1 || a === 0) return `${+v.toFixed(1)}`;
  return v.toPrecision(2);
}

// ~5 "nice" ticks (1, 2, 5 x 10^k steps) covering [min, max].
function niceTicks(min: number, max: number, target = 5): number[] {
  const span = max - min;
  if (!(span > 0) || !isFinite(span)) return [];
  const raw = span / target;
  const mag = Math.pow(10, Math.floor(Math.log10(raw)));
  const step = [1, 2, 5, 10].map((m) => m * mag).find((s) => s >= raw) ?? 10 * mag;
  const out: number[] = [];
  for (let v = Math.ceil(min / step) * step; v <= max + step * 1e-9; v += step) {
    out.push(Math.abs(v) < step * 1e-9 ? 0 : v);
  }
  return out;
}

export interface Tick {
  pos: number;   // display-unit position
  label: string;
}

export function axisTicks(min: number, max: number, transform: string): Tick[] {
  if (!(max > min)) return [];
  if (transform === "log10") {
    const lo = Math.ceil(min);
    const hi = Math.floor(max);
    if (hi - lo > 12) return []; // absurd zoom-out; avoid clutter
    const out: Tick[] = [];
    for (let n = lo; n <= hi; n++) out.push({ pos: n, label: `10${superscript(n)}` });
    return out;
  }
  if (transform === "linear") {
    return niceTicks(min, max).map((v) => ({ pos: v, label: formatLinear(v) }));
  }
  return [];
}

// Draw ticks on the bottom (x) and, if given, the left (y) axis.
export function drawTicks(
  ctx: CanvasRenderingContext2D,
  opts: {
    width: number;
    height: number;
    transform: string;
    x: [number, number];
    y?: [number, number];   // omit for histograms (count axis)
  }
): void {
  const plotW = opts.width - PAD.left - PAD.right;
  const plotH = opts.height - PAD.top - PAD.bottom;
  const bottom = PAD.top + plotH;
  ctx.save();
  ctx.strokeStyle = pc().tickLine;
  ctx.fillStyle = pc().tick;
  ctx.lineWidth = 1;
  ctx.font = "10px Arial";

  const [x0, x1] = opts.x;
  ctx.textAlign = "center";
  ctx.textBaseline = "top";
  for (const t of axisTicks(x0, x1, opts.transform)) {
    const px = PAD.left + ((t.pos - x0) / (x1 - x0)) * plotW;
    ctx.beginPath();
    ctx.moveTo(px, bottom);
    ctx.lineTo(px, bottom + 4);
    ctx.stroke();
    ctx.fillText(t.label, px, bottom + 5);
  }

  if (opts.y) {
    const [y0, y1] = opts.y;
    ctx.textAlign = "right";
    ctx.textBaseline = "middle";
    for (const t of axisTicks(y0, y1, opts.transform)) {
      const py = PAD.top + (1 - (t.pos - y0) / (y1 - y0)) * plotH;
      ctx.beginPath();
      ctx.moveTo(PAD.left - 4, py);
      ctx.lineTo(PAD.left, py);
      ctx.stroke();
      ctx.fillText(t.label, PAD.left - 5, py);
    }
  }
  ctx.restore();
}
