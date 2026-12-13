// Central gate model (M3-b rework): gates live in one list, each with a stable
// id and a user-facing number/name. Plots reference a parent gate by id, so
// editing a gate's vertices is reflected everywhere it's used, and a plot can
// switch which gate it references at any time.

import type { ParentGate } from "./api";

export interface Gate {
  id: string;             // stable unique id
  name: string;           // "Gate 1", "Gate 2", ... (renameable)
  sampleId: string;       // the sample it was drawn on
  x: string;              // raw channel of the gate's X axis
  y: string;              // raw channel of the gate's Y axis
  transform: string;      // transform used when the gate was drawn
  vertices: number[][];   // polygon vertices in display (transformed) coords
  parentId: string | null; // this gate's own parent gate (for the tree)
}

// Resolve a gate's full ancestor chain into the backend ParentGate[] shape,
// ordered root-first. Guards against cycles.
export function resolveChain(gates: Gate[], gateId: string | null): ParentGate[] {
  const byId = new Map(gates.map((g) => [g.id, g]));
  const chain: ParentGate[] = [];
  const seen = new Set<string>();
  let cur = gateId;
  while (cur) {
    if (seen.has(cur)) break; // cycle guard
    seen.add(cur);
    const g = byId.get(cur);
    if (!g) break;
    chain.push({ x: g.x, y: g.y, transform: g.transform, vertices: g.vertices });
    cur = g.parentId;
  }
  chain.reverse(); // root-first
  return chain;
}

// Is `candidateId` an ancestor of `gateId` (or the same)? Used to prevent a
// plot/gate from selecting a parent that would create a cycle.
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
