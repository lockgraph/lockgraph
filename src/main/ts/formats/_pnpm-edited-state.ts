// What a pnpm lock records beside the graph, kept current through graph edits.
//
// A recorded entry stays as pnpm wrote it until an edit changes what it says.
// Shared by pnpm-v5 and the flat family (v6, v9, v13), whose state differs only
// in the fields this module passes through.

import semver from 'semver'
import {
  stripPeerContextFromNodeId,
  toTarballKey,
  type Diagnostic,
  type Edge,
  type Graph,
  type MutateResult,
  type Node,
  type NodeId,
  type TarballPayload,
} from '../graph.ts'
import { DEFAULT_NPM_REGISTRY, parse as parseResolution, registryTarballUrl, type ResolutionCanonical } from '../recipe/resolution.ts'
import { unresolvedDependencyDeclarationsOf } from '../recipe/unresolved-dependency.ts'
import type { YamlMap } from './_pnpm-yaml.ts'

/** The fields pnpm computes for an entry from the resolved tree. */
export interface PnpmTreeFields {
  /** Only `optionalDependencies` lead here, so a failed install is not an error. */
  optional?: boolean
  /** v5 and v6: `true` or `false` for development or production only, absent for both. */
  dev?: boolean
  /** Peers of the packages below that the entry itself does not provide. */
  transitivePeerDependencies?: string[]
}

interface PnpmEntryState extends PnpmTreeFields {
  snapshotKey?: string
  packageKey?: string
  hasBin?: boolean
  requiresBuild?: boolean
  engines?: Record<string, string>
  unmodeled?: { readonly entry?: YamlMap }
  /** The tarball is where the registry has it, which pnpm does not write down. */
  registryTarball?: boolean
  peerDependencies?: Record<string, string>
  peerDependenciesMeta?: Record<string, { optional?: boolean }>
  workspaceLinkDependencies?: Map<string, { slot: string; value: string }>
}

interface PnpmImporterEdgeState {
  specifier?: string
}

/** The state both pnpm cores keep. */
export interface PnpmGraphState<Entry, ImporterEdge> {
  rootId: string
  importerByPath: Map<string, string>
  nodes: Map<string, Entry>
  /** Keyed by {@link importerEdgeKey}. */
  importerEdges: Map<string, ImporterEdge>
  /** The catalog entries the importers use, each with the version it resolved to. */
  catalogs?: YamlMap
  /** The registry the reader was told a package comes from. */
  registryFor?: (packageName: string) => string | undefined
  settings?: { readonly autoInstallPeers?: boolean }
  /** The graph the lock was read into. */
  parsedGraph?: Graph
  /** The graph this state belongs to was changed after the parse. */
  edited?: boolean
  /** The parsed id of each node that an edit gave another one. */
  origins?: ReadonlyMap<NodeId, NodeId>
}

export function importerEdgeKey(edge: Edge): string {
  return `${edge.src}\0${edge.kind}\0${edge.dst}\0${edge.attrs?.alias ?? ''}`
}

/**
 * The state of the graph a mutation returns. Entries of removed nodes stay: they
 * are looked up by node, and a package whose peers move to other versions
 * finds what the lock recorded of it there.
 */
export function carryPnpmState<
  Entry extends PnpmEntryState,
  ImporterEdge,
  State extends PnpmGraphState<Entry, ImporterEdge> & { workspacePeerNames?: Map<string, unknown> },
