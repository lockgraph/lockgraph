import type { Graph, GraphChange, Node, TarballKeyInput, TarballPayload } from '../graph.ts'
import type { FormatId } from './format-contract.ts'

/**
 * Parse-time adapter state is graph-identity keyed (WeakMaps in the format
 * adapters). A bare Graph.mutate() returns a new graph identity, so remember
 * the parsed source across that boundary and let strict stringify verify that
 * the adapter state was explicitly rebound before it certifies an output.
 *
 * This is containment, not propagation: it deliberately records only enough
 * lineage to fail closed when a public mutation detached load-bearing native
 * state. Adapter enrich/optimize paths remain free to rebind their state.
 */
export interface AdapterMutationLineage {
  readonly sourceFormat: FormatId
  /** Immutable parse result; never replaced by a completion/enrichment anchor. */
  readonly parsedSource: Graph
  /** Effective project root used by parse-time out-of-lockfile reads. */
  readonly workspaceRoot?: string
  readonly adapterStateRequired: boolean
  readonly adapterStateSubjects: readonly string[]
  readonly mutated: boolean
}

const lineageByGraph = new WeakMap<Graph, AdapterMutationLineage>()
interface IdentityObservation {
  readonly inputs: TarballKeyInput
  readonly payload: TarballPayload | undefined
  readonly original: string
  readonly previous?: IdentityObservation
  carried?: boolean
}

interface IdentityEntry {
  readonly count: number
  readonly observation?: IdentityObservation
}

/** Path-copied string trie: updates copy only the changed key's path, never
 * the parse-time map or a growing mutation-history chain of whole graphs.
 */
interface IdentityTrie {
  readonly entry?: IdentityEntry
  readonly children?: ReadonlyMap<number, IdentityTrie>
}

interface IdentityIndex {
  readonly keyOf: (inputs: TarballKeyInput) => string
  readonly parsed: ReadonlyMap<string, IdentityEntry>
  readonly changed?: IdentityTrie
}

const identitiesByGraph = new WeakMap<Graph, IdentityIndex>()

function nodeIdentity(node: TarballKeyInput, payload: TarballPayload | undefined): string {
  return JSON.stringify([
    node.name, node.version, node.patch ?? null, node.source ?? null,
    payload?.nativeResolution ?? null,
    payload?.resolution === undefined ? null : Object.entries(payload.resolution)
      .filter(([, field]) => field !== undefined)
      .sort(([left], [right]) => left < right ? -1 : left > right ? 1 : 0),
  ])
}

function indexedEntry(index: IdentityIndex, key: string): IdentityEntry | undefined {
  let branch = index.changed
  for (let i = 0; branch !== undefined && i < key.length; i++) {
    branch = branch.children?.get(key.charCodeAt(i))
  }
  return branch?.entry ?? index.parsed.get(key)
}

function updatedTrie(root: IdentityTrie | undefined, key: string, entry: IdentityEntry): IdentityTrie {
  const path: (IdentityTrie | undefined)[] = [root]
  for (let i = 0; i < key.length; i++) path.push(path[i]?.children?.get(key.charCodeAt(i)))
  let branch: IdentityTrie = { ...path[key.length], entry }
  for (let i = key.length - 1; i >= 0; i--) {
    const children = new Map(path[i]?.children)
    children.set(key.charCodeAt(i), branch)
    branch = { ...path[i], children }
  }
  return branch
}

function observationCarried(observation: IdentityObservation): boolean {
  const pending: IdentityObservation[] = []
  let current: IdentityObservation | undefined = observation
  let carried = true
  while (current !== undefined) {
    if (current.carried !== undefined) {
      carried = current.carried
      break
    }
    pending.push(current)
    if (nodeIdentity(current.inputs, current.payload) !== current.original) {
      carried = false
      break
    }
    current = current.previous
  }
  for (const item of pending) item.carried = carried
  return carried
}

