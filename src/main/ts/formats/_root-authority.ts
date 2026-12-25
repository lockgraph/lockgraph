import type { Graph, Node } from '../graph.ts'
import { evidenceOf, internalEvidenceOf } from '../completeness/evidence.ts'
import { adapterMutationLineageOf } from '../api/mutation-lineage.ts'
import path from 'node:path'

interface ParsedRootIdentity {
  readonly name: string
  readonly version: string
  readonly identity: Readonly<{ name?: string; version?: string }>
  readonly nameUnstated: boolean
}

// Native no-version sentinels are not positive manifest versions. Keep this
// parse fact separate from the neutral canonical NodeId, just like adapter
// state; never infer it merely because a real package's version is 0.0.0.
const parsedRootIdentities = new WeakMap<Node, ParsedRootIdentity>()

/**
 * @param nameUnstated the source states `identity.name` only in a field that holds the
 *   directory's name when the manifest has none (npm's top-level `name`), so the
 *   manifest may have no name
 */
export function recordRootManifestIdentity(
  node: Node,
  identity: Readonly<{ name?: string; version?: string }>,
  nameUnstated = false,
): void {
  parsedRootIdentities.set(node, {
    name: node.name, version: node.version, identity: { ...identity }, nameUnstated,
  })
}

function recordedRootIdentity(graph: Graph, node: Node): ParsedRootIdentity | undefined {
  const parsedNode = adapterMutationLineageOf(graph)?.parsedSource.getNode(node.id)
  const recorded = parsedRootIdentities.get(node)
    ?? (parsedNode === undefined ? undefined : parsedRootIdentities.get(parsedNode))
  return recorded !== undefined && recorded.name === node.name && recorded.version === node.version
    ? recorded
    : undefined
}

export type RootPlaceholder = 'name' | 'version'

/**
 * The root fields its source did not state: a `name` the manifest may not have, and a
 * `version` that is the neutral `0.0.0` only because the source recorded none.
 */
export function rootPlaceholders(graph: Graph, node: Node): readonly RootPlaceholder[] {
  const recorded = node.workspacePath === '' ? recordedRootIdentity(graph, node) : undefined
  if (recorded === undefined) return []
  return [
    ...(recorded.nameUnstated ? ['name' as const] : []),
    ...(recorded.identity.version === undefined ? ['version' as const] : []),
  ]
}

/** Project identity is not the canonical placeholder used to key an importer. */
export function rootManifestIdentity(graph: Graph, node: Node): {
  name?: string
  version?: string
} {
  if (node.workspacePath !== '') return { name: node.name, version: node.version }
  const state = internalEvidenceOf(evidenceOf(graph))
  const manifest = state.repositoryManifests?.manifests['']
  const recorded = recordedRootIdentity(graph, node)
  if (recorded !== undefined) {
    return {
      name: recorded.identity.name ?? manifest?.name,
      version: recorded.identity.version ?? manifest?.version,
    }
  }
  const nameless = node.name === '.' || node.name === ''
    || (node.name === 'root-workspace-0b6124' && node.version === '0.0.0-use.local')
  const syntheticVersion = node.version === '0.0.0-use.local'
    || (node.version === '0.0.0' && (nameless
      || (state.source?.format === 'yarn-classic' && manifest !== undefined)))
  return {
    name: nameless ? manifest?.name : node.name,
    version: syntheticVersion ? manifest?.version : node.version,
  }
}

/** npm alone writes a directory-derived top-level name for a nameless manifest. */
export function npmTopLevelRootName(graph: Graph, node: Node): string | undefined {
  const name = rootManifestIdentity(graph, node).name
  if (name !== undefined) return name
  const root = adapterMutationLineageOf(graph)?.workspaceRoot
  if (root === undefined) return undefined
  // Knowing a directory does not establish that its manifest is nameless.
  if (internalEvidenceOf(evidenceOf(graph)).repositoryManifests?.manifests[''] === undefined) return undefined
  const derived = path.basename(path.resolve(root))
  return derived.length === 0 ? undefined : derived
}

/** Yarn's measured root-workspace identity depends on the relative path `.`, not cwd. */
export function berryWorkspaceName(graph: Graph, node: Node): string {
  return node.workspacePath === ''
    ? rootManifestIdentity(graph, node).name ?? 'root-workspace-0b6124'
    : node.name
}

/**
 * Locate a project root only from evidence that carries project identity.
 *
 * Graph reachability is deliberately excluded: a sole DAG root can be an
 * ordinary top-level dependency in a rootless source format.
 */
export function locateAuthoritativeRootNode(
  graph: Graph,
  native: { rootId?: string } | undefined,
): Node | undefined {
  if (native?.rootId !== undefined) {
    const node = graph.getNode(native.rootId)
    if (node !== undefined) return node
  }
  for (const node of graph.nodes()) {
    if (node.workspacePath === '') return node
  }
  return undefined
}
