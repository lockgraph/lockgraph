// A package id names the peers the package binds, so a peer that moves to another
// version takes along every package that binds it, and those that bind them in turn.

import {
  serializeNodeId,
  stripPeerContextFromNodeId,
  type Edge,
  type EdgeTriple,
  type Graph,
  type Mutator,
  type Node,
  type NodeId,
} from '../graph.ts'
import { unresolvedDependencyData, unresolvedDependencyDeclarationOf } from '../recipe/unresolved-dependency.ts'

/**
 * The nodes that change when `node` moves to `version`, itself first, each as it is
 * afterwards. `dropped` has the peers that some of them no longer bind.
 */
export function movedToVersion(
  graph: Graph,
  node: Node,
  version: string,
  dropped: ReadonlyMap<NodeId, ReadonlySet<NodeId>>,
): Map<NodeId, Node> {
  const from = stripPeerContextFromNodeId(node.id)
  const to = serializeNodeId(node.name, version, [], node.patch, node.source)
  const affected = new Set([node.id, ...dropped.keys()])
  // A Set visits what is added to it while it is being read.
  for (const id of affected) {
    for (const edge of graph.in(id)) {
      if (edge.kind === 'peer' && graph.getNode(edge.src)!.workspacePath === undefined) affected.add(edge.src)
    }
  }

  const nodes = new Map<NodeId, Node>()
  const visiting = new Set<NodeId>()
  const movedNode = (id: NodeId): Node => {
    const known = nodes.get(id)
    if (known !== undefined) return known
    visiting.add(id)
    const current = graph.getNode(id)!
    const targets = new Map(graph.out(id, 'peer')
      .filter(edge => affected.has(edge.dst))
      .map(edge => [stripPeerContextFromNodeId(edge.dst), edge.dst]))
    const peerContext = current.peerContext
      .filter(peer => dropped.get(id)?.has(stripPeerContextFromNodeId(peer)) !== true)
      .map(peer => {
        const target = targets.get(stripPeerContextFromNodeId(peer))
        if (target === undefined) return peer
        // Packages that bind each other name one another only by version.
        return peer === target && !visiting.has(target) ? movedNode(target).id : renamedPeer(peer, from, to)
      })
    const base = id === node.id ? to : stripPeerContextFromNodeId(id)
    const next = { ...current, id: base + peerContext.map(peer => `(${peer})`).join(''), peerContext }
    if (id === node.id) next.version = version
    visiting.delete(id)
    nodes.set(id, next)
    return next
  }
  const moved = new Map<NodeId, Node>()
  for (const id of affected) if (movedNode(id).id !== id) moved.set(id, movedNode(id))
  return moved
}

/** `peer` may name the peers of the package it stands for, at any depth. */
function renamedPeer(peer: NodeId, from: NodeId, to: NodeId): NodeId {
  return peer.split(/([()])/).map(part => part === from ? to : part).join('')
}

/**
 * The peers, by node, that nothing binds any more once `node` is of a version that
 * declares only what `declaresPeer` and `dependsOn` say. A package names the peers
 * that those below it leave open, so its dependents can lose the same ones.
 */
