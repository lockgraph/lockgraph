import {
  accessGraphGoverningOverride,
  accessGraphOverrides,
  accessGraphRegistryPackages,
  type Graph,
  type MutateResult,
  type Mutator,
} from '../graph.ts'
import { inheritMutationLineage } from '../api/mutation-lineage.ts'

/** How a format keeps its parse-time state on the graphs a mutation creates. */
export interface StatePropagation<S> {
  /** Records `state` as the state of `graph`. */
  readonly remember: (graph: Graph, state: S) => void
  /** Returns the state that holds after the mutation `result`. */
  readonly carry: (state: S, result: MutateResult) => S
}

/**
 * Returns a graph that behaves as `graph` and carries the format's state to
 * every graph its `mutate` returns.
 *
 * A format keeps its parse-time state in a WeakMap keyed by graph, and
 * `mutate` returns a new graph, so without this wrapper a mutation (every
 * `modify` edit is one) detaches the state and strict output refuses the
 * result. The wrapper also moves the mutation lineage that strict output reads
 * onto the new graph.
 */
export function withStatePropagation<S>(
  graph: Graph,
  state: S,
  propagation: StatePropagation<S>,
): Graph {
  const proxy: Graph = {
    getNode: (...args) => graph.getNode(...args),
    nodes: () => graph.nodes(),
    byName: (...args) => graph.byName(...args),
    roots: () => graph.roots(),
    out: (...args) => graph.out(...args),
    in: (...args) => graph.in(...args),
    walk: (...args) => graph.walk(...args),
    topoSort: () => graph.topoSort(),
    subgraph: (...args) => graph.subgraph(...args),
    diff: (...args) => graph.diff(...args),
    tarball: (...args) => graph.tarball(...args),
    tarballOf: (...args) => graph.tarballOf(...args),
    tarballs: () => graph.tarballs(),
    overrides: () => accessGraphOverrides(proxy),
    governingOverride: (...args) => accessGraphGoverningOverride(proxy, ...args),
    registryPackages: () => accessGraphRegistryPackages(proxy),
    diagnostics: () => graph.diagnostics(),
    layoutHints: () => graph.layoutHints(),
    mutate(transaction: (mutator: Mutator) => void): MutateResult {
      const result = graph.mutate(transaction)
      inheritMutationLineage(proxy, result.graph, result.applied)
      const next = propagation.carry(state, result)
      propagation.remember(result.graph, next)
      return { ...result, graph: withStatePropagation(result.graph, next, propagation) }
    },
  }
  inheritMutationLineage(graph, proxy, [])
  propagation.remember(graph, state)
  propagation.remember(proxy, state)
  return proxy
}
