// Peer snapshots of the pnpm v13 lockfile.
//
// A v9 lock names every instance of a package by a peer suffix
// (`react-dom@18.0.0(react@18.0.0)`) and repeats it in each reference. A v13 lock
// writes `react-dom@18.0.0` everywhere and lists, per package, the peers each
// instance is bound to. Which instance a reference means follows from the
// referrer's own bindings; only where that would pick another instance does the
// reference name the bindings itself (`with`).
//
// `rebuildPeerGraph` is the reader: it picks the instance of every reference and
// computes its v9 key. `namePeerSnapshots` is the writer: it drops the suffixes,
// rebuilds, and adds `with` where the rebuilt lock differs. Both follow pnpm's own
// algorithm step by step, because pnpm repeats it when it reads the file.

import { createHash } from 'node:crypto'

// === TYPES ==================================================================

/** A reference without peer groups, and the bindings that name one instance. */
export interface PeerRef {
  readonly version: string
  readonly with?: ReadonlyMap<string, PeerRef>
}

export type PeerRefs = Map<string, PeerRef>

/** One instance of a package, as a v13 lock describes it. */
export interface PeerSnapshot {
  id?: string
  dependencies: PeerRefs
  optionalDependencies: PeerRefs
  /** Bound peers the package declares itself. */
  peers: PeerRefs
  /** Bound peers that only a dependency below declares. */
  below: PeerRefs
  /** Unbound peer names, where they differ from what the graph implies. */
  unbound?: readonly string[]
  optional: boolean
}

/** One instance of a package, as a v9 `snapshots` entry describes it. */
export interface SuffixedSnapshot {
  readonly id?: string
  readonly dependencies: ReadonlyMap<string, string>
  readonly optionalDependencies: ReadonlyMap<string, string>
  readonly transitivePeerDependencies?: readonly string[]
  readonly optional: boolean
}

/** What the suffixes depend on besides the snapshots. */
export interface PeerRules {
  /** The peers a package declares: name → whether it is optional. */
  readonly declared: (packageKey: string) => ReadonlyMap<string, boolean> | undefined
  /** The `(patch_hash=…)` group of a patched package, or ''. */
  readonly patchGroup: (packageKey: string) => string
  readonly dedupePeers: boolean
  readonly maxSuffixLength: number
  /** The groups behind each hashed suffix met so far, by hash. */
  readonly peerHashes: Map<string, readonly string[]>
}

/** Raised where the instances of a lock cannot be named so that reading them back gives the same graph. */
export class PeerNamingError extends Error {}

export type PeerImporters = ReadonlyMap<string, ReadonlyMap<string, PeerRef>>
export type SuffixedImporters = ReadonlyMap<string, ReadonlyMap<string, string>>

// === REFERENCES =============================================================

/** Where the trailing `(…)` groups of a key or reference begin. */
function groupsStart(text: string): number {
  let start = text.length
  while (start > 0 && text[start - 1] === ')') {
    let depth = 0
    let at = start - 1
    for (; at >= 0; at--) {
      if (text[at] === ')') depth++
      else if (text[at] === '(' && --depth === 0) break
    }
    if (at < 0) return start
    start = at
  }
  return start
}

export function withoutPeerGroups(text: string): string {
  return text.endsWith(')') ? text.slice(0, groupsStart(text)) : text
}

/** The bodies of the trailing `(…)` groups, patch markers left out. */
function peerGroupsOf(text: string): string[] {
  const groups: string[] = []
  let depth = 0
  let start = 0
  for (let at = groupsStart(text); at < text.length; at++) {
    if (text[at] === '(' && depth++ === 0) start = at + 1
    else if (text[at] === ')' && --depth === 0) groups.push(text.slice(start, at))
  }
  return groups.filter(group => !group.startsWith('patch_hash='))
}

/** `name` of a `name@version` text; the scope's `@` does not separate. */
export function packageNameOf(key: string): string {
  const at = key.indexOf('@', 1)
  return at < 0 ? key : key.slice(0, at)
}

const isLink = (reference: string): boolean => reference.startsWith('link:')

