import { useState } from "react";
import { getLang, T } from "./i18n";
import { MANUAL_EN, MANUAL_JA } from "./manual";

// In-app user manual (❓ Help). Collapsible sections; follows the UI language.
export function HelpPanel({ onClose }: { onClose: () => void }) {
  const manual = getLang() === "ja" ? MANUAL_JA : MANUAL_EN;
  const [open, setOpen] = useState<number | null>(0);
  return (
    <div className="help-panel">
      <div className="fb-head">
        <b>❓ {T("How to use FlowScope")}</b>
        <button className="icon-btn" title={T("Close")} onClick={onClose}>✕</button>
      </div>
      {manual.map(([title, lines], i) => (
        <div key={title} className={open === i ? "help-sec open" : "help-sec"}>
          <button className="st-head" onClick={() => setOpen(open === i ? null : i)}>
            <span className="st-title">{title}</span>
            <span className="st-twisty">{open === i ? "▾" : "▸"}</span>
          </button>
          {open === i && (
            <div className="help-body">
              {lines.map((l, k) => (l.startsWith("- ") ? <li key={k}>{l.slice(2)}</li> : <p key={k}>{l}</p>))}
            </div>
          )}
        </div>
      ))}
    </div>
  );
}
