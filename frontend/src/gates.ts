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
  // Per-sample mode: sample id -> adjusted shape. Samples without an entry use
  // the common shape above. The gate number/name stays the same.
  overrides?: Record<string, GateShape>;
  rev?: number;             // bumped by reset/apply operations so plots reload
}

// The shape this gate has for one sample (override, else the common shape).
export function effectiveShape(g: Gate, sampleId: string): GateShape {
  const ov = g.overrides?.[sampleId];
  return ov ? { ...toShape(g), ...ov, x: g.x, y: g.y, transform: g.transform } : toShape(g);
}

export const nOverrides = (g: Gate) => Object.keys(g.overrides ?? {}).length;

const SHAPE_KEYS = [
  "vertices", "x_min", "x_max", "y_min", "y_max",
  "cx", "cy", "rx", "ry", "angle", "x_split", "y_split", "quadrant",
] as const;

// The backend accepts the same shape fields; strip the registry-only fields.
export function toBackendGate(g: GateShape): Record<string, unknown> {
  const { kind, x, y, transform } = g;
  const out: Record<string, unknown> = { kind, x, transform };
  if (y) out.y = y;
  for (const k of SHAPE_KEYS) {
    if (g[k] !== undefined) out[k] = g[k];
  }
  // Per-sample adjustments travel with the gate; the backend picks the one
  // for each sample, so plots, stats and overlays all use it.
  const ov = (g as Gate).overrides;
  if (ov && Object.keys(ov).length) {
    out.overrides = Object.fromEntries(
      Object.entries(ov).map(([sid, s]) => {
        const o: Record<string, unknown> = { kind: s.kind };
        for (const k of SHAPE_KEYS) if (s[k] !== undefined) o[k] = s[k];
        return [sid, o];
      })
    );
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

// Only the shape fields of a gate (drops id/name/sampleId/parentId), so a
// stale copy held by a plot can never overwrite e.g. a renamed gate's name.
export function toShape(g: GateShape | Gate): GateShape {
  const { id: _i, name: _n, sampleId: _s, parentId: _p, overrides: _o, rev: _r, ...shape } = g as Gate;
  void _i; void _n; void _s; void _p; void _o; void _r;
  return shape;
}

// Depth-first gate tree order: roots first, children under their parent.
export function treeOrder(gates: Gate[]): { gate: Gate; depth: number }[] {
  const ids = new Set(gates.map((g) => g.id));
  const kids = new Map<string | null, Gate[]>();
  for (const g of gates) {
    const p = g.parentId && ids.has(g.parentId) ? g.parentId : null;
    if (!kids.has(p)) kids.set(p, []);
    kids.get(p)!.push(g);
  }
  const out: { gate: Gate; depth: number }[] = [];
  const seen = new Set<string>();
  const visit = (p: string | null, depth: number) => {
    for (const g of kids.get(p) ?? []) {
      if (seen.has(g.id)) continue;
      seen.add(g.id);
      out.push({ gate: g, depth });
      visit(g.id, depth + 1);
    }
  };
  visit(null, 0);
  return out;
}
