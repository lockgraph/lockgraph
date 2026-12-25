// Where each package entry of a bun text lock goes.
//
// A `packages` key is an install directory: `a/b` is node_modules/a/node_modules/b.
// bun computes the whole tree from the resolved graph every time it writes a lock,
// so one edited dependency can move entries that no edit touched. `hoistPackages`
// is that computation. `layoutPackages` runs it on the graph as parsed and on the
// graph as edited, and applies the difference to the keys the lock had: a lock bun
// wrote gets what bun would write, and a key bun would have placed elsewhere (a
// hand-edited lock, an older bun) stays put unless the edit is about it.

import semver from 'semver'
import type { Edge, Graph, Node, NodeId } from '../graph.ts'
import { cmpStr } from './_npm-flat-types.ts'
import { oneEdgePerName } from './_one-edge-per-name.ts'

/** `packages` keys and the package at each, `undefined` once an edit removed it. */
export type BunSlots = ReadonlyMap<string, NodeId | undefined>

export interface BunLayoutInput {
  readonly graph: Graph
  readonly rootId: NodeId | undefined
  /** The key a workspace member resolves its dependencies from. */
  readonly memberKey: (member: Node) => string
  /** The peers a package declares, by name. bun keeps them as data, with no graph edge. */
  readonly declaredPeers: (id: NodeId) => ReadonlyMap<string, string>
  /** The package a declared peer resolved to in the lock, while the graph still has it. */
  readonly lockedPeer: (id: NodeId, name: string) => NodeId | undefined
  /** The dependency ships inside the package's own archive. */
  readonly isBundled: (id: NodeId, name: string) => boolean
}

type DependencyKind = 'workspace' | 'dev' | 'optional' | 'dep' | 'peer'

interface Dependency {
  readonly name: string
  readonly kind: DependencyKind
  readonly range: string
  readonly target: NodeId
  readonly bundled: boolean
  /** The root project declares it. */
  readonly byRoot: boolean
}

/** One `node_modules` directory. */
interface Directory {
  readonly key: string
  /** The package it belongs to. */
  readonly owner: NodeId | undefined
  readonly parent: Directory | undefined
  readonly held: Map<string, Dependency>
}

interface Visit {
  readonly parent: Directory
  readonly dependency: Dependency
  /** Nothing below hoists above this directory. */
  readonly ceiling: Directory
}

// The order in which bun visits a package's dependencies; names break a tie.
const VISIT_ORDER: Readonly<Record<DependencyKind, number>> = {
  workspace: 0, dev: 1, optional: 2, dep: 3, peer: 4,
}

/**
 * Splits a `packages` key into install directories. A scoped name (`@foo/bar`) is
 * one directory of two parts.
 */
export function packagesKeySegments(key: string): string[] {
  const parts = key === '' ? [] : key.split('/')
  const segments: string[] = []
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i] as string
    segments.push(part.startsWith('@') && i + 1 < parts.length ? `${part}/${parts[++i] as string}` : part)
  }
  return segments
}

/** bun's order of `packages` keys: by depth, then by parent key, then by name. */
export function comparePackagesKeys(a: string, b: string): number {
  const left = packagesKeySegments(a)
  const right = packagesKeySegments(b)
  if (left.length !== right.length) return left.length - right.length
  const leftName = left.pop() ?? ''
  const rightName = right.pop() ?? ''
  return cmpStr(left.join('/'), right.join('/')) || cmpStr(leftName, rightName)
}

/** What a dependency `name` of the package at `consumerKey` resolves to: the nearest entry above. */
export function findUp<T>(
  entries: Pick<ReadonlyMap<string, T>, 'get'>,
  consumerKey: string,
  name: string,
): T | undefined {
  const segments = packagesKeySegments(consumerKey)
  for (let depth = segments.length; depth >= 0; depth--) {
    const held = entries.get([...segments.slice(0, depth), name].join('/'))
    if (held !== undefined) return held
  }
  return undefined
}

/**
 * The tree bun builds for a graph. It goes breadth-first from the root, whose
 * dependencies include every workspace member. Each dependency rises to the top
 * level, or, when a directory on the way holds another package under its name,
 * stays directly under its consumer; it never stops halfway.
 */
