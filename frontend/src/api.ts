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

export const api = {
  async health(): Promise<{ status: string; samples: number }> {
    return jsonOrThrow(await fetch("/api/health"));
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
};
