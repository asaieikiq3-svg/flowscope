// Light / dark mode. The CSS keys on body.light; canvases read their colours
// from pc() and redraw when the theme changes (useThemeRev in their deps).

import { useEffect, useState } from "react";

export type Theme = "dark" | "light";

export function getTheme(): Theme {
  return localStorage.getItem("fs-theme") === "light" ? "light" : "dark";
}

export function applyTheme(t: Theme = getTheme()) {
  document.body.classList.toggle("light", t === "light");
}

export function setTheme(t: Theme) {
  localStorage.setItem("fs-theme", t);
  applyTheme(t);
  window.dispatchEvent(new Event("fs-theme"));
}

// Plot canvas colours for the current theme.
export function pc() {
  const light = getTheme() === "light";
  return light
    ? { bg: "#ffffff", frame: "#9aa3b2", text: "#1f2430", tick: "#5b6474", tickLine: "#7b8494", hist: "#2f6fdf" }
    : { bg: "#0b0d12", frame: "#444a57", text: "#c7ccd6", tick: "#9aa3b2", tickLine: "#6b7280", hist: "#4c8dff" };
}

// Re-render hook: returns a number that changes when the theme changes.
export function useThemeRev(): number {
  const [n, setN] = useState(0);
  useEffect(() => {
    const on = () => setN((x) => x + 1);
    window.addEventListener("fs-theme", on);
    return () => window.removeEventListener("fs-theme", on);
  }, []);
  return n;
}
