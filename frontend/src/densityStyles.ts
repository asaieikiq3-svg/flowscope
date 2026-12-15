// Density plot rendering styles (FlowJo-like variations), shared by the plain
// plot canvas and the gating canvas. All styles draw the same 2-D histogram
// (counts[y][x]) into the plot rectangle.

import type { DensityData } from "./api";

export type DensityStyle = "pseudocolor" | "smooth" | "dot" | "contour" | "zebra";
export type Colormap = "viridis" | "jet" | "magma" | "hot" | "greys";

export const DENSITY_STYLES: { id: DensityStyle; label: string }[] = [
  { id: "pseudocolor", label: "Pseudocolor" },
  { id: "smooth", label: "Smoothed pseudocolor" },
  { id: "dot", label: "Dot plot" },
  { id: "contour", label: "Contour" },
  { id: "zebra", label: "Zebra (contour + outliers)" },
];
export const COLORMAPS: Colormap[] = ["viridis", "jet", "magma", "hot", "greys"];

type RGB = [number, number, number];
const STOPS: Record<Colormap, RGB[]> = {
  viridis: [[68, 1, 84], [59, 82, 139], [33, 145, 140], [94, 201, 98], [253, 231, 37]],
  // FlowJo-style rainbow: blue -> cyan -> green -> yellow -> red
  jet: [[0, 0, 200], [0, 170, 255], [0, 210, 60], [255, 230, 0], [230, 20, 0]],
  magma: [[20, 14, 54], [100, 26, 128], [182, 54, 121], [251, 136, 97], [252, 253, 191]],
  hot: [[80, 0, 0], [200, 30, 0], [255, 140, 0], [255, 220, 60], [255, 255, 230]],
  greys: [[70, 70, 70], [120, 120, 120], [170, 170, 170], [215, 215, 215], [255, 255, 255]],
};

export function cmapColor(name: Colormap, t: number): string {
  const s = STOPS[name] ?? STOPS.viridis;
  const x = Math.min(1, Math.max(0, t)) * (s.length - 1);
  const i = Math.min(s.length - 2, Math.floor(x));
  const f = x - i;
  const c = [0, 1, 2].map((k) => Math.round(s[i][k] + f * (s[i + 1][k] - s[i][k])));
  return `rgb(${c[0]},${c[1]},${c[2]})`;
}

// Separable Gaussian blur of a grid (sigma in bins).
function blur(grid: number[][], sigma: number): number[][] {
  const r = Math.max(1, Math.round(sigma * 3));
  const k: number[] = [];
  for (let i = -r; i <= r; i++) k.push(Math.exp(-0.5 * (i / sigma) ** 2));
  const ks = k.reduce((a, b) => a + b, 0);
  const ny = grid.length, nx = grid[0].length;
  const tmp = grid.map((row) =>
    row.map((_, x) => {
      let acc = 0;
      for (let j = -r; j <= r; j++) acc += (row[Math.min(nx - 1, Math.max(0, x + j))] ?? 0) * k[j + r];
      return acc / ks;
    })
  );
  return tmp.map((row, y) =>
    row.map((_, x) => {
      let acc = 0;
      for (let j = -r; j <= r; j++) acc += tmp[Math.min(ny - 1, Math.max(0, y + j))][x] * k[j + r];
      return acc / ks;
    })
  );
}

// Marching squares: line segments where `field` crosses `level`.
function isoSegments(field: number[][], level: number): [number, number, number, number][] {
  const out: [number, number, number, number][] = [];
  const ny = field.length, nx = field[0].length;
  const lerp = (a: number, b: number) => (level - a) / (b - a || 1e-12);
  for (let y = 0; y < ny - 1; y++) {
    for (let x = 0; x < nx - 1; x++) {
      const a = field[y][x], b = field[y][x + 1], c = field[y + 1][x + 1], d = field[y + 1][x];
      const idx = (a > level ? 1 : 0) | (b > level ? 2 : 0) | (c > level ? 4 : 0) | (d > level ? 8 : 0);
      if (idx === 0 || idx === 15) continue;
      // Edge midpoints (in cell coordinates, y up = row index).
      const e = [
        [x + lerp(a, b), y],          // bottom (a-b)
        [x + 1, y + lerp(b, c)],      // right  (b-c)
        [x + lerp(d, c), y + 1],      // top    (d-c)
        [x, y + lerp(a, d)],          // left   (a-d)
      ];
      const segs: Record<number, number[][]> = {
        1: [[3, 0]], 2: [[0, 1]], 3: [[3, 1]], 4: [[1, 2]], 5: [[3, 2], [0, 1]], 6: [[0, 2]], 7: [[3, 2]],
        8: [[2, 3]], 9: [[0, 2]], 10: [[0, 3], [1, 2]], 11: [[1, 2]], 12: [[1, 3]], 13: [[0, 1]], 14: [[0, 3]],
      };
      for (const [p, q] of segs[idx]) out.push([e[p][0], e[p][1], e[q][0], e[q][1]]);
    }
  }
  return out;
}