export function hoistPackages(input: BunLayoutInput): ReadonlyMap<string, NodeId> {
  const dependenciesById = new Map<NodeId, readonly Dependency[]>()
  const dependenciesOf = (id: NodeId): readonly Dependency[] => {
    const known = dependenciesById.get(id)
    if (known !== undefined) return known
    const dependencies = visitOrder(collectDependencies(input, id))
    dependenciesById.set(id, dependencies)
    return dependencies
  }

  const top: Directory = { key: '', owner: input.rootId, parent: undefined, held: new Map() }
  const entries = new Map<string, NodeId>()
  const queue: Visit[] = []
  const fill = (directory: Directory, dependencies: readonly Dependency[], ceiling: Directory): void => {
    for (const dependency of dependencies) {
      const staysPut = dependency.bundled || isFolder(input.graph, dependency.target)
      // Two packages that never hoist can depend on each other.
      if (staysPut && isInside(directory, dependency.target)) continue
      const destination = staysPut ? directory : destinationOf(input.graph, directory, dependency, ceiling)
      if (destination === undefined) continue
      destination.held.set(dependency.name, dependency)
      entries.set(join(destination.key, dependency.name), dependency.target)
      if (dependenciesOf(dependency.target).length > 0) {
        queue.push({ parent: destination, dependency, ceiling: dependency.bundled ? destination : ceiling })
      }
    }
  }

  const members: Dependency[] = [...input.graph.nodes()]
    .filter(node => node.workspacePath !== undefined && node.id !== input.rootId)
    .map(member => ({
      name: input.memberKey(member),
      kind: 'workspace',
      range: '',
      target: member.id,
      bundled: false,
      byRoot: true,
    }))
  const own = input.rootId === undefined ? [] : dependenciesOf(input.rootId)
  fill(top, visitOrder([...members, ...own]), top)
  for (let next = 0; next < queue.length; next++) {
    const { parent, dependency, ceiling } = queue[next]!
    const directory: Directory = {
      key: join(parent.key, dependency.name), owner: dependency.target, parent, held: new Map(),
    }
    fill(directory, dependenciesOf(dependency.target), ceiling)
  }
  return entries
}

/**
 * The keys to write after an edit and the package each one holds, in bun's order.
 *
 * @param locked the lock's own keys
 * @param before `hoistPackages` of the graph as parsed
 * @param input the graph as edited
 */
export function layoutPackages(
  locked: BunSlots,
  before: BunSlots,
  input: BunLayoutInput,
): ReadonlyMap<string, NodeId> {
  const after = hoistPackages(input)
  const dropped = [...before.keys()].filter(key => !after.has(key))
  const moved = [...after].filter(([key, id]) => before.get(key) !== id)
  const edited = new Map<string, NodeId>()
  for (const [key, id] of locked) if (id !== undefined) edited.set(key, id)
  for (const key of dropped) edited.delete(key)
  for (const [key, id] of moved) edited.set(key, id)
  const unchanged = dropped.length === 0 && moved.length === 0
  const layout = unchanged || resolvesEverything(edited, input) ? edited : after
  return new Map([...layout].sort(([a], [b]) => comparePackagesKeys(a, b)))
}

function collectDependencies(input: BunLayoutInput, id: NodeId): Dependency[] {
  const { graph } = input
  const byRoot = id === input.rootId
  const isMember = graph.getNode(id)?.workspacePath !== undefined
  const byName = new Map<string, Dependency>()
  const add = (name: string, kind: DependencyKind, range: string, target: NodeId): void => {
    if (byName.has(name)) return
    byName.set(name, { name, kind, range, target, byRoot, bundled: !isMember && input.isBundled(id, name) })
  }
  const edges = oneEdgePerName(graph, graph.out(id))
    .filter(edge => !isMemberLink(input, edge))
    .sort((a, b) => VISIT_ORDER[kindOf(a)] - VISIT_ORDER[kindOf(b)])
  for (const edge of edges) add(nameInConsumer(graph, edge), kindOf(edge), edge.attrs?.range ?? '*', edge.dst)
  for (const [name, range] of input.declaredPeers(id)) {
    const target = input.lockedPeer(id, name) ?? choosePeer(input, name, range)
    if (target !== undefined) add(name, 'peer', range, target)
  }
  return [...byName.values()]
}

