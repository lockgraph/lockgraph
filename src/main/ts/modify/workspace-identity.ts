// A workspace member and an installed package can share one `<name>@<version>`:
// a member `backend` with no version is `backend@0.0.0`, and so is a registry
// package `backend@0.0.0`. One NodeId cannot hold both. The workspace takes a
// `+src=` discriminator derived from its path while the collision lasts, and the
// installed copy keeps the bare id (bun-text parse applies the same rule). These
// helpers keep that rule through a mutation that moves an installed copy.

import { serializeNodeId, type Graph, type NodeId } from '../graph.ts'
import { workspaceSourceDiscriminator } from '../recipe/resolution.ts'

/**
 * Before an installed copy moves onto `id`: if a workspace holds `id`, the
 * workspace takes its `+src=` id, so the copy gets the bare one instead of
 * being merged into the workspace.
 */
export function yieldWorkspaceId(graph: Graph, id: NodeId): Graph {
  const holder = graph.getNode(id)
  if (holder === undefined || holder.workspacePath === undefined || holder.source !== undefined) return graph
  const source = workspaceSourceDiscriminator(holder.workspacePath)
  const renamed = {
    ...holder,
    id: serializeNodeId(holder.name, holder.version, holder.peerContext, holder.patch, source),
    source,
  }
  return graph.mutate(m => { m.replaceNode(holder.id, renamed) }).graph
}

/**
 * After an installed copy leaves `<name>@<version>`: a workspace that took a
 * `+src=` id for it takes the bare id back, once no installed copy holds it.
 */
export function reclaimWorkspaceId(graph: Graph, name: string, version: string): Graph {
  for (const id of graph.byName(name)) {
    const node = graph.getNode(id)
    if (node === undefined || node.version !== version || node.workspacePath === undefined) continue
    if (node.source !== workspaceSourceDiscriminator(node.workspacePath)) continue
    const bare = serializeNodeId(node.name, node.version, node.peerContext, node.patch)
    if (graph.getNode(bare) !== undefined) return graph
    const { source: _source, ...rest } = node
    return graph.mutate(m => { m.replaceNode(node.id, { ...rest, id: bare }) }).graph
  }
  return graph
}
