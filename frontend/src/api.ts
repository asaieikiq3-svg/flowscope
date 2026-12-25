import type { PreviewData } from "./FigurePreview";
// Thin typed client for the FlowScope backend API.
// All calls go through the Vite proxy to http://127.0.0.1:8000 in dev.

export interface SampleMeta {
  id: string;
  name: string;
  origin: string | null;
  rep?: string | null;      // experiment (Rep); folders can share one
  group: string | null;
  subgroup: string | null;
  n_events: number;
  n_channels: number;
}

export interface DetectorInfo {
  detector: string;
  label: string;
  params: string[];
}

export interface ChannelsResponse {
  sample_id: string;
  detectors: DetectorInfo[];
}

async function jsonOrThrow<T>(res: Response): Promise<T> {
  if (!res.ok) {
    let detail = res.statusText;
    try {
      const body = await res.json();
      detail = body.detail ?? detail;
    } catch {
      /* ignore parse errors */
    }
    throw new Error(detail);
  }
  return res.json() as Promise<T>;
}

async function post<T>(url: string, body: unknown): Promise<T> {
  return jsonOrThrow(
    await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    })
  );
}

async function postBlob(url: string, body: unknown): Promise<Blob> {
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    let detail = res.statusText;
    try { detail = (await res.json()).detail ?? detail; } catch { /* ignore */ }
    throw new Error(detail);
  }
  return res.blob();
}

export interface OverlayRequest {
  series: { label: string; sample_ids: string[] }[];
  channel: string;
  transform: string;
  gate_chain: BackendGate[];
  bins?: number;
  x_range?: [number, number];
  normalize: "none" | "max" | "area";
  smooth?: number;        // Gaussian sigma in bins
  colors?: string[];
  line_width?: number;
}

export interface OverlayResult {
  edges: number[];
  x_min: number;
  x_max: number;
  series: { label: string; y: number[]; n: number; median: number | null; geo_mean: number | null; skipped: string[] }[];
  x_label: string;
  y_label: string;
}

export interface SessionInfo {
  name: string;
  saved_at: string;
  n_samples: number;
  n_gates: number;
  n_plots: number;
}

// Must match backend/main.py API_VERSION.
export const API_VERSION = 53;

export interface DensityData {
  kind: "density";
  x_edges: number[];
  y_edges: number[];
  counts: number[][]; // [y][x]
  x_min: number;
  x_max: number;
  y_min: number;
  y_max: number;
  n: number;
  x_label: string;
  y_label: string;
}

export interface HistogramData {
  kind: "histogram";
  edges: number[];
  counts: number[];
  x_min: number;
  x_max: number;
  n: number;
  n_below?: number;   // events left of the visible range (off-scale low)
  n_above?: number;   // events right of the visible range
  median?: number | null;    // MFI of the plotted population (raw units)
  geo_mean?: number | null;
  x_label: string;
}

export interface MarkerInfo {
  detector: string;
  fluor: string;
  marker: string;
  label: string;
  varies?: string[];   // all-folders view: different labels in different folders
}

export type PlotData = DensityData | HistogramData;

// A gate of any shape, in display coordinates (matches backend GateSpec).
export type BackendGate = Record<string, unknown>;

export interface PlotRequest {
  sample_id: string;
  kind: "density" | "histogram";
  x: string;
  y?: string;
  transform: string;
  bins?: number;
  compensate?: boolean;
  parent_gates?: BackendGate[];
  // Zoom/pan: explicit display range [lo, hi] (transformed units).
  x_range?: [number, number];
  y_range?: [number, number];
}