export function drawDensityStyled(
  ctx: CanvasRenderingContext2D,
  d: DensityData,
  left: number,
  top: number,
  plotW: number,
  plotH: number,
  style: DensityStyle = "pseudocolor",
  cmap: Colormap = "viridis"
): void {
  const ny = d.counts.length;
  const nx = ny ? d.counts[0].length : 0;
  if (!nx || !ny) return;
  let maxc = 0;
  for (const row of d.counts) for (const c of row) if (c > maxc) maxc = c;
  if (maxc === 0) return;
  const cw = plotW / nx;
  const ch = plotH / ny;
  // Cell (x, y in data rows, y=0 bottom) -> canvas pixels.
  const px = (x: number) => left + x * cw;
  const py = (y: number) => top + plotH - y * ch;

  if (style === "pseudocolor" || style === "smooth") {
    const grid = style === "smooth" ? blur(d.counts, 1.2) : d.counts;
    let m = 0;
    for (const row of grid) for (const c of row) if (c > m) m = c;
    const logMax = Math.log1p(m);
    const floor = style === "smooth" ? 0.15 : 0;   // hide the blur's faint halo
    for (let yi = 0; yi < ny; yi++)
      for (let xi = 0; xi < nx; xi++) {
        const c = grid[yi][xi];
        if (c <= floor) continue;
        ctx.fillStyle = cmapColor(cmap, Math.log1p(c) / logMax);
        ctx.fillRect(px(xi), py(yi + 1), Math.ceil(cw), Math.ceil(ch));
      }
    return;
  }

  if (style === "dot") {
    ctx.fillStyle = cmap === "greys" ? "#e6e8ec" : cmapColor(cmap, 0.75);
    const s = Math.max(1, Math.min(cw, ch));
    for (let yi = 0; yi < ny; yi++)
      for (let xi = 0; xi < nx; xi++)
        if (d.counts[yi][xi] > 0) ctx.fillRect(px(xi + 0.5) - s / 2, py(yi + 0.5) - s / 2, s, s);
    return;
  }

  // contour / zebra: iso-lines of the smoothed log density.
  const field = blur(d.counts.map((r) => r.map((c) => Math.log1p(c))), 1.5);
  let fm = 0;
  for (const row of field) for (const v of row) if (v > fm) fm = v;
  const levels = [0.12, 0.25, 0.38, 0.5, 0.62, 0.74, 0.86].map((f) => f * fm);
  if (style === "zebra") {
    // Outliers: events outside the lowest contour drawn as dots.
    ctx.fillStyle = "#9aa3b2";
    const s = Math.max(1, Math.min(cw, ch));
    for (let yi = 0; yi < ny; yi++)
      for (let xi = 0; xi < nx; xi++)
        if (d.counts[yi][xi] > 0 && field[yi][xi] < levels[0]) ctx.fillRect(px(xi + 0.5) - s / 2, py(yi + 0.5) - s / 2, s, s);
  }
  ctx.lineWidth = 1;
  levels.forEach((lv, i) => {
    ctx.strokeStyle = style === "zebra" ? "#e6e8ec" : cmapColor(cmap, (i + 1) / levels.length);
    ctx.beginPath();
    for (const [x1, y1, x2, y2] of isoSegments(field, lv)) {
      ctx.moveTo(px(x1 + 0.5), py(y1 + 0.5));
      ctx.lineTo(px(x2 + 0.5), py(y2 + 0.5));
    }
    ctx.stroke();
  });
}