>(state: State, result: MutateResult): State {
  const renamed = new Map<NodeId, NodeId>()
  const renamedMembers = new Map<NodeId, NodeId>()
  const origins = new Map(state.origins)
  for (const change of result.applied) {
    if (change.kind === 'node-added') origins.delete(change.subject)
    if (change.kind !== 'node-replaced' || change.previous === undefined) continue
    origins.set(change.subject, origins.get(change.previous) ?? change.previous)
    origins.delete(change.previous)
    renamed.set(change.previous, change.subject)
    if (result.graph.getNode(change.subject)?.workspacePath !== undefined) renamedMembers.set(change.previous, change.subject)
  }
  const followKeys = <V>(map: ReadonlyMap<string, V>, ids: ReadonlyMap<NodeId, NodeId>): Map<string, V> =>
    new Map([...map].map(([key, value]) => [key.split('\0').map(id => ids.get(id) ?? id).join('\0'), value]))
  const next = {
    ...state,
    edited: true,
    origins,
    ...(state.workspacePeerNames === undefined || renamed.size === 0
      ? {}
      : { workspacePeerNames: followKeys(state.workspacePeerNames, renamed) }),
  }
  if (renamedMembers.size === 0) return next

  const follow = (id: string): string => renamedMembers.get(id) ?? id
  return {
    ...next,
    rootId: follow(state.rootId),
    importerByPath: new Map([...state.importerByPath].map(([path, id]) => [path, follow(id)])),
    nodes: new Map([...state.nodes].map(([id, entry]) => [id, entry.workspaceLinkDependencies === undefined
      ? entry
      : { ...entry, workspaceLinkDependencies: followKeys(entry.workspaceLinkDependencies, renamedMembers) }])),
    importerEdges: followKeys(state.importerEdges, renamedMembers),
  }
}

/** The recorded entries that held for `source` and have no place in `target`. */
export function invalidatedPnpmState(
  state: PnpmGraphState<unknown, unknown>,
  source: Graph,
  target: Graph,
): string[] {
  const lost = (id: string): boolean => source.getNode(id) !== undefined && target.getNode(id) === undefined
  return [
    ...[...state.nodes.keys()].filter(lost),
    ...[...state.importerEdges.keys()].filter(key => {
      const [src, , dst] = key.split('\0') as [string, string, string]
      return source.getNode(src) !== undefined && source.getNode(dst) !== undefined && (lost(src) || lost(dst))
    }),
  ].sort()
}

/**
 * The state the writer reads: as recorded for a graph nobody edited, and brought
 * up to date with the edits otherwise.
 */
export function currentPnpmState<
  Entry extends PnpmEntryState,
  ImporterEdge extends PnpmImporterEdgeState,
  State extends PnpmGraphState<Entry, ImporterEdge>,
>(graph: Graph, state: State | undefined): State | undefined {
  if (state === undefined || state.edited !== true || state.parsedGraph === undefined) return state
  return {
    ...state,
    nodes: currentEntries(graph, state.parsedGraph, state),
    importerEdges: currentImporterEdges(graph, state.importerEdges),
    ...(state.catalogs === undefined ? {} : { catalogs: currentCatalogs(graph, state.parsedGraph, state.catalogs) }),
  }
}

function currentEntries<Entry extends PnpmEntryState>(
  graph: Graph,
  parsed: Graph,
  { nodes: recorded, registryFor, origins }: PnpmGraphState<Entry, unknown>,
): Map<string, Entry> {
  const registryOf = (node: Node): string => registryFor?.(node.name) ?? DEFAULT_NPM_REGISTRY
  // With `lockfileIncludeTarballUrl`, pnpm writes the registry's tarballs down too.
  const writesTarballs = [...parsed.nodes()].some(node =>
    parsed.tarballOf(node.id)?.nativeResolution === registryTarballUrl(node.name, node.version, registryOf(node)))
  const siblings = new Map<string, Entry>()
  for (const node of parsed.nodes()) {
    const entry = recorded.get(node.id)
    if (entry !== undefined && !siblings.has(packageIdentity(node))) siblings.set(packageIdentity(node), entry)
  }
  const entries = new Map<string, Entry>()
  for (const node of graph.nodes()) {
    if (node.workspacePath !== undefined) continue
    const origin = parsed.getNode(origins?.get(node.id) ?? node.id)
    const sibling = origin !== undefined && packageIdentity(origin) === packageIdentity(node)
      ? recorded.get(origin.id)
      : undefined
    const known = recorded.get(node.id) ?? movedEntry(sibling ?? siblings.get(packageIdentity(node)))
    entries.set(node.id, known === undefined
      ? newEntry(graph, node, writesTarballs ? undefined : registryOf(node)) as Entry
      : withEditedMetadata(known, graph, parsed, node))
  }

  const before = treeFields(parsed, recorded)
  const after = treeFields(graph, entries)
  for (const [id, entry] of entries) {
    // What pnpm wrote stands where the edit changes nothing about it: in a cycle of
    // packages, pnpm can find fewer peers than the tree has.
    const parsedId = before.has(id) ? id : origins?.get(id) ?? id
    const next: PnpmEntryState = { ...entry }
    for (const field of TREE_FIELDS) {
      const stands = recorded.has(parsedId)
        && String(before.get(parsedId)?.[field]) === String(after.get(id)![field])
      const value = stands ? recorded.get(parsedId)![field] : after.get(id)![field]
      delete next[field]
      if (value !== undefined) Object.assign(next, { [field]: value })
    }
    entries.set(id, next as Entry)
  }
  return entries
}

