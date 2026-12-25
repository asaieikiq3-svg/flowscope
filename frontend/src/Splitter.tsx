import { useEffect, useRef, useState } from "react";

// Vertical drag handle between two columns. onDrag gets the horizontal
// mouse movement (px) since the last event. Double-click calls onReset.
export function Splitter({ onDrag, onReset, title }: { onDrag: (dx: number) => void; onReset?: () => void; title?: string }) {
  const last = useRef<number | null>(null);
  const [active, setActive] = useState(false);
  const cb = useRef(onDrag);
  cb.current = onDrag;
  useEffect(() => {
    const move = (e: MouseEvent) => {
      if (last.current === null) return;
      cb.current(e.clientX - last.current);
      last.current = e.clientX;
    };
    const up = () => { last.current = null; setActive(false); document.body.classList.remove("resizing"); };
    window.addEventListener("mousemove", move);
    window.addEventListener("mouseup", up);
    return () => { window.removeEventListener("mousemove", move); window.removeEventListener("mouseup", up); };
  }, []);
  return (
    <div
      className={active ? "splitter active" : "splitter"}
      title={title}
      onMouseDown={(e) => { e.preventDefault(); last.current = e.clientX; setActive(true); document.body.classList.add("resizing"); }}
      onDoubleClick={onReset}
    />
  );
}

// Width state remembered in the browser, clamped to [min, max].
export function useStoredWidth(key: string, initial: number, min: number, max: () => number): [number, (dx: number) => void, () => void] {
  const [w, setW] = useState<number>(() => Number(localStorage.getItem(key)) || initial);
  useEffect(() => { localStorage.setItem(key, String(Math.round(w))); }, [key, w]);
  const drag = (dx: number) => setW((cur) => Math.min(max(), Math.max(min, cur + dx)));
  return [w, drag, () => setW(initial)];
}