/** Whether a reference names another package (`name@version`), not a version. */
export function isAliasReference(reference: string): boolean {
  if (reference.startsWith('@')) return true
  const at = reference.indexOf('@')
  if (at < 0) return false
  const other = reference.search(/[(:]/)
  return other < 0 || at < other
}

/** The key a reference under `alias` points to; undefined for a link. */
function keyOf(alias: string, reference: string): string | undefined {
  if (isLink(reference)) return undefined
  return isAliasReference(reference) ? reference : `${alias}@${reference}`
}

/** `reference`, pointing at the instance `key` of the same package. */
function pointAt(reference: string, key: string): string {
  if (isLink(reference)) return reference
  return isAliasReference(reference) ? key : key.slice(packageNameOf(key).length + 1)
}

const cmp = (left: string, right: string): number => (left < right ? -1 : left > right ? 1 : 0)

/** pnpm orders package names by scope first, unscoped names leading. */
function comparePackageNames(left: string, right: string): number {
  const scope = (name: string) => (name.startsWith('@') ? name.slice(0, name.indexOf('/')) : '')
  return cmp(scope(left), scope(right)) || cmp(left, right)
}

/** One text per distinct reference, for comparing. */
function refText(reference: PeerRef): string {
  if (reference.with === undefined) return reference.version
  const bindings = [...reference.with].sort((a, b) => cmp(a[0], b[0])).map(([name, bound]) => [name, refText(bound)])
  return `${reference.version}${JSON.stringify(bindings)}`
}

export const sameRef = (left: PeerRef, right: PeerRef): boolean => refText(left) === refText(right)

/** Whether `wanted`, one entry of a `with`, describes the binding `bound`. */
function namesBinding(wanted: PeerRef, bound: PeerRef): boolean {
  if (wanted.version !== withoutPeerGroups(bound.version)) return false
  if (wanted.with === undefined) return true
  return bound.with === undefined
    ? wanted.with.size === 0
    : refText({ version: '', with: wanted.with }) === refText({ version: '', with: bound.with })
}

// === COMPONENTS =============================================================

interface Components {
  /** Each component follows every component it has an edge to. */
  readonly members: number[][]
  readonly of: number[]
}

/** Strongly connected components (Tarjan), without recursion. */
function componentsOf(count: number, neighbours: (node: number) => readonly number[]): Components {
  const members: number[][] = []
  const of = new Array<number>(count).fill(-1)
  const order = new Array<number>(count).fill(-1)
  const low = new Array<number>(count).fill(0)
  const open: number[] = []
  let next = 0
  for (let root = 0; root < count; root++) {
    if (order[root] !== -1) continue
    const path: Array<{ node: number; edges: readonly number[]; at: number }> = []
    const enter = (node: number): void => {
      order[node] = low[node] = next++
      open.push(node)
      path.push({ node, edges: neighbours(node), at: 0 })
    }
    enter(root)
    while (path.length > 0) {
      const frame = path[path.length - 1]!
      if (frame.at < frame.edges.length) {
        const to = frame.edges[frame.at++]!
        if (order[to] === -1) enter(to)
        else if (of[to] === -1) low[frame.node] = Math.min(low[frame.node]!, order[to]!)
        continue
      }
      path.pop()
      const parent = path[path.length - 1]
      if (parent !== undefined) low[parent.node] = Math.min(low[parent.node]!, low[frame.node]!)
      if (low[frame.node] !== order[frame.node]) continue
      const component = open.splice(open.lastIndexOf(frame.node))
      for (const node of component) of[node] = members.length
      members.push(component)
    }
  }
  return { members, of }
}

// === READ: PICK THE INSTANCES ===============================================

/** The instance a peer is bound to, a linked project, or a package the lock lacks. */
type Provider =
  | { readonly kind: 'snapshot'; readonly sid: number }
  | { readonly kind: 'link'; readonly path: string }
  | { readonly kind: 'missing'; readonly pair: string }

type Referrer = { readonly importer: string } | { readonly sid: number }

interface Instances { readonly start: number; readonly count: number }

export interface PeerGraph {
  /** Package key per snapshot id. */
  readonly packages: readonly string[]
  readonly entries: readonly PeerSnapshot[]
  readonly instances: ReadonlyMap<string, Instances>
  readonly importers: PeerImporters
  readonly children: ReadonlyMap<string, number>[]
  readonly importerChildren: Map<string, ReadonlyMap<string, number>>
  readonly providers: ReadonlyMap<string, Provider>[]
  /** The v9 `snapshots` key per snapshot id. */
  readonly keys: string[]
}

/** Every binding of an instance: its own peers, then those from below. */
function* bindingsOf(entry: PeerSnapshot): Iterable<[string, PeerRef]> {
  yield* entry.peers
  yield* entry.below
}

export function rebuildPeerGraph(
  snapshots: ReadonlyMap<string, readonly PeerSnapshot[]>,
  importers: PeerImporters,
  rules: PeerRules,
): PeerGraph {
  const packages: string[] = []
  const entries: PeerSnapshot[] = []
  const instances = new Map<string, Instances>()
  for (const [key, list] of snapshots) {
    instances.set(key, { start: packages.length, count: list.length })
    for (const entry of list) {
      packages.push(key)
      entries.push(entry)
    }
  }
  const graph: PeerGraph = {
    packages, entries, instances, importers, children: [], importerChildren: new Map(), providers: [], keys: [],
  }
  for (let sid = 0; sid < entries.length; sid++) {
    const { dependencies, optionalDependencies } = entries[sid]!
    graph.children.push(chooseAll(graph, [...dependencies, ...optionalDependencies], { sid }))
  }
  for (const [importer, references] of importers) {
    graph.importerChildren.set(importer, chooseAll(graph, [...references], { importer }))
  }
  const ancestry: Ancestry = { parents: parentsOf(graph), linked: new Map() }
  for (let sid = 0; sid < entries.length; sid++) {
    const providers = new Map<string, Provider>()
    for (const [name, reference] of bindingsOf(entries[sid]!)) {
      providers.set(name, providerOf(graph, ancestry, sid, name, reference))
    }
    graph.providers.push(providers)
  }
  buildKeys(graph, rules)
  return graph
}

function chooseAll(graph: PeerGraph, references: Array<[string, PeerRef]>, referrer: Referrer): ReadonlyMap<string, number> {
  const chosen = new Map<string, number>()
  for (const [alias, reference] of references.sort((a, b) => comparePackageNames(a[0], b[0]))) {
    const sid = choose(graph, alias, reference, referrer)
    if (sid !== undefined && !chosen.has(alias)) chosen.set(alias, sid)
  }
  return chosen
}

function instancesOf(graph: PeerGraph, alias: string, reference: PeerRef): Instances | undefined {
  const key = keyOf(alias, reference.version)
  return key === undefined ? undefined : graph.instances.get(withoutPeerGroups(key))
}

function choose(graph: PeerGraph, alias: string, reference: PeerRef, referrer: Referrer): number | undefined {
  const candidates = instancesOf(graph, alias, reference)
  if (candidates === undefined) return undefined
  if (candidates.count === 1) return candidates.start
  return instanceNamed(graph, candidates, reference) ?? instanceInScope(graph, candidates, referrer)
}

/** The instance `with` describes: it has every binding named, and the fewest others. */
function instanceNamed(graph: PeerGraph, { start, count }: Instances, reference: PeerRef): number | undefined {
  if (reference.with === undefined) return undefined
  let found: number | undefined
  let fewest = Infinity
  for (let sid = start; sid < start + count; sid++) {
    const { peers, below } = graph.entries[sid]!
    const size = peers.size + below.size
    if (size >= fewest) continue
    const named = [...reference.with].every(([name, wanted]) =>
      [peers.get(name), below.get(name)].some(bound => bound !== undefined && namesBinding(wanted, bound)))
    if (!named) continue
    found = sid
    fewest = size
  }
  return found
}

/**
 * The instance that fits the referrer: none of its bindings contradicts what the
 * referrer sees under that name, most agree, and fewest are unknown to it.
 */
function instanceInScope(graph: PeerGraph, { start, count }: Instances, referrer: Referrer): number {
  let found = start
  let best: { agreeing: number; absent: number } | undefined
  for (let sid = start; sid < start + count; sid++) {
    let agreeing = 0
    let absent = 0
    let disagrees = false
    for (const [name, bound] of bindingsOf(graph.entries[sid]!)) {
      const agrees = agreesInScope(graph, referrer, name, bound)
      if (agrees === undefined) absent++
      else if (agrees) agreeing++
      else {
        disagrees = true
        break
      }
    }
    if (disagrees) continue
    if (best !== undefined && (agreeing < best.agreeing || (agreeing === best.agreeing && absent >= best.absent))) continue
    best = { agreeing, absent }
    found = sid
  }
  return found
}

/** undefined where the referrer sees nothing under `name`. */
function agreesInScope(graph: PeerGraph, referrer: Referrer, name: string, bound: PeerRef): boolean | undefined {
  if ('importer' in referrer) {
    const seen = graph.importers.get(referrer.importer)?.get(name)
    return seen === undefined ? undefined : sameTarget(name, seen, bound)
  }
  const entry = graph.entries[referrer.sid]!
  const seen = entry.dependencies.get(name) ?? entry.optionalDependencies.get(name)
    ?? entry.peers.get(name) ?? entry.below.get(name)
  if (seen !== undefined) return sameTarget(name, seen, bound)
  const own = graph.packages[referrer.sid]!
  return packageNameOf(own) === name && bareKeyOf(name, bound) === own ? true : undefined
}

function bareKeyOf(alias: string, reference: PeerRef): string | undefined {
  const key = keyOf(alias, reference.version)
  return key === undefined ? undefined : withoutPeerGroups(key)
}

function sameTarget(name: string, left: PeerRef, right: PeerRef): boolean {
  const key = bareKeyOf(name, left)
  return key === undefined ? left.version === right.version : key === bareKeyOf(name, right)
}

/** Who linked each instance first, walking from the importers in order. */
function parentsOf(graph: PeerGraph): ReadonlyArray<Referrer | undefined> {
  const parents = new Array<Referrer | undefined>(graph.entries.length).fill(undefined)
  const visited = new Array<boolean>(graph.entries.length).fill(false)
  const queue: number[] = []
  const reach = (children: ReadonlyMap<string, number>, referrer: Referrer): void => {
    for (const child of children.values()) {
      if (visited[child]) continue
      parents[child] ??= referrer
      queue.push(child)
    }
  }
  const drain = (): void => {
    while (queue.length > 0) {
      const sid = queue.pop()!
      if (visited[sid]) continue
      visited[sid] = true
      reach(graph.children[sid]!, { sid })
    }
  }
  for (const importer of [...graph.importerChildren.keys()].sort(cmp)) {
    reach(graph.importerChildren.get(importer)!, { importer })
    drain()
  }
  const unreached = graph.packages.map((_, sid) => sid).filter(sid => parents[sid] === undefined)
  unreached.sort((a, b) => cmp(graph.packages[a]!, graph.packages[b]!) || a - b)
  for (const sid of unreached) {
    queue.push(sid)
    drain()
  }
  return parents
}

interface Ancestry {
  readonly parents: ReadonlyArray<Referrer | undefined>
  /** Answers of `instanceLinkedAbove`: by name and candidates, then by snapshot id. */
  readonly linked: Map<string, Map<number, number | undefined>>
}

function providerOf(
  graph: PeerGraph,
  ancestry: Ancestry,
  sid: number,
  name: string,
  reference: PeerRef,
): Provider {
  if (isLink(reference.version)) return { kind: 'link', path: reference.version.slice('link:'.length) }
  const candidates = instancesOf(graph, name, reference)
  if (candidates === undefined) return { kind: 'missing', pair: bareKeyOf(name, reference)! }
  if (candidates.count === 1) return { kind: 'snapshot', sid: candidates.start }
  return {
    kind: 'snapshot',
    sid: instanceNamed(graph, candidates, reference)
      ?? instanceLinkedAbove(graph, ancestry, sid, name, candidates)
      ?? instanceInScope(graph, candidates, { sid }),
  }
}

/** The candidate an ancestor links under `name`, or the ancestor itself. */
function instanceLinkedAbove(
  graph: PeerGraph,
  { parents, linked: answers }: Ancestry,
  sid: number,
  name: string,
  candidates: Instances,
): number | undefined {
  const question = `${name}\0${candidates.start}`
  const known = answers.get(question) ?? new Map<number, number | undefined>()
  answers.set(question, known)
  // Every snapshot passed on the way up has the same answer, so no path is walked twice.
  const passed: number[] = []
  let answer: number | undefined
  let from: number | undefined = sid
  while (from !== undefined && !known.has(from)) {
    known.set(from, undefined)
    passed.push(from)
    const referrer: Referrer | undefined = parents[from]
    answer = referrer === undefined ? undefined : instanceLinkedBy(graph, referrer, name, candidates)
    from = answer === undefined && referrer !== undefined && 'sid' in referrer ? referrer.sid : undefined
  }
  if (from !== undefined) answer = known.get(from)
  for (const snapshot of passed) known.set(snapshot, answer)
  return answer
}

function instanceLinkedBy(
  graph: PeerGraph,
  referrer: Referrer,
  name: string,
  { start, count }: Instances,
): number | undefined {
  const linked = 'importer' in referrer
    ? graph.importerChildren.get(referrer.importer)!.get(name)
    : graph.children[referrer.sid]!.get(name)
      ?? (packageNameOf(graph.packages[referrer.sid]!) === name ? referrer.sid : undefined)
  return linked !== undefined && linked >= start && linked < start + count ? linked : undefined
}

// === READ: BUILD THE V9 KEYS ================================================

/** A lock can raise `peersSuffixMaxLength`, and then each level of peers may double the names. */
const MAX_KEY_LENGTH = 1_000_000

/**
 * A key is the package, its patch group, and one group per binding. A binding's
 * group is the provider's own full key, unless that would recurse: providers in
 * one cycle, or of a name that is part of a cycle of names, are written bare.
 */
function buildKeys(graph: PeerGraph, rules: PeerRules): void {
  const order = componentsOf(graph.entries.length, sid =>
    [...graph.providers[sid]!.values()].flatMap(provider => (provider.kind === 'snapshot' ? [provider.sid] : [])))
  const cyclicNames = cyclicPeerNames(graph)
  for (const sid of order.members.flat()) {
    const base = graph.packages[sid]!
    const segments = [...graph.providers[sid]!].map(([name, provider]) => {
      if (provider.kind === 'link') return `${name}@${linkPeerVersion(provider.path)}`
      if (provider.kind === 'missing') return provider.pair
      const bare = rules.dedupePeers || order.of[sid] === order.of[provider.sid] || cyclicNames.has(name)
      return bare ? graph.packages[provider.sid]! : graph.keys[provider.sid]!
    })
    const key = `${base}${rules.patchGroup(base)}${peerSuffix(segments, rules)}`
    if (key.length > MAX_KEY_LENGTH) throw new PeerNamingError(`the peers of ${base} make a name longer than ${MAX_KEY_LENGTH} characters`)
    graph.keys[sid] = key
  }
}

function cyclicPeerNames(graph: PeerGraph): ReadonlySet<string> {
  const ids = new Map<string, number>()
  const edges: Array<Set<number>> = []
  const idOf = (name: string): number => {
    let id = ids.get(name)
    if (id === undefined) {
      ids.set(name, id = edges.length)
      edges.push(new Set())
    }
    return id
  }
  graph.providers.forEach((providers, sid) => {
    if (providers.size === 0) return
    const from = idOf(packageNameOf(graph.packages[sid]!))
    for (const name of providers.keys()) edges[from]!.add(idOf(name))
  })
  const { members, of } = componentsOf(edges.length, node => [...edges[node]!])
  return new Set([...ids].flatMap(([name, id]) =>
    (members[of[id]!]!.length > 1 || edges[id]!.has(id) ? [name] : [])))
}

const shortHash = (text: string): string => createHash('sha256').update(text).digest('hex').slice(0, 32)

/** pnpm's `createPeerDepGraphHash`: the groups, or their hash when too long. */
function peerSuffix(segments: readonly string[], { maxSuffixLength, peerHashes }: PeerRules): string {
  if (segments.length === 0) return ''
  const sorted = segments.slice().sort(cmp)
  const body = sorted.join(')(')
  if (!isAmbiguous(sorted) && Buffer.byteLength(body) <= maxSuffixLength) return `(${body})`
  const hash = groupsHash(sorted)
  peerHashes.set(hash, sorted)
  return `(${hash})`
}

/** Parentheses in the path of a `file:` provider would read as groups. */
const isAmbiguous = (segments: readonly string[]): boolean =>
  segments.some(segment => /@file:[^()]*[()]/.test(withoutPeerGroups(segment)))

const groupsHash = (sorted: readonly string[]): string =>
  shortHash(isAmbiguous(sorted) ? `\0${sorted.join('\0')}` : sorted.join(')('))

/** How a linked project's path is spelled in a peer group. */
function linkPeerVersion(path: string): string {
  const spelled = path
    .replace(/^\.+/, '')
    .replace(/[/\\:*?"<>|+\u0000-\u001f\u007f-\u009f]+/g, '+')
    .replace(/^\+/, '')
  let end = spelled.length
  while (end > 0 && (spelled[end - 1] === '+' || spelled[end - 1] === '.')) end--
  return end === 0 && path !== '' ? '+' : spelled.slice(0, end)
}

// === READ: V9 ENTRIES =======================================================

/** The v9 `snapshots` entry of every instance, by its v9 key. */
export function suffixedSnapshots(graph: PeerGraph, rules: PeerRules): Map<string, SuffixedSnapshot> {
  const unbound = unboundPeers(graph, rules)
  const result = new Map<string, SuffixedSnapshot>()
  graph.entries.forEach((entry, sid) => {
    const children = graph.children[sid]!
    const restored = (references: PeerRefs): Map<string, string> => {
      const block = new Map<string, string>()
      for (const [alias, { version }] of references) {
        const child = children.get(alias)
        block.set(alias, child === undefined ? version : pointAt(version, graph.keys[child]!))
      }
      return block
    }
    const dependencies = restored(entry.dependencies)
    const optionalDependencies = restored(entry.optionalDependencies)
    const declared = rules.declared(graph.packages[sid]!)
    for (const [name, { version }] of entry.peers) {
      const provider = graph.providers[sid]!.get(name)!
      const block = declared?.get(name) === true ? optionalDependencies : dependencies
      block.set(name, provider.kind === 'snapshot' ? pointAt(version, graph.keys[provider.sid]!) : version)
    }
    const transitivePeerDependencies = transitiveNames(entry, unbound(sid))
    result.set(graph.keys[sid]!, {
      id: entry.id,
      dependencies,
      optionalDependencies,
      ...(transitivePeerDependencies.length > 0 ? { transitivePeerDependencies } : {}),
      optional: entry.optional,
    })
  })
  return result
}

function transitiveNames(entry: PeerSnapshot, unbound: readonly string[]): string[] {
  return [...new Set([...entry.below.keys(), ...(entry.unbound ?? unbound)])].sort(cmp)
}

/** The peers a package or anything below it declares and no instance binds. */
function unboundPeers(graph: PeerGraph, rules: PeerRules): (sid: number) => string[] {
  const { members, of } = componentsOf(graph.entries.length, sid => [...graph.children[sid]!.values()])
  const sets: Array<ReadonlySet<string>> = []
  members.forEach((component, id) => {
    const below = new Set<ReadonlySet<string>>()
    const own = new Set<string>()
    for (const sid of component) {
      const { peers, dependencies, optionalDependencies } = graph.entries[sid]!
      for (const name of rules.declared(graph.packages[sid]!)?.keys() ?? []) {
        if (!peers.has(name) && !dependencies.has(name) && !optionalDependencies.has(name)) own.add(name)
      }
      for (const child of graph.children[sid]!.values()) {
        const set = sets[of[child]!]
        if (of[child] !== id && set !== undefined && set.size > 0) below.add(set)
      }
    }
    // Most packages add nothing to what one dependency passes up: share its set.
    const [first, ...others] = below
    if (first !== undefined && others.length === 0 && [...own].every(name => first.has(name))) {
      sets.push(first)
      return
    }
    for (const set of below) for (const name of set) own.add(name)
    sets.push(own)
  })
  return sid => {
    const declared = rules.declared(graph.packages[sid]!)
    return [...sets[of[sid]!]!].filter(name => declared?.has(name) !== true)
  }
}

// === WRITE: FIND THE BINDINGS ===============================================

/** A v9 snapshot with its peer bindings told apart from its dependencies. */
interface BoundSnapshot {
  readonly key: string
  readonly entry: SuffixedSnapshot
  readonly own: ReadonlySet<string>
  readonly below: ReadonlyMap<string, string>
}

const childrenOf = (entry: SuffixedSnapshot): Array<[string, string]> =>
  [...entry.dependencies, ...entry.optionalDependencies]

/** What a key says about its peers. */
interface PeerGroups {
  /** The groups, or the providers recovered from their hash; undefined where neither is known. */
  readonly named?: readonly string[]
  readonly hashed: boolean
}

type Snapshots = ReadonlyMap<string, SuffixedSnapshot>

function peerGroups(key: string, snapshots: Snapshots, rules: PeerRules): PeerGroups {
  const groups = peerGroupsOf(key)
  const [hash] = groups
  if (groups.length !== 1 || !/^[0-9a-f]{32}$/i.test(hash!)) return { named: groups, hashed: false }
  return { named: recoverHashedGroups(key, hash!, snapshots, rules), hashed: true }
}

/** Whether one of a key's groups names the provider `reference` points to. */
function groupsName(groups: readonly string[], alias: string, reference: string): boolean {
  const provider = keyOf(alias, reference)
  if (provider === undefined) return groups.some(group => group.startsWith(`${alias}@`))
  return groups.includes(provider) || groups.includes(withoutPeerGroups(provider))
}

/** The names among an entry's dependencies that are its own bound peers. */
function ownPeersOf(key: string, entry: SuffixedSnapshot, { named, hashed }: PeerGroups, rules: PeerRules): ReadonlySet<string> {
  if (named?.length === 0) return new Set()
  const declared = rules.declared(withoutPeerGroups(key))
  return new Set(childrenOf(entry).flatMap(([alias, reference]) => {
    if (entry.transitivePeerDependencies?.includes(alias) === true) return []
    const optional = declared?.get(alias)
    if (named === undefined) {
      return optional === false || (optional === true && entry.optionalDependencies.has(alias)) ? [alias] : []
    }
    const ordinary = optional === undefined && (hashed || (!isLink(reference) && isAliasReference(reference)))
    return !ordinary && groupsName(named, alias, reference) ? [alias] : []
  }))
}

// === WRITE: HASHED SUFFIXES =================================================

// pnpm replaces a long suffix by a hash of it. The peers are found again by hashing the
// combinations of what the package and its dependencies link under the peer names.

/** The search is exponential, so it stops here. pnpm stops at 4096, which misses real suffixes. */
const MAX_COMBINATIONS = 8192

/** The candidates for one peer name; a declared peer the package links is certain to be there. */
interface HashSlot { readonly certain: boolean; readonly candidates: readonly string[] }

function recoverHashedGroups(key: string, hash: string, snapshots: Snapshots, rules: PeerRules): readonly string[] | undefined {
  const known = rules.peerHashes.get(hash)
  if (known !== undefined) return known
  // Within a cycle some peers are written bare and others in full.
  const either = (provider: string): string[] =>
    (provider.endsWith(')') && maybeInCycle(key, provider, snapshots) ? [provider, withoutPeerGroups(provider)] : [provider])
  // Linked projects are rarely a peer; trying them first would use up the combinations.
  for (const withLinks of [false, true]) {
    const slots = hashSlots(key, snapshots, rules, withLinks)
    // A name can be a peer and an ordinary dependency at once, so nothing is certain in the end.
    for (const known of [slots, slots.map(slot => ({ ...slot, certain: false }))]) {
      for (const spell of [(provider: string) => [provider], (provider: string) => [withoutPeerGroups(provider)], either]) {
        const found = matchingCombination(
          known.map(({ certain, candidates }) => ({ certain, candidates: [...new Set(candidates.flatMap(spell))] })), hash)
        if (found !== undefined) return found
      }
    }
  }
  return undefined
}

/** Per peer name, what the package and the dependencies that pass the name up link under it. */
function hashSlots(key: string, snapshots: Snapshots, rules: PeerRules, withLinks: boolean): HashSlot[] {
  const entry = snapshots.get(key)!
  const passedUp = new Set(entry.transitivePeerDependencies)
  const names = new Set([...rules.declared(withoutPeerGroups(key))?.keys() ?? [], ...passedUp])
  return [...names].sort(cmp).flatMap(name => {
    const targets = new Set<string>()
    const add = ({ dependencies, optionalDependencies }: SuffixedSnapshot): void => {
      const reference = dependencies.get(name) ?? optionalDependencies.get(name)
      if (reference === undefined || (isLink(reference) && !withLinks)) return
      targets.add(keyOf(name, reference) ?? `${name}@${linkPeerVersion(reference.slice('link:'.length))}`)
    }
    add(entry)
    const certain = targets.size > 0 && !passedUp.has(name)
    if (passedUp.has(name)) {
      const visited = new Set<string>()
      const stack = [entry]
      while (stack.length > 0) {
        for (const child of childKeysOf(stack.pop()!)) {
          const below = snapshots.get(child)
          if (below === undefined || visited.has(child)) continue
          visited.add(child)
          add(below)
          // A package does not pass up its own name, though what is below it can bind it.
          const isPeer = packageNameOf(child) === name
          if (isPeer) targets.add(child)
          if (isPeer || below.transitivePeerDependencies?.includes(name) === true) stack.push(below)
        }
      }
    }
    const providers = [...targets].filter(target => withoutPeerGroups(target) !== withoutPeerGroups(key))
    return providers.length === 0 ? [] : [{ certain, candidates: providers }]
  })
}

/** The first combination, at most one per slot and as many slots as possible, with this hash. */
function matchingCombination(slots: readonly HashSlot[], hash: string): string[] | undefined {
  let left = MAX_COMBINATIONS
  const chosen: string[] = []
  const optional = slots.map((_, at) => slots.slice(at).filter(({ certain }) => !certain).length)
  const matches = (): boolean => {
    left--
    return chosen.length > 0 && groupsHash(chosen.slice().sort(cmp)) === hash
  }
  const fill = (at: number, omitted: number): boolean => {
    if (left <= 0 || omitted > (optional[at] ?? 0)) return false
    if (at === slots.length) return matches()
    for (const candidate of slots[at]!.candidates) {
      chosen.push(candidate)
      if (fill(at + 1, omitted)) return true
      chosen.pop()
    }
    return omitted > 0 && !slots[at]!.certain && fill(at + 1, omitted - 1)
  }
  for (let omitted = 0; omitted <= (optional[0] ?? 0) && left > 0; omitted++) {
    if (fill(0, omitted)) return chosen
  }
  return undefined
}

/** Whether `provider` reaches itself or the package it is a peer of. */
function maybeInCycle(consumer: string, provider: string, snapshots: Snapshots): boolean {
  const ends = new Set([withoutPeerGroups(consumer), withoutPeerGroups(provider)])
  const visited = new Set([provider])
  const stack = [provider]
  while (stack.length > 0) {
    const entry = snapshots.get(stack.pop()!)
    if (entry === undefined) return true
    for (const child of childKeysOf(entry)) {
      if (ends.has(withoutPeerGroups(child))) return true
      if (visited.has(child)) continue
      visited.add(child)
      stack.push(child)
    }
  }
  return false
}

const childKeysOf = (entry: SuffixedSnapshot): string[] =>
  childrenOf(entry).flatMap(([alias, reference]) => keyOf(alias, reference) ?? [])

// === WRITE: BINDINGS FROM BELOW =============================================

interface PeerSearch {
  readonly snapshots: Snapshots
  readonly own: ReadonlyMap<string, ReadonlySet<string>>
}

/** The first provider of `name` bound below `key` that its groups allow. */
function providerBelow(
  { snapshots, own }: PeerSearch,
  key: string,
  name: string,
  allowed: (reference: string) => boolean,
): string | undefined {
  const visited = new Set([key])
  const stack = [key]
  while (stack.length > 0) {
    const current = stack.pop()!
    const children = childrenOf(snapshots.get(current)!)
    if (own.get(current)!.has(name)) {
      const bound = children.find(([alias]) => alias === name)?.[1]
      if (bound !== undefined && allowed(bound)) return bound
    }
    for (const [alias, reference] of children.reverse()) {
      const child = keyOf(alias, reference)
      const entry = child === undefined ? undefined : snapshots.get(child)
      if (entry === undefined || visited.has(child!)) continue
      if (entry.transitivePeerDependencies?.includes(name) !== true && !own.get(child!)!.has(name)) continue
      visited.add(child!)
      stack.push(child!)
    }
  }
  return undefined
}

/**
 * The bindings a dependency below needs. The key's groups name them; a name the
 * groups lack is unbound, except where the groups are hashed or a peer is bound
 * under an alias, whose group shows the installed package's name.
 */
function peersBelow(search: PeerSearch, key: string, entry: SuffixedSnapshot, known: PeerGroups): ReadonlyMap<string, string> {
  const below = new Map<string, string>()
  const own = search.own.get(key)!
  const groups = known.named
  const names = new Set(entry.transitivePeerDependencies)
  // Two groups can name one package, one of them bound under an alias; pnpm takes the first.
  const byName = new Map((groups ?? []).map(group => [packageNameOf(group), group] as const).reverse())
  const ownChildren = childrenOf(entry).filter(([alias]) => own.has(alias))
  const ownNames = new Set(ownChildren.flatMap(([alias, reference]) => [alias, packageNameOf(keyOf(alias, reference) ?? alias)]))
  // A lock converted from another package manager may not list these names.
  if (entry.transitivePeerDependencies === undefined) {
    for (const name of byName.keys()) if (!ownNames.has(name)) names.add(name)
  }
  const named = [...names].filter(name => byName.has(name))
  const allNamed = !known.hashed && groups !== undefined && groups.length <= ownChildren.length + named.length
  const bindsAlias = named.length > 0 && ((!allNamed && named.length < names.size)
    || ownChildren.some(([, reference]) => !isLink(reference) && isAliasReference(reference)))
  for (const name of names) {
    const group = byName.get(name)
    const allowed = (reference: string) => groups === undefined || groupsName(groups, name, reference)
    if (group === undefined) {
      const found = allNamed ? undefined : providerBelow(search, key, name, allowed)
      if (found !== undefined) below.set(name, found)
      continue
    }
    const linked = bindsAlias ? providerBelow(search, key, name, allowed) : undefined
    const linkedKey = linked === undefined ? undefined : keyOf(name, linked)
    const another = linkedKey !== undefined && withoutPeerGroups(linkedKey) !== withoutPeerGroups(group)
    below.set(name, another ? linked! : group.slice(name.length + 1))
  }
  return below
}

// === WRITE: NAME THE REFERENCES =============================================

/** pnpm gives up on names nested deeper, or longer, than this. */
const MAX_NESTED_NAMES = 32
const MAX_NAMED_BINDINGS = 4096
/** Naming one reference can make another ambiguous; pnpm allows this many rounds. */
const MAX_ROUNDS = 8

interface BindingVariation {
  /** The peers in which a package's instances differ. */
  readonly names: ReadonlySet<string>
  /** `name\0version` pairs that stand for several instances of the provider. */
  readonly nested: ReadonlySet<string>
}

interface NamingContext {
  readonly groups: ReadonlyMap<string, readonly BoundSnapshot[]>
  readonly byKey: ReadonlyMap<string, BoundSnapshot>
  readonly variations: ReadonlyMap<string, BindingVariation>
  readonly component: ReadonlyMap<string, number>
  readonly names: Map<string, ReadonlyMap<string, PeerRef> | undefined>
}

const boundPeersOf = ({ entry, own, below }: BoundSnapshot): Array<[string, string]> =>
  [...childrenOf(entry).filter(([alias]) => own.has(alias)), ...below]

function variationOf(snapshots: readonly BoundSnapshot[]): BindingVariation {
  const values = new Map<string, { bound: Set<string>; count: number }>()
  for (const [name, reference] of snapshots.flatMap(boundPeersOf)) {
    const value = values.get(name) ?? { bound: new Set<string>(), count: 0 }
    values.set(name, value)
    value.bound.add(reference)
    value.count++
  }
  const names = new Set<string>()
  const nested = new Set<string>()
  for (const [name, { bound, count }] of values) {
    if (bound.size > 1 || count < snapshots.length) names.add(name)
    const seen = new Set<string>()
    for (const version of [...bound].map(withoutPeerGroups)) {
      if (seen.has(version)) nested.add(`${name}\0${version}`)
      seen.add(version)
    }
  }
  return { names, nested }
}

function namingContext(snapshots: Snapshots, rules: PeerRules): NamingContext {
  const known = new Map([...snapshots.keys()].map(key => [key, peerGroups(key, snapshots, rules)] as const))
  const own = new Map([...snapshots].map(([key, entry]) => [key, ownPeersOf(key, entry, known.get(key)!, rules)] as const))
  const groups = new Map<string, BoundSnapshot[]>()
  const byKey = new Map<string, BoundSnapshot>()
  for (const key of [...snapshots.keys()].sort(cmp)) {
    const entry = snapshots.get(key)!
    const snapshot = { key, entry, own: own.get(key)!, below: peersBelow({ snapshots, own }, key, entry, known.get(key)!) }
    byKey.set(key, snapshot)
    const bare = withoutPeerGroups(key)
    const siblings = groups.get(bare)
    if (siblings === undefined) groups.set(bare, [snapshot])
    else siblings.push(snapshot)
  }
  const all = [...byKey.values()]
  const index = new Map(all.map(({ key }, at) => [key, at] as const))
  const components = componentsOf(all.length, at => boundPeersOf(all[at]!).flatMap(([name, reference]) => {
    const key = keyOf(name, reference)
    const to = key === undefined ? undefined : index.get(key)
    return to === undefined ? [] : [to]
  }))
  return {
    groups,
    byKey,
    variations: new Map([...groups].map(([bare, siblings]) => [bare, variationOf(siblings)] as const)),
    component: new Map(all.map(({ key }, at) => [key, components.of[at]!] as const)),
    names: new Map(),
  }
}

/** The bindings that tell the instance `key` from the package's other instances. */
function namesOf(context: NamingContext, key: string): ReadonlyMap<string, PeerRef> | undefined {
  if (!context.names.has(key)) {
    context.names.set(key, bindingNames(context, key, new Set(), { left: MAX_NAMED_BINDINGS }))
  }
  return context.names.get(key)
}

function bindingNames(
  context: NamingContext,
  key: string,
  visiting: Set<string>,
  budget: { left: number },
): ReadonlyMap<string, PeerRef> | undefined {
  const snapshot = context.byKey.get(key)
  if (snapshot === undefined || visiting.has(key)) return undefined
  const { names, nested } = context.variations.get(withoutPeerGroups(key))!
  if (names.size === 0) return undefined
  if (visiting.size >= MAX_NESTED_NAMES) throw new PeerNamingError(`the peers of ${key} nest too deeply to be named`)
  visiting.add(key)
  const named = new Map<string, PeerRef>()
  for (const [name, reference] of boundPeersOf(snapshot).sort((a, b) => cmp(a[0], b[0]))) {
    if (!names.has(name)) continue
    if (budget.left-- <= 0) throw new PeerNamingError(`the peers of ${key} are too many to be named`)
    const version = withoutPeerGroups(reference)
    const provider = keyOf(name, reference)
    const needsNames = provider !== undefined
      && context.component.get(key) !== context.component.get(provider)
      && nested.has(`${name}\0${version}`)
    const inner = needsNames ? bindingNames(context, provider, visiting, budget) : undefined
    named.set(name, inner === undefined ? { version } : { version, with: inner })
  }
  visiting.delete(key)
  return named
}

/** The references written with their bindings: referrer → names. */
type NamedReferences = Map<string, Set<string>>

function markNamed(named: NamedReferences, referrer: string, name: string): boolean {
  const names = named.get(referrer)
  if (names === undefined) named.set(referrer, new Set([name]))
  else if (names.has(name)) return false
  else names.add(name)
  return true
}

function writtenRef(context: NamingContext, named: NamedReferences, referrer: string, name: string, reference: string): PeerRef {
  const version = withoutPeerGroups(reference)
  const target = named.get(referrer)?.has(name) === true ? keyOf(name, reference) : undefined
  const names = target === undefined ? undefined : namesOf(context, target)
  return names === undefined ? { version } : { version, with: names }
}

function writtenSnapshot(context: NamingContext, named: NamedReferences, snapshot: BoundSnapshot): PeerSnapshot {
  const { key, entry, own, below } = snapshot
  const written = (references: Iterable<[string, string]>): PeerRefs =>
    new Map([...references].map(([name, reference]) => [name, writtenRef(context, named, key, name, reference)] as const))
  return {
    id: entry.id,
    dependencies: written([...entry.dependencies].filter(([alias]) => !own.has(alias))),
    optionalDependencies: written([...entry.optionalDependencies].filter(([alias]) => !own.has(alias))),
    peers: written(childrenOf(entry).filter(([alias]) => own.has(alias))),
    below: written(below),
    optional: entry.optional,
  }
}

const importerReferrer = (importer: string): string => `\0${importer}`

export interface NamedPeerSnapshots {
  readonly snapshots: Map<string, PeerSnapshot[]>
  readonly importers: Map<string, ReadonlyMap<string, PeerRef>>
}

/**
 * The v13 snapshots and importer references of a v9 lock. `listsUnbound` says that
 * a snapshot without unbound peers has none, rather than that nobody listed them.
 * Throws `PeerNamingError` where some reference would read back as another instance.
 */
export function namePeerSnapshots(
  snapshots: ReadonlyMap<string, SuffixedSnapshot>,
  importers: SuffixedImporters,
  rules: PeerRules,
  listsUnbound: boolean,
): NamedPeerSnapshots {
  const context = namingContext(snapshots, rules)
  const named: NamedReferences = new Map()
  for (const snapshot of context.byKey.values()) {
    const names = namesOf(context, snapshot.key)
    for (const [name] of boundPeersOf(snapshot)) {
      if (names?.get(name)?.with !== undefined) markNamed(named, snapshot.key, name)
    }
  }
  for (let round = 0; round < MAX_ROUNDS; round++) {
    const written = writeAll(context, named, importers)
    const graph = rebuildPeerGraph(written.snapshots, written.importers, rules)
    if (markMismatches(context, named, importers, graph)) continue
    assertSameInstances(context, importers, graph)
    if (listsUnbound) recordUnboundPeers(context, written, graph, rules)
    return written
  }
  throw new PeerNamingError('the references do not settle')
}

function writeAll(context: NamingContext, named: NamedReferences, importers: SuffixedImporters): NamedPeerSnapshots {
  return {
    snapshots: new Map([...context.groups].map(([bare, siblings]) =>
      [bare, siblings.map(snapshot => writtenSnapshot(context, named, snapshot))] as const)),
    importers: new Map([...importers].map(([importer, references]) => [
      importer,
      new Map([...references].map(([name, reference]) =>
        [name, writtenRef(context, named, importerReferrer(importer), name, reference)] as const)),
    ] as const)),
  }
}

/** Calls `visit` with each written snapshot and the id it has in `graph`. */
function eachInstance(context: NamingContext, graph: PeerGraph, visit: (snapshot: BoundSnapshot, sid: number) => void): void {
  for (const [bare, siblings] of context.groups) {
    const { start } = graph.instances.get(bare)!
    siblings.forEach((snapshot, at) => visit(snapshot, start + at))
  }
}

function childOf(graph: PeerGraph, sid: number, alias: string): number | undefined {
  const child = graph.children[sid]!.get(alias)
  if (child !== undefined) return child
  const provider = graph.providers[sid]!.get(alias)
  return provider?.kind === 'snapshot' ? provider.sid : undefined
}

/** Marks what reads back differently; false when nothing new had to be marked. */
function markMismatches(context: NamingContext, named: NamedReferences, importers: SuffixedImporters, graph: PeerGraph): boolean {
  let marked = false
  const mark = (referrer: string, name: string): void => {
    marked = markNamed(named, referrer, name) || marked
  }
  const differs = (name: string, reference: string, child: number | undefined): boolean => {
    const expected = keyOf(name, reference)
    return expected !== undefined && (child === undefined ? undefined : graph.keys[child]) !== expected
  }
  eachInstance(context, graph, (snapshot, sid) => {
    if (graph.keys[sid] !== snapshot.key) for (const [name] of boundPeersOf(snapshot)) mark(snapshot.key, name)
    for (const [alias, reference] of childrenOf(snapshot.entry)) {
      if (differs(alias, reference, childOf(graph, sid, alias))) mark(snapshot.key, alias)
    }
  })
  for (const [importer, references] of importers) {
    const children = graph.importerChildren.get(importer)!
    for (const [name, reference] of references) {
      if (differs(name, reference, children.get(name))) mark(importerReferrer(importer), name)
    }
  }
  return marked
}

/**
 * Every reference must select the instance it selected before. The instance's v9
 * key may come out spelled differently: an older pnpm, or another package manager's
 * graph, nests the groups in another way, and the v13 lock does not record that.
 */
function assertSameInstances(context: NamingContext, importers: SuffixedImporters, graph: PeerGraph): void {
  const sidOf = new Map<string, number>()
  eachInstance(context, graph, ({ key }, sid) => sidOf.set(key, sid))
  const check = (referrer: string, name: string, reference: string, child: number | undefined): void => {
    const key = keyOf(name, reference)
    const expected = key === undefined ? undefined : sidOf.get(key)
    if (expected !== undefined && expected !== child) {
      throw new PeerNamingError(`${referrer} would link ${name} to another instance than ${key}`)
    }
  }
  eachInstance(context, graph, ({ key, entry }, sid) => {
    for (const [alias, reference] of childrenOf(entry)) check(key, alias, reference, childOf(graph, sid, alias))
  })
  for (const [importer, references] of importers) {
    for (const [name, reference] of references) check(importer, name, reference, graph.importerChildren.get(importer)!.get(name))
  }
  if (new Set(graph.keys).size !== graph.keys.length) {
    const key = graph.keys.find((candidate, at) => graph.keys.indexOf(candidate) !== at)
    throw new PeerNamingError(`two instances would both read back as ${key}`)
  }
}

/** Records the unbound peers of an instance where the graph implies others. */
function recordUnboundPeers(context: NamingContext, written: NamedPeerSnapshots, graph: PeerGraph, rules: PeerRules): void {
  const unbound = unboundPeers(graph, rules)
  eachInstance(context, graph, ({ entry, below }, sid) => {
    const recorded = [...new Set(entry.transitivePeerDependencies)].sort(cmp)
    const target = written.snapshots.get(graph.packages[sid]!)![sid - graph.instances.get(graph.packages[sid]!)!.start]!
    const implied = transitiveNames(target, unbound(sid))
    if (recorded.length === implied.length && recorded.every((name, at) => name === implied[at])) return
    target.unbound = recorded.filter(name => !below.has(name))
  })
}