/** `entry`, with the manifest fields that an edit gave another value. */
function withEditedMetadata<Entry extends PnpmEntryState>(entry: Entry, graph: Graph, parsed: Graph, node: Node): Entry {
  const payload = graph.tarballOf(node.id)
  const before = parsed.tarball(node)
  if (payload === before) return entry
  const changed = (field: keyof TarballPayload): boolean =>
    JSON.stringify(payload?.[field]) !== JSON.stringify(before?.[field])
  const { hasBin, engines, peerDependencies, peerDependenciesMeta } = newEntry(graph, node, undefined)
  return {
    ...entry,
    ...(changed('bin') ? { hasBin } : {}),
    ...(changed('engines') ? { engines } : {}),
    ...(changed('peerDependencies') || changed('peerDependenciesMeta') ? { peerDependencies, peerDependenciesMeta } : {}),
  }
}

function packageIdentity(node: Node): string {
  return `${node.name}\0${node.version}\0${node.patch ?? ''}\0${node.source ?? ''}`
}

/** What a recorded entry says of its package, for an instance with other peers. */
function movedEntry<Entry extends PnpmEntryState>(sibling: Entry | undefined): Entry | undefined {
  if (sibling === undefined) return undefined
  const { snapshotKey: _snapshotKey, packageKey, ...entry } = sibling
  // Where the package key names the peers, it names those of the sibling.
  return (packageKey === undefined || packageKey.includes('(') || packageKey.includes('_')
    ? entry
    : { ...entry, packageKey }) as Entry
}

/**
 * The entry of a package the lock did not have, as pnpm derives it from the manifest.
 * `registry` is the one whose tarballs the lock does not write down.
 */
function newEntry(graph: Graph, node: Node, registry: string | undefined): PnpmEntryState {
  const payload = graph.tarballOf(node.id) ?? {}
  const { bin, bundledDependencies, resolution } = payload
  const engines = Object.entries(payload.engines ?? {}).filter(([, range]) => range !== '*')
  // A peer that only `peerDependenciesMeta` names is one of any version.
  const peerDependencies = {
    ...Object.fromEntries(Object.keys(payload.peerDependenciesMeta ?? {}).map(name => [name, '*'])),
    ...payload.peerDependencies,
  }
  return {
    engines: Object.fromEntries(engines),
    peerDependencies,
    peerDependenciesMeta: payload.peerDependenciesMeta,
    ...(typeof bin === 'string' || Object.keys(bin ?? {}).length > 0 ? { hasBin: true } : {}),
    ...(payload.hasInstallScript === true ? { requiresBuild: true } : {}),
    ...(bundledDependencies === undefined ? {} : { unmodeled: { entry: { bundledDependencies: [...bundledDependencies] } } }),
    ...(resolution?.type === 'tarball' && registry !== undefined
      && resolution.url === registryTarballUrl(node.name, node.version, registry)
      ? { registryTarball: true }
      : {}),
  }
}

/** The resolutions of a pnpm lock as its output says them: the tarball of a registry
 * can go unsaid, and any other is what its URL tells. */
