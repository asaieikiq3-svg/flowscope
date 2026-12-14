// Thin typed client for the FlowScope backend API.
// All calls go through the Vite proxy to http://127.0.0.1:8000 in dev.

export interface SampleMeta {
  id: string;
  name: string;
  origin: string | null;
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
  async health(): Promise<{ status: string; samples: number }> {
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

  async bulkGroup(update: { ids: string[]; group?: string; subgroup?: string }): Promise<SampleMeta[]> {
    return jsonOrThrow(
      await fetch("/api/samples/bulk_group", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(update),
      })
    );
  },

  async markers(): Promise<MarkerInfo[]> {
    return jsonOrThrow(await fetch("/api/markers"));
  },

  async setMarker(detector: string, marker: string): Promise<MarkerInfo> {
    return jsonOrThrow(
      await fetch("/api/markers", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ detector, marker }),
      })
    );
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
