// ============================================================================
// Joke mode: "ウルトラAttune改😁👊💥"
//
// Pure fun, isolated in this file + funMode.css. It only changes the look of
// the UI (title, fonts, colours, wobbly buttons, emoji); analysis, numbers and
// exported figures are never affected.
//
// To switch it off for everybody, set FUN_MODE_AVAILABLE = false (the option
// disappears from ⚙ Settings). To remove it completely, delete funMode.ts and
// funMode.css and the lines marked "funMode" in App.tsx.
// ============================================================================

import "./funMode.css";

export const FUN_MODE_AVAILABLE = true;

export const NORMAL_NAME = "FlowScope";
export const ULTRA_NAME = "ウルトラAttune改😁👊💥";

const KEY = "fs-app-name";

export function isUltra(): boolean {
  return FUN_MODE_AVAILABLE && localStorage.getItem(KEY) === ULTRA_NAME;
}

export function setUltra(on: boolean): void {
  localStorage.setItem(KEY, on && FUN_MODE_AVAILABLE ? ULTRA_NAME : NORMAL_NAME);
  applyUltra();
}

// Toggle the body class that funMode.css keys on.
export function applyUltra(): void {
  document.body.classList.toggle("ultra", isUltra());
  document.title = isUltra() ? ULTRA_NAME : NORMAL_NAME;
}

export const appName = () => (isUltra() ? ULTRA_NAME : NORMAL_NAME);

// Title split into text and emoji: the rainbow (background-clip: text) must
// not touch the emoji, otherwise they are painted as flat gradient blobs.
export function appTitleParts(): { text: string; emoji: string } {
  if (!isUltra()) return { text: NORMAL_NAME, emoji: "" };
  return { text: "ウルトラAttune改", emoji: "😁👊💥" };
}

const SILLY = ["💥", "👊", "😁", "✨", "🔥", "💪", "🎉", "🚀"];

// Status messages get a random emoji in joke mode (and are left alone otherwise).
export function silly(msg: string): string {
  if (!isUltra() || !msg) return msg;
  return `${msg} ${SILLY[Math.floor(Math.random() * SILLY.length)]}`;
}