export function writtenResolutions(
  graph: Graph,
  state: PnpmGraphState<PnpmEntryState, unknown> | undefined,
): ReadonlyMap<string, ResolutionCanonical> {
  const resolutions = new Map<string, ResolutionCanonical>()
  for (const node of graph.nodes()) {
    const resolution = graph.tarballOf(node.id)?.resolution
    if (state?.nodes.get(node.id)?.registryTarball === true) resolutions.set(toTarballKey(node), { type: 'registry' })
    else if (state?.edited === true && resolution?.type === 'tarball') {
      resolutions.set(toTarballKey(node), parseResolution(resolution.url, { sourceKind: 'pnpm-tarball' }))
    }
  }
  return resolutions
}

/**
 * The packages an edit placed where pnpm would bind peers that the graph does not.
 * An install from such a lock leaves the package without that peer, or with another
 * copy of it than its neighbours have.
 */
export function misboundPeerDiagnostics<Entry extends PnpmEntryState>(
  graph: Graph,
  state: PnpmGraphState<Entry, unknown> | undefined,
): Diagnostic[] {
  const parsed = state?.parsedGraph
  if (state === undefined || state.edited !== true || parsed === undefined) return []
  const originOf = (id: NodeId): NodeId => state.origins?.get(id) ?? id
  const linksNow = declaredLinks(graph)
  const linksBefore = declaredLinks(parsed)
  const misbound = new Map<NodeId, Set<string>>()
  const report = (id: NodeId, name: string): void => {
    misbound.set(id, (misbound.get(id) ?? new Set()).add(name))
  }
  for (const node of graph.nodes()) {
    const origin = originOf(node.id)
    const linked = linkedAs(graph, node.id)
    if (node.workspacePath === undefined && parsed.getNode(node.id) === undefined) {
      const { peerDependencies = {}, peerDependenciesMeta } = state.nodes.get(node.id) ?? {}
      const before = parsed.getNode(origin) === undefined ? undefined : linkedAs(parsed, origin)
      const declaredBefore = parsed.tarballOf(origin)?.peerDependencies ?? {}
      for (const name of Object.keys(peerDependencies)) {
        if (bindsPeer(graph, node.id, name) || name === node.name || linksNow.get(node.id)?.has(name) === true) continue
        // pnpm found nothing for the version before this one either.
        if (declaredBefore[name] !== undefined && before !== undefined && !bindsPeer(parsed, origin, name)
          && linksBefore.get(origin)?.has(name) !== true) continue
        // A package that has the peer among its dependencies too uses its own copy only
        // where nothing above has one.
        const installs = !linked.has(name)
          && state.settings?.autoInstallPeers === true && peerDependenciesMeta?.[name]?.optional !== true
        if (installs || providersOf(graph, node.id, name).size > 0) report(node.id, name)
      }
    }
    // A link that was there binds what it bound before, unless the package that has
    // the link provides that peer now, or does so no more.
    const known = new Set(parsed.out(origin).map(importerEdgeKey))
    const providesAnew = (name: string): boolean => {
      const provider = providedBy(graph, node.id, name)
      return (provider === undefined ? undefined : originOf(provider)) !== providedBy(parsed, origin, name)
    }
    for (const edge of graph.out(node.id)) {
      if (edge.kind === 'peer' || edge.kind === 'bundled') continue
      const isKnown = known.has(importerEdgeKey({ ...edge, src: origin, dst: originOf(edge.dst) }))
      for (const peer of graph.out(edge.dst, 'peer')) {
        const name = graph.getNode(peer.dst)!.name
        if (isKnown && !providesAnew(name)) continue
        const providers = providersOf(graph, node.id, name)
        const inherited = node.workspacePath !== undefined || linked.has(name) || node.name === name
          || graph.out(node.id, 'peer').some(own => own.dst === peer.dst)
        if (!inherited || providers.size !== 1 || !providers.has(stripPeerContextFromNodeId(peer.dst))) {
          report(edge.dst, name)
        }
      }
      for (const name of openPeers(graph, edge.dst, state.nodes.get(edge.dst))) {
        if ((!isKnown || providesAnew(name)) && providersOf(graph, node.id, name).size > 0) report(edge.dst, name)
      }
    }
  }
  return [...misbound].map(([subject, names]) => ({
    code: 'PNPM_PEER_MISBOUND',
    severity: 'warning',
    subject,
    message: `after this edit, pnpm binds ${[...names].sort().join(', ')} for ${subject} in another way than the graph does; `
      + 'lockgraph does not resolve peers, so an install would give the package a wrong peer or none',
    data: { peers: [...names].sort() },
  }))
}