export function peersDropped(
  graph: Graph,
  node: Node,
  declaresPeer: (name: string) => boolean,
  dependsOn: (name: string, version: string) => boolean,
): Map<NodeId, Set<NodeId>> {
  const dropped = new Map<NodeId, Set<NodeId>>()
  const pending = [node.id]
  for (const id of pending) {
    const links = graph.out(id).filter(isLink)
    const binds = (peer: Edge): boolean => {
      const { name, workspacePath } = graph.getNode(peer.dst)!
      // The lock knows a member by its directory, not by the name a peer has.
      if (workspacePath !== undefined) return true
      if (id === node.id ? declaresPeer(name) : recordsPeer(graph, id, name)) return true
      return links.some(link => (id !== node.id || dependsOn(link.attrs?.alias ?? graph.getNode(link.dst)!.name, graph.getNode(link.dst)!.version))
        && graph.out(link.dst, 'peer').some(below => below.dst === peer.dst)
        && dropped.get(link.dst)?.has(stripPeerContextFromNodeId(peer.dst)) !== true)
    }
    const peers = graph.out(id, 'peer').filter(peer => !binds(peer))
      .map(peer => stripPeerContextFromNodeId(peer.dst))
      .filter(peer => dropped.get(id)?.has(peer) !== true)
    if (peers.length === 0) continue
    dropped.set(id, new Set([...dropped.get(id) ?? [], ...peers]))
    for (const parent of graph.in(id)) {
      if (isLink(parent) && graph.getNode(parent.src)!.workspacePath === undefined) pending.push(parent.src)
    }
  }
  return dropped
}

function recordsPeer(graph: Graph, id: NodeId, name: string): boolean {
  const { peerDependencies, peerDependenciesMeta } = graph.tarballOf(id) ?? {}
  return peerDependencies?.[name] !== undefined || peerDependenciesMeta?.[name] !== undefined
}

function isLink(edge: Edge): boolean {
  return edge.kind !== 'peer' && edge.kind !== 'bundled'
}

/**
 * Applies `moved`. A node whose new id is taken joins the one that has it.
 * Returns the edges that point there now, and the ids that are gone.
 */
export function moveNodes(
  m: Mutator,
  graph: Graph,
  moved: ReadonlyMap<NodeId, Node>,
): { readonly rewired: readonly EdgeTriple[]; readonly joined: readonly NodeId[] } {
  const taken = new Set<NodeId>()
  const joined = new Set<NodeId>()
  for (const [id, next] of moved) {
    if (graph.getNode(next.id) !== undefined || taken.has(next.id)) joined.add(id)
    else taken.add(next.id)
  }
  const idOf = (id: NodeId): NodeId => joined.has(id) ? id : moved.get(id)?.id ?? id

  for (const [id, next] of moved) if (!joined.has(id)) m.replaceNode(id, next)

  const rewired: EdgeTriple[] = []
  const known = new Set<string>()
  for (const id of joined) {
    const target = moved.get(id)!.id
    for (const edge of graph.in(id)) {
      m.removeEdge(idOf(edge.src), id, edge.kind)
      if (joined.has(edge.src)) continue
      // An alias is part of what makes an edge, so aliased siblings both follow.
      const key = `${edge.src}\0${edge.kind}\0${target}\0${edge.attrs?.alias ?? ''}`
      const exists = graph.out(edge.src).some(other => idOf(other.dst) === target
        && other.kind === edge.kind && other.attrs?.alias === edge.attrs?.alias)
      if (exists || known.has(key)) continue
      known.add(key)
      m.addEdge(idOf(edge.src), target, edge.kind, edge.attrs)
      rewired.push({ src: idOf(edge.src), dst: target, kind: edge.kind })
    }
  }
  for (const id of joined) m.removeNode(id)
  return { rewired, joined: [...joined] }
}

/**
 * Has the dependencies that no edge stands for, such as a package's link to a
 * workspace member, follow the nodes in `moved`. `keeps` tells which of them stay.
 */
export function moveDeclarations(
  m: Mutator,
  graph: Graph,
  moved: ReadonlyMap<NodeId, Node>,
  keeps: (src: NodeId, name: string) => boolean,
): void {
  for (const diagnostic of graph.diagnostics()) {
    const declaration = unresolvedDependencyDeclarationOf(diagnostic)
    const next = declaration === undefined ? undefined : moved.get(declaration.src)
    if (declaration === undefined || next === undefined || !keeps(declaration.src, declaration.name)) continue
    m.diagnostic({
      ...diagnostic,
      subject: next.id,
      message: diagnostic.message.split(declaration.src).join(next.id),
      data: unresolvedDependencyData({ ...declaration, src: next.id }),
    })
  }
}