// The installed package a peer of a newly added package resolves to: the project's
// own choice, else the newest version in its range.
function choosePeer({ graph, rootId }: BunLayoutInput, name: string, range: string): NodeId | undefined {
  const byRoot = rootId === undefined
    ? undefined
    : graph.out(rootId).find(edge => nameInConsumer(graph, edge) === name)
  if (byRoot !== undefined) return byRoot.dst
  return graph.byName(name)
    .map(id => graph.getNode(id)!)
    .filter(node => satisfies(node.version, range))
    .sort((a, b) => semver.rcompare(a.version, b.version))[0]?.id
}

/** Every dependency an edge names finds one of its targets in `entries`. */
function resolvesEverything(entries: ReadonlyMap<string, NodeId>, input: BunLayoutInput): boolean {
  const { graph, rootId } = input
  const consumers = new Map(entries)
  for (const node of graph.nodes()) {
    if (node.workspacePath !== undefined) consumers.set(node.id === rootId ? '' : input.memberKey(node), node.id)
  }
  for (const [key, id] of consumers) {
    const targets = new Map<string, Set<NodeId>>()
    for (const edge of graph.out(id)) {
      if (kindOf(edge) === 'peer' || isMemberLink(input, edge)) continue
      const name = nameInConsumer(graph, edge)
      targets.set(name, (targets.get(name) ?? new Set()).add(edge.dst))
    }
    for (const [name, accepted] of targets) {
      const found = findUp(entries, key, name)
      if (found === undefined || !accepted.has(found)) return false
    }
  }
  return true
}

// The directory that takes the dependency, or `undefined` when one on the way up
// already provides it.
function destinationOf(
  graph: Graph,
  consumer: Directory,
  dependency: Dependency,
  ceiling: Directory,
): Directory | undefined {
  let highest = consumer
  for (let directory: Directory | undefined = consumer; directory !== undefined; directory = directory.parent) {
    const held = directory.held.get(dependency.name)
    if (held !== undefined) {
      const provided = held.target === dependency.target
        || (dependency.kind === 'peer' && acceptsPeer(graph, directory, held, dependency))
      // The consumer's own directory can hold the name already, for another
      // dependency that rose to it. bun then keeps the one it has.
      return provided || directory === consumer ? undefined : consumer
    }
    highest = directory
    if (directory === ceiling) break
  }
  return highest
}

// A version the user chose at the root serves every peer, whatever its range.
function acceptsPeer(graph: Graph, directory: Directory, held: Dependency, peer: Dependency): boolean {
  return (directory.parent === undefined && held.byRoot)
    || satisfies(graph.getNode(held.target)?.version, peer.range)
}

function satisfies(version: string | undefined, range: string): boolean {
  return semver.valid(version) !== null && semver.satisfies(version!, range)
}

// bun links a member rather than installing it, so its entry serves every consumer.
function isMemberLink(input: BunLayoutInput, edge: Edge): boolean {
  const target = input.graph.getNode(edge.dst)
  if (target?.workspacePath === undefined) return false
  return edge.attrs?.range?.startsWith('workspace:') === true
    || nameInConsumer(input.graph, edge) === input.memberKey(target)
}

function isInside(directory: Directory, id: NodeId): boolean {
  for (let above: Directory | undefined = directory; above !== undefined; above = above.parent) {
    if (above.owner === id) return true
  }
  return false
}

// A `file:` directory. A `file:` archive is installed like any other package.
function isFolder(graph: Graph, id: NodeId): boolean {
  const version = graph.getNode(id)?.version
  return version?.startsWith('file:') === true && !/\.(?:tgz|tar\.gz|tar)$/.test(version)
}

function nameInConsumer(graph: Graph, edge: Edge): string {
  return edge.attrs?.alias ?? graph.getNode(edge.dst)!.name
}

function kindOf(edge: Edge): DependencyKind {
  return edge.kind === 'bundled' ? 'dep' : edge.kind
}

function join(parent: string, name: string): string {
  return parent === '' ? name : `${parent}/${name}`
}

function visitOrder(dependencies: readonly Dependency[]): readonly Dependency[] {
  return [...dependencies].sort((a, b) => VISIT_ORDER[a.kind] - VISIT_ORDER[b.kind] || cmpStr(a.name, b.name))
}