/**
 * The dependencies that a package an edit placed declares and has no link to, because
 * no registry could say what they are. An install from the lock would leave them out.
 */
export function missingDependencyDiagnostics(
  graph: Graph,
  state: PnpmGraphState<unknown, unknown> | undefined,
): Diagnostic[] {
  if (state?.edited !== true) return []
  return graph.diagnostics().flatMap(({ code, subject, data }) => {
    if (code !== 'COMPLETION_UNRESOLVED' || typeof subject !== 'string' || graph.getNode(subject) === undefined) return []
    const { name, range, kind } = data as { name: string; range: string; kind: string }
    // pnpm leaves out an optional dependency that it cannot resolve.
    if (kind === 'optional' || linkedAs(graph, subject).has(name)) return []
    return [{
      code: 'PNPM_DEPENDENCY_MISSING',
      severity: 'warning' as const,
      subject,
      message: `${subject} depends on ${name}@${range}, which could not be resolved, so an install would leave it out`,
      data: { name, range },
    }]
  })
}

/** The entries that could not be read, and that output therefore does not have. */
export function droppedEntryDiagnostics(
  graph: Graph,
  state: PnpmGraphState<unknown, unknown> | undefined,
): Diagnostic[] {
  if (state?.edited !== true) return []
  return graph.diagnostics().filter(({ code }) => code === 'PNPM_BAD_ENTRY').map(({ subject }) => ({
    code: 'PNPM_ENTRY_DROPPED',
    severity: 'warning' as const,
    ...subject === undefined ? {} : { subject },
    message: `the entry ${JSON.stringify(subject)} could not be read, so the edited lock would not have it`,
  }))
}

/** The patches of an exact version that an edit left no package of. A frozen install
 * goes on without the patch, and any other one refuses. */
export function unusedPatchDiagnostics(
  graph: Graph,
  state: (PnpmGraphState<unknown, unknown> & { patchedDependencies?: YamlMap }) | undefined,
): Diagnostic[] {
  const { parsedGraph, patchedDependencies = {} } = state ?? {}
  if (state?.edited !== true || parsedGraph === undefined) return []
  const packagesOf = (source: Graph): Set<string> => new Set([...source.nodes()].map(node => `${node.name}@${node.version}`))
  const before = packagesOf(parsedGraph)
  const after = packagesOf(graph)
  return Object.keys(patchedDependencies).filter(key => before.has(key) && !after.has(key)).map(key => ({
    code: 'PNPM_PATCH_UNUSED',
    severity: 'warning',
    message: `the patch for ${key} applies to nothing after this edit; change patchedDependencies in the project too`,
    data: { patch: key },
  }))
}

/**
 * The dependencies of the project that an edit moved out of the range the lock records
 * for them. pnpm 10 and later refuse such a lock as outdated. An override counts, as
 * the lock records its version for the range.
 */
export function unsatisfiedRangeDiagnostics(
  graph: Graph,
  state: PnpmGraphState<PnpmEntryState, unknown> | undefined,
  rangeOf: (importer: Node, edge: Edge) => string | undefined,
): Diagnostic[] {
  const parsed = state?.parsedGraph
  if (state?.edited !== true || parsed === undefined) return []
  const diagnostics: Diagnostic[] = []
  for (const node of graph.nodes()) {
    if (node.workspacePath === undefined) continue
    const known = new Set(parsed.out(state.origins?.get(node.id) ?? node.id).map(edge => `${edge.dst}\0${edge.attrs?.range}`))
    for (const edge of graph.out(node.id)) {
      const target = graph.getNode(edge.dst)!
      if (edge.kind === 'peer' || edge.kind === 'bundled' || target.workspacePath !== undefined) continue
      const range = rangeOf(node, edge)?.replace(/^npm:(?:.+@)?/, '')
      if (range === undefined || semver.validRange(range, true) === null
        || semver.satisfies(target.version, range, true) || known.has(`${edge.dst}\0${edge.attrs?.range}`)) continue
      const name = edge.attrs?.alias ?? target.name
      diagnostics.push({
        code: 'PNPM_RANGE_UNSATISFIED',
        severity: 'warning',
        subject: node.id,
        message: `${node.workspacePath || '.'} depends on ${name}@${range}, and the edit gives it ${target.version}; `
          + 'pnpm 10 and later refuse such a lock, so change the range or the override too',
        data: { name, range, version: target.version },
      })
    }
  }
  return diagnostics
}

