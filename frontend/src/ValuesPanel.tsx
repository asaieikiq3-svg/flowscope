import { useEffect, useState } from "react";
import { api, type DetectorInfo, type SampleMeta } from "./api";
import { type Gate, resolveChain } from "./gates";
import { T } from "./i18n";

// Numbers only, no statistics: pick a gate and MFI channels, see one row per
// sample and download it as CSV. Every row says where the sample comes from
// (folder, Rep, group, subgroup, file path).

const BASE_COLS: [string, string][] = [
  ["sample", "Sample"], ["folder", "Folder"], ["rep", "Rep"], ["group", "Group"], ["subgroup", "Subgroup"],
  ["n_total", "Total"], ["n_parent", "Parent"], ["n_gate", "Gate"],
  ["percent_parent", "% parent"], ["percent_total", "% total"],
];

const fmt = (v: unknown) => {
  if (v == null || v === "") return "—";
  if (typeof v === "number") return Math.abs(v) >= 1e4 ? v.toExponential(3) : Number.isInteger(v) ? v.toLocaleString() : v.toFixed(2);
  return String(v);
};

export function ValuesPanel({ samples, gates }: { samples: SampleMeta[]; gates: Gate[] }) {
  const [gateId, setGateId] = useState("");
  const [dets, setDets] = useState<DetectorInfo[]>([]);
  const [channels, setChannels] = useState<string[]>([]);
  const [rows, setRows] = useState<Record<string, unknown>[]>([]);
  const [labels, setLabels] = useState<Record<string, string>>({});
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  useEffect(() => {
    api.allChannels().then((r) => setDets(r.detectors)).catch(() => {});
  }, [samples.length]);
  useEffect(() => {
    if (gateId && !gates.some((g) => g.id === gateId)) setGateId("");
  }, [gates, gateId]);

  const chain = gateId ? resolveChain(gates, gateId) : [];
  const key = JSON.stringify([chain, channels, samples.map((s) => `${s.id}:${s.group}:${s.subgroup}:${s.rep}`)]);
  useEffect(() => {
    let alive = true;
    const t = setTimeout(() => {
      setBusy(true);
      setErr("");
      api.values({ gate_chain: chain, channels })
        .then((r) => { if (alive) { setRows(r.rows); setLabels(r.channel_labels); } })
        .catch((e) => alive && setErr((e as Error).message))
        .finally(() => alive && setBusy(false));
    }, 250);
    return () => { alive = false; clearTimeout(t); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  const fluor = dets.filter((d) => !/^(FSC|SSC|time)/i.test(d.detector));
  const rawOf = (d: DetectorInfo) => (d.params.includes("A") ? `${d.detector}-A` : d.params[0] ? `${d.detector}-${d.params[0]}` : d.detector);
  const toggleCh = (c: string) => setChannels((p) => (p.includes(c) ? p.filter((x) => x !== c) : [...p, c]));

  const mfiCols: [string, string][] = channels.flatMap((c) => [
    [`${c} median`, `${labels[c] ?? c} median`] as [string, string],
    [`${c} geo_mean`, `${labels[c] ?? c} geo-mean`] as [string, string],
  ]);
  const cols = [...BASE_COLS, ...mfiCols];
  const q = query.toLowerCase();
  const shown = rows.filter((r) => !q || ["sample", "folder", "rep", "group", "subgroup"].some((k) => String(r[k] ?? "").toLowerCase().includes(q)));

  function csv() {
    const gate = gates.find((g) => g.id === gateId)?.name ?? "All events";
    const head = ["gate", ...cols.map(([, l]) => l), "file", "note"];
    const esc = (v: unknown) => {
      const s = v == null ? "" : String(v);
      return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const lines = [head.map(esc).join(",")].concat(
      shown.map((r) => [gate, ...cols.map(([k]) => r[k]), r.file, r.error ?? ""].map(esc).join(","))
    );
    // BOM so Excel opens Japanese folder names correctly.
    const blob = new Blob(["\ufeff" + lines.join("\r\n")], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `flowscope_values_${gate.replace(/[^\w-]+/g, "_")}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="values-panel">
      <div className="stats-controls">
        <span className="muted">{T("Population (gate)")}</span>
        <select value={gateId} onChange={(e) => setGateId(e.target.value)}>
          <option value="">{T("All events")}</option>
          {gates.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
        </select>
        <input type="text" className="small-input" placeholder={T("Search")} value={query} onChange={(e) => setQuery(e.target.value)} />
        <button className="seg active" onClick={csv} disabled={shown.length === 0}>⬇ CSV ({shown.length})</button>
        {busy && <span className="muted">{T("Computing…")}</span>}
      </div>
      <div className="stats-controls">
        <span className="muted">{T("MFI channels")}</span>
        <div className="group-chips">
          {fluor.map((d) => {
            const raw = rawOf(d);
            return (
              <button key={d.detector} className={channels.includes(raw) ? "chip" : "chip off"} onClick={() => toggleCh(raw)} title={raw}>
                {d.label}
              </button>
            );
          })}
        </div>
      </div>
      {err && <div className="banner error">Error: {err}</div>}
      <div className="mgr-table-wrap values-table">
        <table className="mgr-table">
          <thead><tr>{cols.map(([k, l]) => <th key={k}>{T(l)}</th>)}</tr></thead>
          <tbody>
            {shown.map((r) => (
              <tr key={String(r.sample_id)} title={String(r.file ?? "")}>
                {cols.map(([k]) => (
                  <td key={k} className={k === "sample" ? "sample-name" : undefined}>
                    {r.error && k === "n_total" ? <span className="muted">{String(r.error)}</span> : fmt(r[k])}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
