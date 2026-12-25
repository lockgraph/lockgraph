// `replaceVersion`.
//
// Replace every node matching `{name, fromRange}` with one resolving to
// `toRange`. The audit-fix workhorse. `toRange` is forwarded VERBATIM to
// registry.resolve (semver range / dist-tag / exact version per Phase C).
// `fromRange === '*'` is a degenerate "match all" short-circuit.
//
// Critical normative items honoured:
//   B1: sentinel-keyed source detection BEFORE Mutator call (§3.3).
//   B3: toRange forwarded verbatim (no transformation).
//   B5: post-modifier graph may carry orphans (don't GC inside modifier).
//   F3: merge transaction retargets incoming edges FIRST, then removeNode.
//   F4: async; convergence checks between awaits.

import semver from 'semver'
import {
  stripPeerContextFromNodeId,
  type Diagnostic,
  type Edge,
  type Graph,
  type Node,
  type NodeId,
} from '../graph.ts'
import { isSentinelPatch } from '../recipe/patch.ts'
import { payloadOfPackumentVersion, setMintedTarball } from '../registry/payload.ts'
import type { PackumentVersion } from '../registry/types.ts'
import type { ModifyContext } from './context.ts'
import {
  modifyEdgeRewired,
  modifyNodeReplaced,
  modifyResolveFailed,
  modifySentinelRefused,
  type ModifyDiagnostic,
} from './diagnostics.ts'
import { movedToVersion, moveDeclarations, moveNodes, peersDropped } from './peer-instances.ts'
import { pruneOrphanTarballs } from './tarball-gc.ts'
import { reclaimWorkspaceId, yieldWorkspaceId } from './workspace-identity.ts'

export interface ReplaceVersionSelector {
  name:       string
  /** Semver range; '*' = match all (degenerate short-circuit). Defaults to '*'. */
  fromRange?: string
}

export interface ReplaceVersionResult {
  graph:            Graph
  /** Net-new NodeIds (rebinds AND merges count when a target is fresh). */
  added:            NodeId[]
  /** NodeIds removed (merge branch only — simple rebind keeps the same node "slot"). */
  removed:          NodeId[]
  /** From/to pairs for every node that got another id: the replaced packages, and
   *  those whose id names one of them as a peer. */
  replaced:         Array<{ from: NodeId; to: NodeId }>
  /** — NodeIds for the completion frontier seed. */
  recentlyAdded:    Set<NodeId>
  /** — NodeIds excluded from the completion frontier seed. */
  recentlyOrphaned: Set<NodeId>
  /** — all diagnostics emitted by this primitive call. */
  unresolved:       Diagnostic[]
}

export interface ReplaceVersionOptions {
  context?:      ModifyContext
  onDiagnostic?: (d: Diagnostic) => void
}