/** The dependencies that no edge stands for, by node, such as links to workspace members. */
function declaredLinks(graph: Graph): Map<NodeId, Set<string>> {
  const links = new Map<NodeId, Set<string>>()
  for (const { src, name } of unresolvedDependencyDeclarationsOf(graph)) {
    links.set(src, (links.get(src) ?? new Set()).add(name))
  }
  return links
}

/** The peers that `id` or a package below it declares and nothing on that path provides. */
function openPeers(graph: Graph, id: NodeId, entry: PnpmEntryState | undefined): string[] {
  const bound = new Set(graph.out(id, 'peer').map(edge => graph.getNode(edge.dst)!.name))
  const linked = linkedAs(graph, id)
  return [
    ...Object.keys(entry?.peerDependencies ?? {}).filter(name => !linked.has(name)),
    ...entry?.transitivePeerDependencies ?? [],
  ].filter(name => !bound.has(name))
}

function bindsPeer(graph: Graph, id: NodeId, name: string): boolean {
  const target = linkedAs(graph, id).get(name)
  return target !== undefined && graph.out(id, 'peer').some(edge => edge.dst === target)
}

interface Links {
  readonly byName: ReadonlyMap<string, NodeId>
  /** For a package known only by aliases, the highest version of it. */
  readonly byPackage: ReadonlyMap<string, NodeId>
}

/** A graph never changes, so what a package links is read once. */
const linksByGraph = new WeakMap<Graph, Map<NodeId, Links>>()

function linksOf(graph: Graph, id: NodeId): Links {
  const known = linksByGraph.get(graph) ?? new Map<NodeId, Links>()
  linksByGraph.set(graph, known)
  let links = known.get(id)
  if (links === undefined) {
    const byName = new Map<string, NodeId>()
    const byPackage = new Map<string, NodeId>()
    for (const edge of graph.out(id)) {
      if (edge.kind === 'peer' || edge.kind === 'bundled') continue
      const { name, version } = graph.getNode(edge.dst)!
      byName.set(edge.attrs?.alias ?? name, edge.dst)
      const highest = graph.getNode(byPackage.get(name) ?? '')
      if (highest === undefined || isHigher(version, highest.version)) byPackage.set(name, edge.dst)
    }
    links = { byName, byPackage }
    known.set(id, links)
  }
  return links
}

/** A package from a directory has its path for a version, which any other is above. */
function isHigher(version: string, than: string): boolean {
  if (semver.valid(version, true) === null) return false
  return semver.valid(than, true) === null || semver.compareLoose(version, than) > 0
}

function linkedAs(graph: Graph, id: NodeId): ReadonlyMap<string, NodeId> {
  return linksOf(graph, id).byName
}

/** What `id` links for a peer called `name`: a package of that name, or else the
 * highest version of one that it knows by an alias. */
function providedBy(graph: Graph, id: NodeId, name: string): NodeId | undefined {
  const { byName, byPackage } = linksOf(graph, id)
  return byName.get(name) ?? byPackage.get(name)
}

