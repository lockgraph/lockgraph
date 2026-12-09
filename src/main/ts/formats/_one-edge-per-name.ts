// One dependency per name — the rule every name-keyed lockfile format shares.
//
// A consumer installs `node_modules/<name>` once, and every format other than npm
// (which nests by install path) and Deno (which keys by specifier) writes a
// consumer's dependencies as a map keyed by that name. A canonical graph can still
// bind one name to two packages: npm dedupes two copies of `mkdirp@0.5.1` that
// resolve `minimist` to `0.0.8` and `1.2.0` into one node, and a deno root may
// import `npm:@types/node@18` and `npm:@types/node@22`.
//
// The emitters must agree on what they write instead, so the choice lives here:
// among a consumer's `dep`, `dev` and `optional` edges that share a name, the edge
// that sorts first by kind (`dep` < `dev` < `optional`) and then by destination id
// is kept, together with any other edge to that same destination (a dependency
// listed as both `dep` and `optional`). Every other edge under the name is dropped.
// `peer` and `bundled` edges never take part: they name a package, not a slot.
// Neither does an edge to a workspace member: emitters key a workspace link by the
// slot its source format recorded, not by the member node's name (pnpm names a
// member node by its directory), so the node name says nothing about the slot.
//
// The rule governs the consumer's own dependency block. Target-side projections
// that read the graph from the other end (an entry's descriptor keys, Bun's
// hoisting keys) still see both packages; strict output refuses either way, and
// `strict: false` output resolves the name as that target does. See _common.md §6.
//
// Emitters filter with `oneEdgePerName`; `stringifyProjected` reports the drops once
// for the whole graph with `nameCollisionDiagnostics`, so strict output refuses and
// `strict: false` names every edge it lost.

import type { Diagnostic, Edge, EdgeKind, Graph, NodeId } from '../graph.ts'
import type { FormatId } from '../api/format-contract.ts'

const KIND_RANK: Partial<Record<EdgeKind, number>> = { dep: 0, dev: 1, optional: 2 }

interface DroppedEdge {
  readonly edge: Edge
  readonly name: string
  readonly kept: NodeId
}

const droppedByGraph = new WeakMap<Graph, ReadonlyMap<string, DroppedEdge>>()

function edgeKey(edge: Edge): string {
  return `${edge.src}\0${edge.kind}\0${edge.dst}\0${edge.attrs?.alias ?? ''}`
}

function slotNameOf(graph: Graph, edge: Edge): string | undefined {
  return edge.attrs?.alias ?? graph.getNode(edge.dst)?.name
}

function rankOf(edge: Edge): number {
  return KIND_RANK[edge.kind] ?? Number.POSITIVE_INFINITY
}

function compareCandidates(a: Edge, b: Edge): number {
  return rankOf(a) - rankOf(b) || (a.dst < b.dst ? -1 : a.dst > b.dst ? 1 : 0)
}

function droppedEdgesOf(graph: Graph): ReadonlyMap<string, DroppedEdge> {
  const cached = droppedByGraph.get(graph)
  if (cached !== undefined) return cached
  const dropped = new Map<string, DroppedEdge>()
  for (const node of graph.nodes()) {
    const byName = new Map<string, Edge[]>()
    for (const edge of graph.out(node.id)) {
      if (KIND_RANK[edge.kind] === undefined) continue
      if (graph.getNode(edge.dst)?.workspacePath !== undefined) continue
      const name = slotNameOf(graph, edge)
      if (name === undefined) continue
      const group = byName.get(name)
      if (group === undefined) byName.set(name, [edge])
      else group.push(edge)
    }
    for (const [name, group] of byName) {
      if (group.length < 2) continue
      const kept = [...group].sort(compareCandidates)[0]!.dst
      for (const edge of group) {
        if (edge.dst !== kept) dropped.set(edgeKey(edge), { edge, name, kept })
      }
    }
  }
  droppedByGraph.set(graph, dropped)
  return dropped
}

/** The edges of `edges` that survive the one-dependency-per-name rule, in order. */
export function oneEdgePerName<E extends Edge>(graph: Graph, edges: readonly E[]): E[] {
  const dropped = droppedEdgesOf(graph)
  if (dropped.size === 0) return [...edges]
  return edges.filter(edge => !dropped.has(edgeKey(edge)))
}

/**
 * One `RECIPE_FEATURE_DROPPED` per edge the rule drops, with the edge as subject.
 * The code is classified inherent-meaningful, so strict output refuses with
 * `IRREDUCIBLE_LOSS`.
 */
export function nameCollisionDiagnostics(graph: Graph, target: FormatId): Diagnostic[] {
  return [...droppedEdgesOf(graph).values()].map(({ edge, name, kept }) => ({
    code: 'RECIPE_FEATURE_DROPPED',
    severity: 'warning',
    subject: { src: edge.src, dst: edge.dst, kind: edge.kind },
    message: `${edge.src} depends on ${name} as both ${kept} and ${edge.dst}; a ${target} `
      + `dependency block holds one entry per name, so the edge to ${edge.dst} is dropped`,
    data: { feature: 'dependency-name-collision', name, kept, dropped: edge.dst },
  }))
}

/** Formats that key a consumer's dependencies by name. */
export function keysDependenciesByName(format: FormatId): boolean {
  return format === 'yarn-classic'
    || format.startsWith('yarn-berry-')
    || format.startsWith('pnpm-')
    || format.startsWith('bun-text')
}