export async function replaceVersion(
  graph: Graph,
  selector: ReplaceVersionSelector,
  toRange: string,
  context: ModifyContext,
  options: { onDiagnostic?: (d: Diagnostic) => void } = {},
): Promise<ReplaceVersionResult> {
  const onDiagnostic = options.onDiagnostic
  const unresolved: Diagnostic[] = []
  // Per: ModifyResult.unresolved carries ALL diagnostics emitted
  // by this primitive call (info / warning / error). The `onDiagnostic` stream
  // mirrors the same events for live consumption.
  // Mutator API extension: MODIFY_* diagnostics ALSO land on
  // Graph.diagnostics() so the stringify-side read channel is consistent with
  // §3.2 pinOverride. Each emit-call routes the diagnostic via a pending list;
  // the caller emits inside a mutate transaction to honour the "lands on the
  // resulting Graph" contract.
  const emit = (d: ModifyDiagnostic): void => {
    unresolved.push(d)
    if (onDiagnostic !== undefined) onDiagnostic(d)
  }

  // 1. Resolve target.
  const target = await context.registry.resolve(selector.name, toRange)
  if (target === undefined) {
    const d = modifyResolveFailed(selector.name, toRange)
    emit(d)
    // Surface the resolve-failure on Graph.diagnostics() too (§8.6 default).
    const sealed = graph.mutate(m => { m.diagnostic(d) })
    return {
      ...emptyResult(sealed.graph),
      unresolved,
    }
  }

  // What the manifest of the version before says of dependencies that name no version.
  const packument = [...Object.values(target.dependencies ?? {}), ...Object.values(target.optionalDependencies ?? {})]
    .some(namesLocation) ? await context.registry.packument(selector.name) : undefined

  // 2. Enumerate matched nodes.
  const fromRange = selector.fromRange ?? '*'
  // Installed copies only: a workspace member is the project's own package,
  // not a version this replaces.
  const matched: Node[] = []
  for (const id of graph.byName(selector.name)) {
    const node = graph.getNode(id)
    if (node === undefined || node.workspacePath !== undefined) continue
    if (matchesRange(node.version, fromRange)) matched.push(node)
  }

  const added:    NodeId[] = []
  const removed:  NodeId[] = []
  const replaced: Array<{ from: NodeId; to: NodeId }> = []
  const recentlyAdded:    Set<NodeId> = new Set()
  const recentlyOrphaned: Set<NodeId> = new Set()

  let currentGraph = graph

  // A replacement renames the packages that bind the replaced one as a peer, and
  // another matched copy can be among them.
  const currentIds = new Map<NodeId, NodeId>()

  for (const match of matched) {
    const node = currentGraph.getNode(currentIds.get(match.id) ?? match.id)
    if (node === undefined) continue
    // B1: sentinel detection BEFORE Mutator dispatch.
    if (node.patch !== undefined && isSentinelPatch(node.patch)) {
      const d = modifySentinelRefused(node.id, 'replaceVersion')
      emit(d)
      // Land on Graph.diagnostics() too (§8.6 default).
      currentGraph = currentGraph.mutate(m => { m.diagnostic(d) }).graph
      continue
    }

    // No-op replacement (same version selected) — degenerate but legal.
    if (target.version === node.version) continue

    // 3. Compute the target NodeId. A workspace that holds it makes way: it takes
    // its `+src=` id, and the copy gets the bare one.
    const manifest = packument?.versions[node.version]
    const dropped = peersDropped(currentGraph, node, name => declaresPeer(target, name),
      (name, version) => dependsOn(target, name, version) || keepsLocation(target, name, manifest))
    currentGraph = yieldWorkspaceId(
      currentGraph, movedToVersion(currentGraph, node, target.version, dropped).get(node.id)!.id)
    const before = currentGraph
    const moved = movedToVersion(before, node, target.version, dropped)
    const targetId = moved.get(node.id)!.id
    // Applying one replacement to one matched node is always one of two graph
    // operations, and they are not variants of each other.
    //
    // REBIND — the target NodeId is free. The node keeps its place in the graph
    // and is re-versioned there, so nothing is removed, and the stale outgoing
    // dependency edges must be cleared for the completion pass to rewire them
    // from the new manifest. Every orphan seed it produces comes from that
    // edge refresh, because a rebind removes no node.
    //
    // COLLAPSE — the target NodeId is already taken. The old node is retired
    // into it: incoming edges retarget first, then the node is removed, and its
    // children may be stranded by that removal. Nothing is minted.
    //
    // The packages that bind the node as a peer follow in the same transaction,
    // and each of them is rebound or collapses by the same rule.
    const rebinds = before.getNode(targetId) === undefined
    const replacedDiags: ModifyDiagnostic[] = []
    const rewireDiags: ModifyDiagnostic[] = []
    let joined: readonly NodeId[] = []
    currentGraph = before.mutate(m => {
      for (const [id, peers] of dropped) {
        for (const edge of before.out(id, 'peer')) {
          if (peers.has(stripPeerContextFromNodeId(edge.dst))) m.removeEdge(id, edge.dst, 'peer')
        }
      }
      moveDeclarations(m, before, moved, (src, name) => src !== node.id || declaresPeer(target, name)
        || target.dependencies?.[name] !== undefined || target.optionalDependencies?.[name] !== undefined)
      const result = moveNodes(m, before, moved)
      joined = result.joined
      if (rebinds) {
        setMintedTarball(
          m,
          {
            name: target.name,
            version: target.version,
            patch: node.patch,
            source: node.source,
          },
          payloadOfPackumentVersion(target),
        )
      }
      // land the diagnostics on Graph.diagnostics() inside
      // the mutate transaction that performs the replace.
      rewireDiags.push(...result.rewired.map(modifyEdgeRewired))
      replacedDiags.push(...[...moved].map(([from, next]) => modifyNodeReplaced(from, next.id)))
      for (const d of [...rewireDiags, ...replacedDiags]) m.diagnostic(d)
    }).graph
    currentGraph = pruneOrphanTarballs(currentGraph, [node])

    const possiblyStranded = joined.flatMap(id => before.out(id).map(edge => moved.get(edge.dst)?.id ?? edge.dst))
    if (rebinds) {
      // The rebound node still carries the OLD version's outgoing deps. Clear
      // the dep/optional out-edges so completeTransitives rewires them from the
      // NEW manifest — else the stale deps linger and MERGE with the new set,
      // yielding an invalid node.
      const staleOut = [...currentGraph.out(targetId)]
        .filter(e => (e.kind === 'dep' || e.kind === 'optional') && !keepsLink(currentGraph, e, target, manifest))
      if (staleOut.length > 0) {
        currentGraph = currentGraph.mutate(m => {
          for (const e of staleOut) m.removeEdge(targetId, e.dst, e.kind)
        }).graph
      }
      // A dropped edge may have been its target's LAST incoming edge (e.g.
      // handlebars 4.0.0's async/optimist after the bump). Record those as
      // recentlyOrphaned: a REBIND upgrade removes NO node, so this edge-refresh
      // is the only source of the stranded closure — and a seeded pruneOrphans
      // needs that delta to retire it (rebinds yield an empty `removed`).
      possiblyStranded.push(...staleOut.map(edge => edge.dst))
    }
    for (const [from, next] of moved) {
      currentIds.set(from, next.id)
      replaced.push({ from, to: next.id })
      if (joined.includes(from)) {
        removed.push(from)
        recentlyOrphaned.add(from)
      } else added.push(next.id)
    }
    // After a collapse the existing target is still the completion frontier: its
    // newly-retargeted consumers may require the target's dependency closure to
    // be completed even though the node itself was not minted.
    recentlyAdded.add(targetId)
    // Seed every surviving child that lost its final incoming edge; the seeded
    // reference-count sweep revalidates these and supplies the full cascade.
    for (const id of possiblyStranded) {
      const child = currentGraph.getNode(id)
      if (child !== undefined && child.workspacePath === undefined && currentGraph.in(id).length === 0) {
        recentlyOrphaned.add(id)
      }
    }
    for (const d of [...rewireDiags, ...replacedDiags]) emit(d)
    currentGraph = reclaimWorkspaceId(currentGraph, node.name, node.version)
  }

  return {
    graph: currentGraph,
    added,
    removed,
    replaced,
    recentlyAdded,
    recentlyOrphaned,
    unresolved,
  }
}

