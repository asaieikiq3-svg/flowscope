import { useEffect, useState } from "react";
import { api, type DetectorInfo } from "./api";

// Two-step channel picker: detector dropdown (shows "marker (fluor)"), then
// A/H/W as buttons. Returns the raw channel name (e.g. "VL1-A") via onChange.
export function ChannelPicker({
  sampleId,
  label,
  value,
  onChange,
}: {
  sampleId: string;
  label: string;
  value: string | null;
  onChange: (raw: string) => void;
}) {
  const [detectors, setDetectors] = useState<DetectorInfo[]>([]);

  useEffect(() => {
    let alive = true;
    // "*" = union over all samples (stats / overlay across panels).
    (sampleId === "*" ? api.allChannels() : api.channels(sampleId)).then((r) => {
      if (alive) setDetectors(r.detectors);
    }).catch(() => {});
    return () => {
      alive = false;
    };
  }, [sampleId]);

  if (detectors.length === 0) return <span className="muted">{label}…</span>;

  const [curDet, curParam] = splitRaw(value, detectors);
  const det = detectors.find((d) => d.detector === curDet) ?? detectors[0];

  return (
    <div className="channel-picker">
      <label className="muted">{label}</label>
      <select
        value={det.detector}
        onChange={(e) => {
          const nd = detectors.find((d) => d.detector === e.target.value)!;
          const p = nd.params[0] ?? "";
          onChange(p ? `${nd.detector}-${p}` : nd.detector);
        }}
      >
        {detectors.map((d) => (
          <option key={d.detector} value={d.detector}>
            {d.label}
          </option>
        ))}
      </select>
      {det.params.length > 1 && (
        <div className="param-buttons">
          {det.params.map((p) => (
            <button
              key={p}
              className={p === curParam ? "seg active" : "seg"}
              onClick={() => onChange(`${det.detector}-${p}`)}
            >
              {p}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function splitRaw(
  raw: string | null,
  detectors: DetectorInfo[]
): [string, string] {
  if (!raw) {
    const d = detectors[0];
    return [d?.detector ?? "", d?.params[0] ?? ""];
  }
  const m = raw.match(/^(.+)-([AHW])$/);
  if (m) return [m[1], m[2]];
  return [raw, ""];
}