/** The packages a peer called `name` binds to below `id`: the nearest one on each path up. */
function providersOf(graph: Graph, id: NodeId, name: string): Set<string> {
  const providers = new Set<string>()
  const above = new Set([id])
  for (const current of above) {
    const node = graph.getNode(current)!
    const provider = providedBy(graph, current, name) ?? (node.name === name ? current : undefined)
    if (provider !== undefined) {
      providers.add(stripPeerContextFromNodeId(provider))
      continue
    }
    for (const edge of graph.in(current)) {
      if (edge.kind !== 'peer' && edge.kind !== 'bundled') above.add(edge.src)
    }
    // Where an importer has no such package, pnpm looks in the workspace root.
    if (node.workspacePath !== undefined && node.workspacePath !== '') {
      for (const root of graph.nodes()) if (root.workspacePath === '') above.add(root.id)
    }
  }
  return providers
}

function currentImporterEdges<ImporterEdge extends PnpmImporterEdgeState>(
  graph: Graph,
  recorded: ReadonlyMap<string, ImporterEdge>,
): Map<string, ImporterEdge> {
  const edges = new Map(recorded)
  for (const node of graph.nodes()) {
    if (node.workspacePath === undefined) continue
    for (const edge of graph.out(node.id)) {
      const key = importerEdgeKey(edge)
      const entry = edges.get(key)
      const range = edge.attrs?.range
      if (entry?.specifier === undefined || range === undefined || range === entry.specifier) continue
      edges.set(key, { ...entry, specifier: range })
    }
  }
  return edges
}

function currentCatalogs(graph: Graph, parsed: Graph, recorded: YamlMap): YamlMap {
  const before = catalogVersions(parsed)
  const after = catalogVersions(graph)
  const catalogs: YamlMap = {}
  for (const [catalog, entries] of Object.entries(recorded)) {
    const current = Object.entries(entries as Record<string, YamlMap>).flatMap(([name, entry]) => {
      const key = `${catalog}\0${name}`
      const versions = after.get(key)
      // An entry no importer used at the parse is there for another reason.
      if (before.get(key)?.has(entry.version as string) !== true) return [[name, entry] as const]
      if (versions === undefined) return []
      return [[name, versions.has(entry.version as string) ? entry : { ...entry, version: [...versions][0]! }] as const]
    })
    if (current.length > 0) catalogs[catalog] = Object.fromEntries(current)
  }
  return catalogs
}

/** The versions the importers resolve each `catalog:` reference to. */
function catalogVersions(graph: Graph): Map<string, Set<string>> {
  const versions = new Map<string, Set<string>>()
  for (const node of graph.nodes()) {
    if (node.workspacePath === undefined) continue
    for (const edge of graph.out(node.id)) {
      const range = edge.attrs?.range
      if (range === undefined || !range.startsWith('catalog:')) continue
      const target = graph.getNode(edge.dst)!
      const key = `${range.slice('catalog:'.length) || 'default'}\0${edge.attrs?.alias ?? target.name}`
      versions.set(key, (versions.get(key) ?? new Set()).add(target.version))
    }
  }
  return versions
}

const TREE_FIELDS = ['optional', 'dev', 'transitivePeerDependencies'] as const

interface TreeEntry {
  /** The installed packages this one links, by the name it uses for them. */
  readonly links: ReadonlyMap<string, { readonly id: NodeId; readonly optional: boolean }>
  readonly peers: ReadonlySet<string>
  /** Peers the packages below find here: its own name and those of all it links. */
  readonly provides: Set<string>
}

/** Derives the fields pnpm computes from the resolved tree, for every package. */
export function treeFields(
  graph: Graph,
  recorded: ReadonlyMap<string, PnpmEntryState>,
): Map<NodeId, PnpmTreeFields> {
  const tree = new Map<NodeId, TreeEntry>()
  const roots = { dep: [] as NodeId[], dev: [] as NodeId[], optional: [] as NodeId[] }
  const installed = (id: NodeId): boolean => graph.getNode(id)?.workspacePath === undefined
  for (const node of graph.nodes()) {
    if (node.workspacePath === undefined) {
      tree.set(node.id, treeEntry(graph, node, recorded.get(node.id), installed))
      continue
    }
    for (const edge of graph.out(node.id)) {
      if (edge.kind === 'peer' || edge.kind === 'bundled' || !installed(edge.dst)) continue
      roots[edge.kind].push(edge.dst)
    }
  }

  // A published package's link to a workspace member is a declaration, not an edge.
  for (const [src, names] of declaredLinks(graph)) for (const name of names) tree.get(src)?.provides.add(name)

  const required = reachable(tree, [...roots.dep, ...roots.dev], false)
  const production = reachable(tree, [...roots.dep, ...roots.optional], true)
  const development = reachable(tree, roots.dev, true)
  const transitive = transitivePeers(tree)
  const fields = new Map<NodeId, PnpmTreeFields>()
  for (const id of tree.keys()) {
    const peers = [...transitive.get(id)!].sort()
    fields.set(id, {
      ...(required.has(id) ? {} : { optional: true }),
      ...(production.has(id) && development.has(id) ? {} : { dev: development.has(id) }),
      ...(peers.length > 0 ? { transitivePeerDependencies: peers } : {}),
    })
  }
  return fields
}