function inheritIdentities(source: Graph, target: Graph, applied: readonly GraphChange[]): void {
  const previous = identitiesByGraph.get(source)
  if (previous === undefined) return
  if (applied.length === 0) {
    identitiesByGraph.set(target, previous)
    return
  }
  const nodes = new Set<string>()
  const deltas = new Map<string, number>()
  const touch = (key: string, delta: number): void => {
    // A key absent at parse can never become a carried observation.
    if (previous.parsed.has(key)) deltas.set(key, (deltas.get(key) ?? 0) + delta)
  }
  for (const record of applied) {
    switch (record.kind) {
      case 'node-added':
      case 'node-removed': nodes.add(record.subject); break
      case 'node-replaced':
      case 'peer-context-replaced':
        nodes.add(record.subject)
        if (record.previous !== undefined) nodes.add(record.previous)
        break
      case 'tarball-set':
      case 'tarball-removed': touch(record.subject, 0); break
    }
  }
  // Net membership handles multiple replacements in one transaction and peer
  // siblings without scanning byName() or retaining old graph snapshots.
  for (const id of nodes) {
    const before = source.getNode(id)
    const after = target.getNode(id)
    if (before !== undefined) touch(previous.keyOf(before), -1)
    if (after !== undefined) touch(previous.keyOf(after), 1)
  }
  let changed = previous.changed
  for (const [key, delta] of deltas) {
    const old = indexedEntry(previous, key)!
    const count = old.count + delta
    let observation: IdentityObservation | undefined
    if (count > 0 && old.count > 0 && old.observation !== undefined) {
      const payload = target.tarball(old.observation.inputs)
      observation = payload === old.observation.payload ? old.observation : {
        inputs: old.observation.inputs,
        payload,
        original: old.observation.original,
        previous: old.observation,
      }
    }
    changed = updatedTrie(changed, key, { count, ...(observation === undefined ? {} : { observation }) })
  }
  identitiesByGraph.set(target, changed === previous.changed ? previous : { ...previous, changed })
}

/** Name/version and both resolution carriers must survive every mutation.
 * Peer-context re-keying alone does not change the producer's observation.
 */
export function hasParsedNodeIdentity(graph: Graph, node: Node): boolean {
  const index = identitiesByGraph.get(graph)
  if (index === undefined) return false
  const observation = indexedEntry(index, index.keyOf(node))?.observation
  return observation !== undefined
    && nodeIdentity(node, graph.tarballOf(node.id)) === observation.original
    && observationCarried(observation)
}

export function attachParsedMutationLineage(
  graph: Graph,
  sourceFormat: FormatId,
  workspaceRoot: string | undefined,
  adapterStateRequired: boolean,
  adapterStateSubjects: readonly string[],
  keyOf: (inputs: TarballKeyInput) => string,
): void {
  lineageByGraph.set(graph, Object.freeze({
    sourceFormat,
    parsedSource: graph,
    ...(workspaceRoot === undefined ? {} : { workspaceRoot }),
    adapterStateRequired,
    adapterStateSubjects: Object.freeze([...adapterStateSubjects]),
    mutated: false,
  }))
  const parsed = new Map<string, IdentityEntry>()
  for (const node of graph.nodes()) {
    const key = keyOf(node)
    const previous = parsed.get(key)
    if (previous !== undefined) {
      parsed.set(key, { ...previous, count: previous.count + 1 })
      continue
    }
    const inputs: TarballKeyInput = {
      name: node.name, version: node.version,
      ...(node.patch === undefined ? {} : { patch: node.patch }),
      ...(node.source === undefined ? {} : { source: node.source }),
    }
    const payload = graph.tarballOf(node.id)
    parsed.set(key, { count: 1, observation: {
      inputs, payload, original: nodeIdentity(inputs, payload), carried: true,
    } })
  }
  identitiesByGraph.set(graph, { keyOf, parsed })
}

/** Carry lineage using the mutation's applied records. Identity-only proxies
 * pass an empty list; sealed rebuilds must enumerate their node/payload edits.
 */
export function inheritMutationLineage(source: Graph, target: Graph, applied: readonly GraphChange[]): void {
  const lineage = lineageByGraph.get(source)
  if (lineage === undefined) return
  lineageByGraph.set(target, lineage.mutated ? lineage : Object.freeze({ ...lineage, mutated: true }))
  inheritIdentities(source, target, applied)
}

export function adapterMutationLineageOf(graph: Graph): AdapterMutationLineage | undefined {
  return lineageByGraph.get(graph)
}
