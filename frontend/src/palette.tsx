import { useEffect, useState } from "react";

// Figure colour palettes: presets + per-series custom colours, remembered in
// the browser (localStorage) per use ("overlay", "stats").

export const PRESETS: Record<string, string[]> = {
  "Wong (colour-blind safe)": ["#E69F00", "#56B4E9", "#009E73", "#F0E442", "#0072B2", "#D55E00", "#CC79A7", "#000000"],
  "Tableau 10": ["#4E79A7", "#F28E2B", "#E15759", "#76B7B2", "#59A14F", "#EDC948", "#B07AA1", "#FF9DA7", "#9C755F", "#BAB0AC"],
  "Nature (NPG)": ["#E64B35", "#4DBBD5", "#00A087", "#3C5488", "#F39B7F", "#8491B4", "#91D1C2", "#DC0000", "#7E6148"],
  "Set2 (pastel)": ["#66C2A5", "#FC8D62", "#8DA0CB", "#E78AC3", "#A6D854", "#FFD92F", "#E5C494", "#B3B3B3"],
  "Viridis": ["#440154", "#3B528B", "#21918C", "#5EC962", "#FDE725"],
  "Greys": ["#000000", "#555555", "#888888", "#AAAAAA", "#CCCCCC"],
  "Control grey + colours": ["#9E9E9E", "#E64B35", "#3C5488", "#00A087", "#F39B7F", "#8491B4"],
};
const DEFAULT = "Wong (colour-blind safe)";

export function usePalette(key: string): [string[], (c: string[]) => void] {
  const storageKey = `fs-palette-${key}`;
  const [colors, setColors] = useState<string[]>(() => {
    try {
      const v = JSON.parse(localStorage.getItem(storageKey) ?? "null");
      if (Array.isArray(v) && v.every((c) => typeof c === "string")) return v;
    } catch { /* ignore */ }
    return PRESETS[DEFAULT];
  });
  useEffect(() => {
    localStorage.setItem(storageKey, JSON.stringify(colors));
  }, [storageKey, colors]);
  return [colors, setColors];
}

export const colorAt = (colors: string[], i: number) => colors[i % Math.max(1, colors.length)] ?? "#888888";

// Expand the palette so every series has its own entry (needed before editing one).
export function colorsFor(colors: string[], n: number): string[] {
  return Array.from({ length: Math.max(n, 1) }, (_, i) => colorAt(colors, i));
}

// Preset picker + one colour swatch per series (click to change that colour).
export function PaletteEditor({
  colors,
  onChange,
  labels,
}: {
  colors: string[];
  onChange: (c: string[]) => void;
  labels: string[];        // current series, in order
}) {
  const current = colorsFor(colors, labels.length);
  const presetName = Object.entries(PRESETS).find(([, p]) => p.join() === colors.join())?.[0] ?? "";
  return (
    <div className="palette-editor">
      <span className="muted">Colours</span>
      <select value={presetName} onChange={(e) => e.target.value && onChange(PRESETS[e.target.value])}>
        <option value="">custom</option>
        {Object.keys(PRESETS).map((p) => <option key={p} value={p}>{p}</option>)}
      </select>
      {labels.map((l, i) => (
        <label key={`${l}-${i}`} className="color-swatch" title={`${l} — click to change`}>
          <input
            type="color"
            value={current[i]}
            onChange={(e) => {
              const next = colorsFor(colors, Math.max(labels.length, colors.length));
              next[i] = e.target.value;
              onChange(next);
            }}
          />
          <span>{l}</span>
        </label>
      ))}
    </div>
  );
}