/**
 * A lock that names peers in its package ids (pnpm) also links the ones a package
 * declares, and has a copy of a package for each set of peers. Completion resolves no
 * peers, so such a link stays while the new version declares the dependency the same way.
 */
function keepsLink(graph: Graph, edge: Edge, target: PackumentVersion, before: PackumentVersion | undefined): boolean {
  const dst = graph.getNode(edge.dst)!
  const name = edge.attrs?.alias ?? dst.name
  if (declaresPeer(target, name)) {
    const optional = target.peerDependenciesMeta?.[name]?.optional === true
    return optional === (edge.kind === 'optional')
      && graph.out(edge.src, 'peer').some(peer => peer.dst === edge.dst)
  }
  const optional = target.optionalDependencies?.[name] !== undefined
  if (optional !== (edge.kind === 'optional')) return false
  return keepsLocation(target, name, before) || (dst.peerContext.length > 0 && dependsOn(target, name, dst.version))
}

function keepsLocation(target: PackumentVersion, name: string, before: PackumentVersion | undefined): boolean {
  const range = declaredRange(target, name)
  return range !== undefined && namesLocation(range) && before !== undefined && range === declaredRange(before, name)
}

/** Whether a dependency is on a URL, a repository or a directory. No registry can say
 * what is there, so the link of the version before is all there is to go by. */
function namesLocation(range: string): boolean {
  return /[:/]/.test(range) && !range.startsWith('npm:')
}

function declaredRange(manifest: PackumentVersion, name: string): string | undefined {
  return manifest.optionalDependencies?.[name] ?? manifest.dependencies?.[name]
}

function dependsOn(target: PackumentVersion, name: string, version: string): boolean {
  const range = declaredRange(target, name)
  return range !== undefined && matchesRange(version, range.replace(/^npm:(?:.+@)?/, ''))
}

function declaresPeer(target: PackumentVersion, name: string): boolean {
  return target.peerDependencies?.[name] !== undefined
    || target.peerDependenciesMeta?.[name]?.optional === true
}

function matchesRange(version: string, range: string): boolean {
  if (range === '*') return true
  try {
    return semver.satisfies(version, range)
  } catch {
    return false
  }
}

function emptyResult(graph: Graph): ReplaceVersionResult {
  return {
    graph,
    added:            [],
    removed:          [],
    replaced:         [],
    recentlyAdded:    new Set(),
    recentlyOrphaned: new Set(),
    unresolved:       [],
  }
}
