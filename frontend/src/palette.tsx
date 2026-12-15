import { useEffect, useRef, useState } from "react";
import { T } from "./i18n";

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

// Colour panel: a grid of ready-made colours, recently used colours (shared
// by every graph, remembered in the browser), a hex field and the system picker.
const GRID: string[][] = [
  ["#000000", "#404040", "#7F7F7F", "#A6A6A6", "#D9D9D9", "#FFFFFF"],
  ["#E64B35", "#D55E00", "#F39B7F", "#E69F00", "#F0E442", "#FFD92F"],
  ["#00A087", "#009E73", "#59A14F", "#A6D854", "#91D1C2", "#66C2A5"],
  ["#3C5488", "#0072B2", "#4E79A7", "#56B4E9", "#4DBBD5", "#8DA0CB"],
  ["#7E6148", "#9C755F", "#B07AA1", "#CC79A7", "#E78AC3", "#FF9DA7"],
  ["#8B0000", "#B22222", "#1F3A93", "#2E8B57", "#6A3D9A", "#B15928"],
];
const RECENT_KEY = "fs-recent-colors";
const MAX_RECENT = 12;

function loadRecent(): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(RECENT_KEY) ?? "[]");
    return Array.isArray(v) ? v.filter((c) => typeof c === "string") : [];
  } catch {
    return [];
  }
}

export function pushRecent(c: string) {
  const v = [c.toUpperCase(), ...loadRecent().filter((x) => x.toUpperCase() !== c.toUpperCase())].slice(0, MAX_RECENT);
  localStorage.setItem(RECENT_KEY, JSON.stringify(v));
}

export function ColorButton({
  value,
  onChange,
  title,
}: {
  value: string;
  onChange: (c: string) => void;
  title?: string;
}) {
  const [open, setOpen] = useState(false);
  const [hex, setHex] = useState(value);
  const [recent, setRecent] = useState<string[]>([]);
  const ref = useRef<HTMLSpanElement>(null);

  useEffect(() => { setHex(value); }, [value]);
  useEffect(() => {
    if (!open) return;
    setRecent(loadRecent());
    const onDown = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false); };
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    const t = window.setTimeout(() => document.addEventListener("mousedown", onDown), 0);
    document.addEventListener("keydown", onKey);
    return () => { window.clearTimeout(t); document.removeEventListener("mousedown", onDown); document.removeEventListener("keydown", onKey); };
  }, [open]);

  const pick = (c: string, close = true) => {
    onChange(c);
    pushRecent(c);
    setRecent(loadRecent());
    if (close) setOpen(false);
  };
  const Sw = ({ c }: { c: string }) => (
    <button
      className={c.toUpperCase() === value.toUpperCase() ? "cp-cell sel" : "cp-cell"}
      style={{ background: c }}
      title={c}
      onClick={() => pick(c)}
    />
  );

  return (
    <span ref={ref} className="color-button-wrap">
      <button className="color-button" style={{ background: value }} title={title ?? value} onClick={() => setOpen(!open)} />
      {open && (
        <div className="color-panel">
          {recent.length > 0 && (
            <>
              <div className="cp-head">{T("Recent")}</div>
              <div className="cp-row">{recent.map((c) => <Sw key={`r-${c}`} c={c} />)}</div>
            </>
          )}
          <div className="cp-head">{T("Colours")}</div>
          {GRID.map((row, i) => (
            <div key={i} className="cp-row">{row.map((c) => <Sw key={c} c={c} />)}</div>
          ))}
          <div className="cp-custom">
            <input
              className="cp-hex"
              value={hex}
              onChange={(e) => setHex(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter" && /^#[0-9a-f]{6}$/i.test(hex)) pick(hex); }}
              title={T("Hex colour, e.g. #E64B35 (Enter)")}
            />
            <label className="cp-more" title={T("System colour picker")}>
              ⋯
              <input type="color" value={/^#[0-9a-f]{6}$/i.test(value) ? value : "#888888"}
                onChange={(e) => onChange(e.target.value)}
                onBlur={(e) => pushRecent(e.target.value)} />
            </label>
          </div>
        </div>
      )}
    </span>
  );
}

// Preset picker + one colour button per series (click to open the colour panel).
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
      <span className="muted">{T("Colours")}</span>
      <select value={presetName} onChange={(e) => e.target.value && onChange(PRESETS[e.target.value])}>
        <option value="">{T("custom")}</option>
        {Object.keys(PRESETS).map((p) => <option key={p} value={p}>{p}</option>)}
      </select>
      {labels.map((l, i) => (
        <span key={`${l}-${i}`} className="color-swatch">
          <ColorButton
            value={current[i]}
            title={`${l} — click to change`}
            onChange={(c) => {
              const next = colorsFor(colors, Math.max(labels.length, colors.length));
              next[i] = c;
              onChange(next);
            }}
          />
          <span>{l}</span>
        </span>
      ))}
    </div>
  );
}
