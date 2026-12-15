import { useEffect, useState } from "react";
import { api, type DetectorInfo } from "./api";
import { T } from "./i18n";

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

  const [err, setErr] = useState("");

  useEffect(() => {
    let alive = true;
    setErr("");
    // "*" = union over all samples (stats / overlay across panels). If that
    // endpoint is unavailable, fall back to the first sample's channels.
    const load = async () => {
      if (sampleId !== "*") return api.channels(sampleId);
      try {
        return await api.allChannels();
      } catch {
        const list = await api.samples();
        if (!list.length) throw new Error("no samples loaded");
        return api.channels(list[0].id);
      }
    };
    load()
      .then((r) => { if (alive) setDetectors(r.detectors); })
      .catch((e) => { if (alive) setErr((e as Error).message); });
    return () => {
      alive = false;
    };
  }, [sampleId]);

  // No channel chosen yet: report the one the dropdown shows, so the caller
  // never displays a channel that is not actually selected.
  useEffect(() => {
    if (value || detectors.length === 0) return;
    const d = detectors.find((x) => !/^(FSC|SSC|time)/i.test(x.detector)) ?? detectors[0];
    const p = d.params.includes("A") ? "A" : d.params[0] ?? "";
    onChange(p ? `${d.detector}-${p}` : d.detector);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value, detectors]);

  if (err) return <span className="muted" title={err}>{label}: channels unavailable ({err})</span>;
  if (detectors.length === 0) return <span className="muted">{label}…</span>;

  const [curDet, curParam] = splitRaw(value, detectors);
  // The value may be a channel this list does not have (e.g. other panel).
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
            {T(d.label)}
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
