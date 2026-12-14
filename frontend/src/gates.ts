// Central gate model. Gates of any shape live in one list, each with a stable
// id and a running number/name. Plots reference a parent gate by id, so editing
// a gate is reflected everywhere, and a plot can switch its parent anytime.

export type GateKind = "polygon" | "rectangle" | "ellipse" | "quadrant" | "range";

// Shape params are all in DISPLAY (transformed) coordinates.
export interface GateShape {
  kind: GateKind;
  x: string;
  y?: string;               // omitted for 1-D range gates
  transform: string;
  // polygon
  vertices?: number[][];
  // rectangle / range. For range gates, null = open-ended (-inf / +inf):
  // dragging an edge to the plot border also catches off-scale events.
  x_min?: number | null;
  x_max?: number | null;
  y_min?: number;
  y_max?: number;
  // ellipse
  cx?: number;
  cy?: number;
  rx?: number;
  ry?: number;
  angle?: number;
  // quadrant
  x_split?: number;
  y_split?: number;
  quadrant?: "UR" | "UL" | "LR" | "LL";
}

export interface Gate extends GateShape {
  id: string;
  name: string;             // "Gate 1", ... (renameable)
  sampleId: string;
  parentId: string | null;  // this gate's own parent (for the tree)
}

// The backend accepts the same shape fields; strip the registry-only fields.
export function toBackendGate(g: GateShape): Record<string, unknown> {
  const { kind, x, y, transform } = g;
  const out: Record<string, unknown> = { kind, x, transform };
  if (y) out.y = y;
  for (const k of [
    "vertices", "x_min", "x_max", "y_min", "y_max",
    "cx", "cy", "rx", "ry", "angle", "x_split", "y_split", "quadrant",
  ] as const) {
    if (g[k] !== undefined) out[k] = g[k];
  }
  return out;
}

// Resolve a gate's ancestor chain into backend gate dicts, root-first.
export function resolveChain(gates: Gate[], gateId: string | null): Record<string, unknown>[] {
  const byId = new Map(gates.map((g) => [g.id, g]));
  const chain: Record<string, unknown>[] = [];
  const seen = new Set<string>();
  let cur = gateId;
  while (cur) {
    if (seen.has(cur)) break;
    seen.add(cur);
    const g = byId.get(cur);
    if (!g) break;
    chain.push(toBackendGate(g));
    cur = g.parentId;
  }
  chain.reverse();
  return chain;
}

export function isAncestorOrSelf(
  gates: Gate[],
  gateId: string | null,
  candidateId: string
): boolean {
  const byId = new Map(gates.map((g) => [g.id, g]));
  let cur = gateId;
  const seen = new Set<string>();
  while (cur) {
    if (cur === candidateId) return true;
    if (seen.has(cur)) break;
    seen.add(cur);
    cur = byId.get(cur)?.parentId ?? null;
  }
  return false;
}