export const api = {
  async health(): Promise<{ status: string; samples: number; api_version?: number; version?: string }> {
    return jsonOrThrow(await fetch("/api/health"));
  },

  async transforms(): Promise<{ transforms: string[] }> {
    return jsonOrThrow(await fetch("/api/transforms"));
  },

  async plot(req: PlotRequest): Promise<PlotData> {
    return jsonOrThrow(
      await fetch("/api/plot", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(req),
      })
    );
  },

  async load(path: string): Promise<{ loaded: string[]; count: number }> {
    return jsonOrThrow(
      await fetch("/api/load", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ path }),
      })
    );
  },

  async samples(): Promise<SampleMeta[]> {
    return jsonOrThrow(await fetch("/api/samples"));
  },

  async channels(sid: string): Promise<ChannelsResponse> {
    return jsonOrThrow(await fetch(`/api/samples/${encodeURIComponent(sid)}/channels`));
  },

  async setGroup(
    sid: string,
    update: { group?: string; subgroup?: string }
  ): Promise<SampleMeta> {
    return jsonOrThrow(
      await fetch(`/api/samples/${encodeURIComponent(sid)}/group`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(update),
      })
    );
  },

  async loadMany(paths: string[], recursive: boolean): Promise<{ loaded: string[]; count: number; errors: Record<string, string> }> {
    return jsonOrThrow(
      await fetch("/api/load_many", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ paths, recursive }),
      })
    );
  },

  async fsList(path: string): Promise<FsListing> {
    return jsonOrThrow(await fetch(`/api/fs/list?path=${encodeURIComponent(path)}`));
  },

  async renameGroup(req: { field: "group" | "subgroup"; old: string; new: string; origin?: string }): Promise<{ changed: number }> {
    return jsonOrThrow(
      await fetch("/api/groups/rename", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(req),
      })
    );
  },

  async bulkRename(req: { field: "group" | "subgroup"; mapping: Record<string, string>; origin?: string }): Promise<{ changed: number }> {
    return post("/api/groups/bulk_rename", req);
  },

  async overlay(req: OverlayRequest): Promise<OverlayResult> {
    return post("/api/overlay", req);
  },

  async overlayFigure(req: OverlayRequest & { fmt: string; offset: boolean; fill: boolean }): Promise<Blob> {
    return postBlob("/api/overlay/figure", req);
  },

  async sessions(): Promise<SessionInfo[]> {
    return jsonOrThrow(await fetch("/api/sessions"));
  },

  async saveSession(name: string, ui: unknown): Promise<{ name: string; path: string; saved_at: string }> {
    return post("/api/sessions/save", { name, ui });
  },

  async loadSession(name: string): Promise<{ ui: any; count: number; warnings: string[]; saved_at: string }> {
    return post("/api/sessions/load", { name });
  },

  async deleteSession(name: string): Promise<{ deleted: boolean }> {
    return post("/api/sessions/delete", { name });
  },

  async bulkGroup(update: { ids: string[]; group?: string; subgroup?: string }): Promise<SampleMeta[]> {
    return jsonOrThrow(
      await fetch("/api/samples/bulk_group", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(update),
      })
    );
  },

  async markers(origin?: string): Promise<MarkerInfo[]> {
    return jsonOrThrow(await fetch(`/api/markers${origin ? `?origin=${encodeURIComponent(origin)}` : ""}`));
  },

  async setMarker(detector: string, marker: string, origin?: string): Promise<MarkerInfo> {
    return post("/api/markers", { detector, marker, origin: origin || null });
  },

  // Union of channels over all samples (labels list every marker per detector).
  async allChannels(): Promise<ChannelsResponse> {
    return jsonOrThrow(await fetch("/api/channels"));
  },

  async reps(): Promise<Record<string, string>> {
    return jsonOrThrow(await fetch("/api/reps"));
  },

  async setReps(reps: Record<string, string>): Promise<Record<string, string>> {
    return post("/api/reps", { reps });
  },

  async assign(field: "group" | "subgroup", values: Record<string, string>): Promise<{ changed: number }> {
    return post("/api/samples/assign", { field, values });
  },

  async groupStats(req: GroupStatsRequest): Promise<GroupStatsResult> {
    return jsonOrThrow(
      await fetch("/api/stats/groups", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(req),
      })
    );
  },

  async statsPreview(req: GroupStatsRequest & { title?: string; value_label?: string; category_label?: string }): Promise<PreviewData & { auto_value_label?: string }> {
    return post("/api/stats/preview", req);
  },

  async overlayPreview(req: OverlayRequest & { offset: boolean; fill: boolean; x_label?: string; y_label?: string; legend?: boolean }): Promise<PreviewData & { series: OverlayResult["series"]; auto_x_label: string; auto_y_label: string }> {
    return post("/api/overlay/preview", req);
  },

  async values(req: { gate_chain: BackendGate[]; channels: string[] }): Promise<{ rows: Record<string, unknown>[]; channel_labels: Record<string, string> }> {
    return post("/api/values", req);
  },

  async statsFigure(req: GroupStatsRequest & { fmt: string; title?: string; value_label?: string; category_label?: string }): Promise<Blob> {
    const res = await fetch("/api/stats/figure", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(req),
    });
    if (!res.ok) {
      let detail = res.statusText;
      try { detail = (await res.json()).detail ?? detail; } catch { /* ignore */ }
      throw new Error(detail);
    }
    return res.blob();
  },

  async gateStats(req: {
    sample_id: string;
    gate: BackendGate;
    compensate?: boolean;
    parent_gates?: BackendGate[];
  }): Promise<GateStats> {
    return jsonOrThrow(
      await fetch("/api/gate/stats", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(req),
      })
    );
  },

  // Request a Nature-styled figure; returns a Blob to download.
  async exportFigure(req: {
    sample_id: string;
    kind: "density" | "histogram";
    x: string;
    y?: string;
    transform: string;
    parent_gates?: BackendGate[];
    gate?: BackendGate;
    fmt: string;
    dpi?: number;
    show_axis_labels?: boolean;
    show_count?: boolean;
    x_range?: [number, number];
    y_range?: [number, number];
    density_style?: string;
    cmap?: string;
    show_colorbar?: boolean;
  }): Promise<Blob> {
    const res = await fetch("/api/export", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(req),
    });
    if (!res.ok) {
      let detail = res.statusText;
      try {
        detail = (await res.json()).detail ?? detail;
      } catch {
        /* ignore */
      }
      throw new Error(detail);
    }
    return res.blob();
  },
};