function treeEntry(
  graph: Graph,
  node: Node,
  recorded: PnpmEntryState | undefined,
  installed: (id: NodeId) => boolean,
): TreeEntry {
  const payload = graph.tarballOf(node.id)
  const peers = new Set([
    ...Object.keys(recorded?.peerDependencies ?? payload?.peerDependencies ?? {}),
    ...Object.keys(recorded?.peerDependenciesMeta ?? payload?.peerDependenciesMeta ?? {}),
  ])
  const links = new Map<string, { id: NodeId; optional: boolean }>()
  const nameOf = (edge: Edge): string => edge.attrs?.alias ?? graph.getNode(edge.dst)!.name
  const provides = new Set([node.name])
  const edges = graph.out(node.id).filter(edge => {
    if (installed(edge.dst)) return true
    const member = recorded?.workspaceLinkDependencies?.get(`${edge.kind}\0${edge.dst}`)
    if (edge.kind !== 'peer') provides.add(member?.slot ?? nameOf(edge))
    return false
  })
  for (const edge of edges) {
    if (edge.kind === 'dep' || edge.kind === 'optional') links.set(nameOf(edge), { id: edge.dst, optional: edge.kind === 'optional' })
  }
  for (const edge of edges) {
    // The other peer edges are for what the packages below bind.
    if (edge.kind !== 'peer' || links.has(nameOf(edge)) || !peers.has(nameOf(edge))) continue
    links.set(nameOf(edge), { id: edge.dst, optional: edge.attrs?.optional === true })
  }
  for (const name of links.keys()) provides.add(name)
  return { links, peers, provides }
}

function reachable(
  tree: ReadonlyMap<NodeId, TreeEntry>,
  roots: readonly NodeId[],
  throughOptional: boolean,
): Set<NodeId> {
  const seen = new Set(roots)
  // A Set visits what is added to it while it is being read.
  for (const id of seen) {
    for (const link of tree.get(id)!.links.values()) {
      if (throughOptional || !link.optional) seen.add(link.id)
    }
  }
  return seen
}

/**
 * The peers each package leaves to those above it: what its dependencies declare or
 * leave open themselves, without the names it declares or provides.
 */
function transitivePeers(tree: ReadonlyMap<NodeId, TreeEntry>): Map<NodeId, Set<string>> {
  const open = new Map<NodeId, Set<string>>()
  const parents = new Map<NodeId, NodeId[]>()
  for (const [id, entry] of tree) {
    open.set(id, new Set())
    for (const [name, link] of entry.links) {
      if (entry.peers.has(name)) continue
      const known = parents.get(link.id)
      if (known === undefined) parents.set(link.id, [id])
      else known.push(id)
    }
  }
  const pending = new Set(tree.keys())
  for (const id of pending) {
    pending.delete(id)
    const passed = [...tree.get(id)!.peers, ...open.get(id)!]
    if (passed.length === 0) continue
    for (const parentId of parents.get(id) ?? []) {
      const parent = tree.get(parentId)!
      const names = open.get(parentId)!
      const size = names.size
      for (const name of passed) {
        if (!parent.peers.has(name) && !parent.provides.has(name)) names.add(name)
      }
      if (names.size > size) pending.add(parentId)
    }
  }
  return open
}