export interface ChannelStat {
  channel: string;
  label: string;
  median: number | null;
  geo_mean: number | null;
}

export interface GateStats {
  n_in: number;
  n_parent: number;
  percent: number;
  channel_stats: ChannelStat[];
}

export type StatsMetric = "percent_parent" | "percent_total" | "count" | "median" | "geo_mean";
export type GroupBy = "group" | "subgroup" | "group+subgroup";

export interface GroupStatsRequest {
  gate_chain: BackendGate[];
  channel?: string;
  metric: StatsMetric;
  group_by: GroupBy;
  groups?: string[];
  filter_groups?: string[];      // only samples in these groups
  filter_subgroups?: string[];   // only samples in these subgroups ("—" = none)
  filter_origins?: string[];     // only samples from these folders / .atx
  colors?: string[];             // figure colour per compared group
  // Normalise each sample to its Control (same folder / group ...).
  normalize?: "none" | "ratio" | "percent" | "diff" | "log2";
  control_field?: "group" | "subgroup";
  control_value?: string;
  match_by?: string[];           // "rep" | "group" | "subgroup"
  average_replicates?: boolean;  // one value per (group, Rep)
  exclude_controls?: boolean;
  // Graph (exported figure)
  chart?: "dot" | "bar" | "box" | "violin" | "line";
  error_bar?: "sem" | "sd" | "ci95" | "none";
  show_points?: boolean;
  horizontal?: boolean;
  value_range?: [number, number];
  ref_line?: number;
  test_mode?: "independent" | "mixed";
  block_by?: "rep" | "group" | "subgroup";
  mixed_log?: boolean;
  point_size?: number;
  point_shape?: string;
  point_fill?: string;
  point_color?: string;
  point_alpha?: number;
  mean_marker?: string;
  mean_size?: number;
  mean_shape?: string;
  mean_color?: string;
  parametric: boolean;
  equal_var: boolean;
  sig?: "off" | "stars" | "p";
  sig_pairs?: "all" | "vs_first";
  sig_only?: boolean;
}

export interface FsEntry {
  name: string;
  path: string;
  n_files: number;
}

export interface FsListing {
  path: string;
  parent: string | null;
  dirs: FsEntry[];
  files: FsEntry[];
}

export interface StatsRow {
  sample_id: string;
  name: string;
  group: string;
  error?: string;
  n_total?: number;
  n_parent?: number;
  n_gate?: number;
  percent_parent?: number | null;
  percent_total?: number | null;
  median?: number | null;
  geo_mean?: number | null;
  value?: number | null;
  origin?: string | null;
  channel_label?: string | null;
  raw_value?: number | null;      // before Control normalisation
  control_value?: number | null;  // mean of the matched Control(s)
  control_names?: string[];
  rep?: string | null;
  n_avg?: number;                 // averaged unit: number of samples
  names?: string[];
  sample_ids?: string[];
}

export interface GroupStatsResult {
  rows: StatsRow[];
  summary: { group: string; n: number; mean: number | null; sd: number | null; sem: number | null }[];
  comparison: null | {
    test: string;
    statistic: number | null;
    p_value: number | null;
    normality: Record<string, number | null>;
    posthoc: null | { method: string; pairs: { a: string; b: string; p: number | null; estimate?: number | null }[] };
    n_blocks?: number;
  };
  metric_label: string;
  brackets: { a: string; b: string; p: number | null }[];
  channel_labels: string[];   // >1 = the MFI channel is a different marker in some samples
  n_no_control: number;       // samples left out: no matching Control
  points?: StatsRow[] | null; // statistical units: one per (group, Rep) when averaging
  n_averaged?: number;        // units that are the mean of several samples
}
