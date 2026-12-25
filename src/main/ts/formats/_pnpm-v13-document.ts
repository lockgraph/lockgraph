// The pnpm v13 lockfile (`lockfileVersion: "13.0"`) as text, and its mapping to and
// from the v9 document the pnpm core works with.
//
// The two hold the same lock. v13 puts the lock-wide settings under `settings`, calls
// `importers` `projects`, merges `snapshots` into `packages`, and leaves out what
// follows from something else: the peer suffixes (see _pnpm-v13-peers.ts), a version
// its specifier already fixes, the resolution of a registry package. Every rule here is
// pnpm's own; a lock pnpm wrote has to come out byte for byte.

import { LockfileError } from '../api/errors.ts'
import semver from 'semver'
import { readYaml, type YamlMap } from './_pnpm-yaml.ts'
import {
  isAliasReference,
  namePeerSnapshots,
  packageNameOf,
  PeerNamingError,
  rebuildPeerGraph,
  sameRef,
  suffixedSnapshots,
  withoutPeerGroups,
  type PeerRef,
  type PeerRefs,
  type PeerRules,
  type PeerSnapshot,
  type SuffixedSnapshot,
} from './_pnpm-v13-peers.ts'

type Json = Record<string, unknown>

const V13 = '13.0'
const DEPENDENCY_BLOCKS = ['dependencies', 'devDependencies', 'optionalDependencies'] as const
const DEFAULT_MAX_SUFFIX_LENGTH = 1000

const isMap = (value: unknown): value is Json =>
  value !== null && typeof value === 'object' && !Array.isArray(value)
const mapOf = (value: unknown): Json => (isMap(value) ? value : {})
const isEmpty = (value: Json): boolean => Object.keys(value).length === 0
const cmp = (left: string, right: string): number => (left < right ? -1 : left > right ? 1 : 0)
const sorted = <T>(entries: Iterable<readonly [string, T]>): Record<string, T> =>
  Object.fromEntries([...entries].sort((a, b) => cmp(a[0], b[0])))

function invalid(message: string): never {
  throw new LockfileError({ code: 'PARSE_FAILED', message: `pnpm-v13: ${message}` })
}

// === TEXT ===================================================================

/** Reads a v13 document: JSON with trailing commas, or the same tree as YAML. */
function readDocument(input: string): Json {
  if (!input.trimStart().startsWith('{')) return readYaml(input)
  try {
    return mapOf(JSON.parse(withoutTrailingCommas(input)))
  } catch (cause) {
    throw new LockfileError({ code: 'PARSE_FAILED', message: 'pnpm-v13: the lockfile is not valid JSON', cause })
  }
}

/** Blanks each comma that only a closing bracket follows, so offsets stay the file's. */
function withoutTrailingCommas(input: string): string {
  // An unclosed string runs to the end, so no part of it is read twice.
  const token = /"(?:[^"\\]|\\[^])*"?|[,}\]]|[^\s",}\]]+/g
  let output = ''
  let copied = 0
  let comma = -1
  for (let match = token.exec(input); match !== null; match = token.exec(input)) {
    const text = match[0]
    if (text === ',') {
      comma = match.index
      continue
    }
    if (comma >= 0 && (text === '}' || text === ']')) {
      output += `${input.slice(copied, comma)} `
      copied = comma + 1
    }
    comma = -1
  }
  return output + input.slice(copied)
}

const ONE_LINE_KEYS: ReadonlySet<string> = new Set(['cpu', 'engines', 'os', 'libc'])
const SPACED_SECTIONS: ReadonlySet<string> = new Set(['projects', 'packages'])

/** Writes the document as pnpm does: tabs, trailing commas, a blank line between sections. */
function writeDocument(root: Json): string {
  return `${writeValue(root, [])}\n`
}

function writeValue(value: unknown, path: readonly string[]): string {
  if (value === null || typeof value !== 'object') return writeScalar(value)
  if (isOneLine(value, path)) return writeOneLine(value)
  const indent = '\t'.repeat(path.length + 1)
  const items = Array.isArray(value)
    ? value.map(item => `${indent}${writeValue(item, [...path, ''])},`)
    : entriesOf(value)
      .map(([key, item]) => `${indent}${writeString(key)}: ${writeValue(item, [...path, key])},`)
  const spaced = path.length === 0 || (path.length === 1 && SPACED_SECTIONS.has(path[0]!))
  const [open, close] = Array.isArray(value) ? '[]' : '{}'
  return `${open}\n${items.join(spaced ? '\n\n' : '\n')}\n${indent.slice(1)}${close}`
}

/** JavaScript moves keys like `2023` to the front; pnpm sorts every map that can have one. */
function entriesOf(value: object): Array<[string, unknown]> {
  const entries = Object.entries(value).filter(([, item]) => item !== undefined)
  return /^\d+$/.test(entries[0]?.[0] ?? '') ? entries.sort((a, b) => cmp(a[0], b[0])) : entries
}

function isOneLine(value: object, path: readonly string[]): boolean {
  if (Object.values(value).every(item => item === undefined)) return true
  if (path.length !== 3) return false
  const key = path[2]!
  if (key === 'resolution') return !['variations', 'binary'].includes(String((value as Json).type))
  return ONE_LINE_KEYS.has(key)
}

function writeOneLine(value: unknown): string {
  if (value === null || typeof value !== 'object') return writeScalar(value)
  if (Array.isArray(value)) return `[${value.map(writeOneLine).join(', ')}]`
  return `{${entriesOf(value).map(([key, item]) => `${writeString(key)}: ${writeOneLine(item)}`).join(', ')}}`
}

const writeScalar = (value: unknown): string => (typeof value === 'string' ? writeString(value) : JSON.stringify(value) ?? 'null')

const ESCAPES: Readonly<Record<string, string>> = { '"': '\\"', '\\': '\\\\', '\n': '\\n', '\r': '\\r', '\t': '\\t' }

const writeString = (value: string): string => `"${value.replace(/["\\\u0000-\u001f]/g, char =>
  ESCAPES[char] ?? `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`)}"`

// === IMPLIED VERSIONS =======================================================

/** The range half of a `name@range` text; undefined when it is a bare name. */
function rangeOf(target: string): string | undefined {
  const name = packageNameOf(target)
  return name === target ? undefined : target.slice(name.length + 1)
}

/** A specifier that is itself the version: an exact one, or a protocol locator. */
const isRecordedVersion = (version: string): boolean => version.includes(':') || semver.valid(version) !== null

function catalogVersion(specifier: string): string | undefined {
  const version = specifier.startsWith('npm:') ? rangeOf(specifier.slice('npm:'.length)) : specifier
  return version !== undefined && isRecordedVersion(version) ? version : undefined
}

interface ImpliedContext {
  readonly catalogs: Json
  /** Injected packages: name → directory, for names with a single one. */
  readonly injected: ReadonlyMap<string, string>
  /** Linked projects: name → project path. */
  readonly linked: ReadonlyMap<string, string>
}

/** The version that follows from a project's specifier; undefined when none does. */
function impliedVersion(project: string, alias: string, specifier: string, context: ImpliedContext): string | undefined {
  if (specifier.startsWith('workspace:')) {
    const target = specifier.slice('workspace:'.length)
    const named = rangeOf(target) === undefined ? undefined : packageNameOf(target)
    const name = named ?? alias
    const directory = context.injected.get(name)
    const linked = context.linked.get(name)
    if ((directory === undefined) === (linked === undefined)) return undefined
    if (linked !== undefined) return `link:${relativeProject(project, linked)}`
    return name === alias ? `file:${directory}` : `${name}@file:${directory}`
  }
  if (specifier.startsWith('catalog:')) {
    const entry = mapOf(context.catalogs[specifier.slice('catalog:'.length) || 'default'])[alias]
    if (!isMap(entry) || typeof entry.version !== 'string' || typeof entry.specifier !== 'string') return undefined
    return entry.specifier.startsWith('npm:')
      ? `${packageNameOf(entry.specifier.slice('npm:'.length))}@${entry.version}`
      : entry.version
  }
  const target = specifier.startsWith('npm:') ? specifier.slice('npm:'.length) : specifier
  const version = target === specifier ? specifier : rangeOf(target)
  return version !== undefined && isRecordedVersion(version) ? target : undefined
}

/** The directory of each package installed from exactly one `file:<path>`. */
function injectedDirectories(packageKeys: readonly string[]): ReadonlyMap<string, string> {
  const directories = new Map<string, string | undefined>()
  for (const key of packageKeys) {
    const name = packageNameOf(key)
    const version = withoutPeerGroups(key).slice(name.length + 1)
    if (!version.startsWith('file:')) continue
    directories.set(name, directories.has(name) ? undefined : version.slice('file:'.length))
  }
  return new Map([...directories].filter((entry): entry is [string, string] => entry[1] !== undefined))
}

const pathSegments = (path: string): string[] => path.split('/').filter(segment => segment !== '' && segment !== '.')

/** The project a `link:<path>` reference of `project` points to; undefined above the root. */
function linkedProject(project: string, link: string): string | undefined {
  const path = pathSegments(project)
  for (const segment of pathSegments(link)) {
    if (segment !== '..') path.push(segment)
    else if (path.pop() === undefined) return undefined
  }
  return path.join('/') || '.'
}

function relativeProject(from: string, to: string): string {
  const source = pathSegments(from)
  const target = pathSegments(to)
  let common = 0
  while (common < source.length && common < target.length && source[common] === target[common]) common++
  return [...source.slice(common).map(() => '..'), ...target.slice(common)].join('/') || '.'
}

/** Keeps the names claimed for one project only, and the projects with one name only. */
function oneToOne(claims: Iterable<readonly [name: string, project: string]>): ReadonlyMap<string, string> {
  const byName = new Map<string, string | undefined>()
  for (const [name, project] of claims) {
    byName.set(name, byName.has(name) && byName.get(name) !== project ? undefined : project)
  }
  const named = [...byName].filter((entry): entry is [string, string] => entry[1] !== undefined)
  const uses = new Map<string, number>()
  for (const [, project] of named) uses.set(project, (uses.get(project) ?? 0) + 1)
  return new Map(named.filter(([, project]) => uses.get(project) === 1))
}

// === RUNTIME SPELLING =======================================================

// v13 spells pnpm's own `runtime:` protocol `tool:`, in specifiers, keys and references.

function respell(text: string, from: string, to: string): string {
  if (text.startsWith(from)) return `${to}${text.slice(from.length)}`
  const range = rangeOf(text)
  return range?.startsWith(from) === true ? `${packageNameOf(text)}@${to}${range.slice(from.length)}` : text
}

const asTool = (text: string): string => respell(text, 'runtime:', 'tool:')
const asRuntime = (text: string): string => respell(text, 'tool:', 'runtime:')

// === REFERENCES =============================================================

function readRef(value: unknown, subject: string): PeerRef {
  if (typeof value === 'string') return { version: asRuntime(value) }
  if (!isMap(value) || typeof value.version !== 'string') return invalid(`${subject} has no version`)
  return { version: asRuntime(value.version), ...readBindings(value.with, subject) }
}

function readBindings(value: unknown, subject: string): Pick<PeerRef, 'with'> {
  if (!isMap(value)) return {}
  return { with: new Map(Object.entries(value).map(([name, bound]) => [name, readRef(bound, subject)] as const)) }
}

function writeBindings(reference: PeerRef): Json {
  if (reference.with === undefined) return {}
  return { with: sorted([...reference.with].map(([name, bound]) => [name, writeRef(bound)] as const)) }
}

const writeRefMap = (reference: PeerRef): Json => ({ version: asTool(reference.version), ...writeBindings(reference) })
const writeRef = (reference: PeerRef): unknown =>
  (reference.with === undefined ? asTool(reference.version) : writeRefMap(reference))

// === SETTINGS ===============================================================

/** What v9 keeps at the top level and v13 under `settings`, in v13's order. */
const LOCK_WIDE_KEYS = [
  'catalogs', 'overrides', 'patchedDependencies', 'packageExtensionsChecksum', 'pnpmfileChecksum',
  'ignoredOptionalDependencies',
] as const
const SECTION_KEYS = ['lockfileVersion', 'settings', 'importers', 'projects', 'packages', 'snapshots', 'time'] as const

function readSettings(document: Json): Json {
  const settings = mapOf(document.settings)
  const output: Json = {}
  const own = Object.entries(settings).filter(([key]) => !(LOCK_WIDE_KEYS as readonly string[]).includes(key))
  if (own.length > 0) output.settings = Object.fromEntries(own)
  for (const key of LOCK_WIDE_KEYS) if (settings[key] !== undefined) output[key] = settings[key]
  if (isMap(settings.catalogs)) {
    output.catalogs = mapValues(settings.catalogs, (entries, catalog) =>
      mapValues(mapOf(entries), (entry, name) => readCatalogEntry(entry, `${name} in the catalog ${catalog}`)))
  }
  return output
}

function readCatalogEntry(entry: unknown, subject: string): unknown {
  if (typeof entry !== 'string') return entry
  const version = catalogVersion(entry)
  return version === undefined ? invalid(`no version follows from ${JSON.stringify(entry)}, the specifier of ${subject}`) : { specifier: entry, version }
}

function writeSettings(v9: Json): Json {
  const output = sorted(Object.entries(mapOf(v9.settings)))
  for (const key of LOCK_WIDE_KEYS) if (v9[key] !== undefined) output[key] = v9[key]
  if (isMap(v9.catalogs)) {
    output.catalogs = sorted(Object.entries(v9.catalogs).map(([catalog, entries]) =>
      [catalog, sorted(Object.entries(mapOf(entries)).map(([name, entry]) => [name, writeCatalogEntry(entry)] as const))] as const))
  }
  if (isMap(v9.patchedDependencies)) {
    output.patchedDependencies = sorted(Object.entries(v9.patchedDependencies).map(([key, patch]) =>
      [key, isMap(patch) ? patch.hash : patch] as const))
  }
  return output
}

function writeCatalogEntry(entry: unknown): unknown {
  if (!isMap(entry) || typeof entry.specifier !== 'string') return entry
  return catalogVersion(entry.specifier) === entry.version
    ? entry.specifier
    : { specifier: entry.specifier, version: entry.version }
}

function mapValues(map: Json, change: (value: unknown, key: string) => unknown): Json {
  return Object.fromEntries(Object.entries(map).map(([key, value]) => [key, change(value, key)]))
}

/** The rules for peer suffixes, from the v9 `packages` and settings. */
function peerRulesOf(packages: Json, settings: Json, patches: Json, peerHashes: V13State['peerHashes'] = new Map()): PeerRules {
  const declared = new Map<string, ReadonlyMap<string, boolean>>()
  for (const [key, entry] of Object.entries(packages)) {
    if (!isMap(entry) || !isMap(entry.peerDependencies)) continue
    const meta = mapOf(entry.peerDependenciesMeta)
    declared.set(key, new Map(Object.keys(entry.peerDependencies).map(name => [name, mapOf(meta[name]).optional === true] as const)))
  }
  const { peersSuffixMaxLength } = settings
  return {
    declared: key => declared.get(key),
    patchGroup: key => patchGroupOf(key, mapOf(packages[key]), patches),
    dedupePeers: settings.dedupePeers === true,
    maxSuffixLength: typeof peersSuffixMaxLength === 'number' ? peersSuffixMaxLength : DEFAULT_MAX_SUFFIX_LENGTH,
    peerHashes: new Map(peerHashes),
  }
}

/** pnpm applies the patch of the exact version, else of a matching range, else of the name. */
function patchGroupOf(packageKey: string, entry: Json, patches: Json): string {
  const name = packageNameOf(packageKey)
  const version = typeof entry.version === 'string' ? entry.version : packageKey.slice(name.length + 1)
  let found = patches[`${name}@${version}`]
  if (found === undefined) {
    const range = Object.keys(patches).find(key =>
      packageNameOf(key) === name && key !== name && semver.satisfies(version, key.slice(name.length + 1), { includePrerelease: true }))
    found = patches[range ?? name]
  }
  const hash = isMap(found) ? found.hash : found
  return typeof hash === 'string' ? `(patch_hash=${hash})` : ''
}

// === READ: V13 → V9 =========================================================

function readPeerGraph(...input: Parameters<typeof rebuildPeerGraph>): ReturnType<typeof rebuildPeerGraph> {
  try {
    return rebuildPeerGraph(...input)
  } catch (cause) {
    if (cause instanceof PeerNamingError) return invalid(cause.message)
    throw cause
  }
}

/** What the writer needs and a v9 document does not say. */
export interface V13State {
  /** The peer groups behind each hashed suffix, by hash. */
  readonly peerHashes?: ReadonlyMap<string, readonly string[]>
  /** The document comes from a pnpm lock, where a snapshot without unbound peers has none. */
  readonly fromPnpm?: boolean
}

/** Reads a v13 lockfile into the v9 document of the same lock. */
export function readV13(input: string): { document: YamlMap; peerHashes?: ReadonlyMap<string, readonly string[]> } {
  const document = readDocument(input)
  // The caller refuses another version by name; its other sections mean something else.
  if (document.lockfileVersion !== V13) return { document: { lockfileVersion: document.lockfileVersion } }
  const output: Json = { lockfileVersion: document.lockfileVersion, ...readSettings(document) }
  const packages: Json = {}
  const instances = new Map<string, PeerSnapshot[]>()
  for (const [key, entry] of Object.entries(mapOf(document.packages))) {
    const packageKey = asRuntime(key)
    const { metadata, snapshots } = readPackage(packageKey, mapOf(entry))
    packages[packageKey] = metadata
    instances.set(packageKey, snapshots)
  }
  const projects = mapOf(document.projects)
  const context: ImpliedContext = {
    catalogs: mapOf(output.catalogs),
    injected: injectedDirectories(Object.keys(packages)),
    linked: oneToOne(Object.entries(projects).flatMap(([project, entry]) => {
      const name = mapOf(entry).name
      return typeof name === 'string' ? [[name, project] as const] : []
    })),
  }
  const dependencies = new Map(Object.entries(projects).map(([project, entry]) =>
    [project, readProjectDependencies(project, mapOf(entry), context)] as const))
  const rules = peerRulesOf(packages, mapOf(output.settings), mapOf(output.patchedDependencies))
  const graph = readPeerGraph(instances, new Map([...dependencies].map(([project, list]) =>
    [project, new Map(list.map(({ alias, reference }) => [alias, reference] as const))] as const)), rules)

  output.importers = Object.fromEntries([...dependencies].map(([project, list]) => {
    const children = graph.importerChildren.get(project)!
    return [project, readProject(mapOf(projects[project]), list, alias => {
      const sid = children.get(alias)
      return sid === undefined ? undefined : graph.keys[sid]
    })]
  }))
  if (document.packages !== undefined) {
    output.packages = packages
    output.snapshots = Object.fromEntries([...suffixedSnapshots(graph, rules)].map(([key, snapshot]) =>
      [key, writeV9Snapshot(snapshot)]))
  }
  for (const [key, value] of Object.entries(document)) {
    if (key === 'time' || !(SECTION_KEYS as readonly string[]).includes(key)) output[key] = value
  }
  return { document: output, peerHashes: rules.peerHashes }
}

interface ProjectDependency {
  readonly block: typeof DEPENDENCY_BLOCKS[number]
  readonly alias: string
  readonly specifier: string
  readonly reference: PeerRef
  readonly flags: Json
}

const DEPENDENCY_FLAGS = ['injected', 'optional', 'tool'] as const

const flagsOf = (value: Json): Json =>
  Object.fromEntries(DEPENDENCY_FLAGS.filter(flag => value[flag] === true).map(flag => [flag, true]))

function readProjectDependencies(project: string, entry: Json, context: ImpliedContext): ProjectDependency[] {
  return DEPENDENCY_BLOCKS.flatMap(block => Object.entries(mapOf(entry[block])).map(([alias, value]) => {
    const written = isMap(value) ? value : { specifier: value }
    if (typeof written.specifier !== 'string') return invalid(`${alias} of the project ${project} has no specifier`)
    const specifier = asRuntime(written.specifier)
    const version = typeof written.version === 'string'
      ? asRuntime(written.version)
      : impliedVersion(project, alias, specifier, context)
        ?? invalid(`no version follows from ${JSON.stringify(specifier)}, the specifier of ${alias} in the project ${project}`)
    return { block, alias, specifier, reference: { version, ...readBindings(written.with, alias) }, flags: flagsOf(written) }
  }))
}

function readProject(entry: Json, dependencies: readonly ProjectDependency[], keyOf: (alias: string) => string | undefined): Json {
  const output: Json = {}
  const meta: Json = {}
  for (const block of DEPENDENCY_BLOCKS) if (entry[block] !== undefined) output[block] = {}
  for (const { block, alias, specifier, reference: { version }, flags } of dependencies) {
    const key = keyOf(alias)
    const suffixed = key === undefined || version.startsWith('link:') || isAliasReference(version)
      ? (version.startsWith('link:') ? version : key ?? version)
      : key.slice(packageNameOf(key).length + 1)
    ;(output[block] as Json)[alias] = { specifier, version: suffixed }
    if (!isEmpty(flags)) meta[alias] = flags
  }
  if (!isEmpty(meta)) output.dependenciesMeta = meta
  for (const [key, value] of Object.entries(entry)) if (key !== 'name' && !(key in output)) output[key] = value
  return output
}

function writeV9Snapshot({ id, dependencies, optionalDependencies, transitivePeerDependencies, optional }: SuffixedSnapshot): Json {
  return {
    ...(id === undefined ? {} : { id }),
    ...(dependencies.size > 0 ? { dependencies: sorted(dependencies) } : {}),
    ...(optionalDependencies.size > 0 ? { optionalDependencies: sorted(optionalDependencies) } : {}),
    ...(transitivePeerDependencies === undefined ? {} : { transitivePeerDependencies }),
    ...(optional ? { optional } : {}),
  }
}

/** The entry fields that describe the instances rather than the package. */
const GRAPH_KEYS: ReadonlySet<string> = new Set([
  'resolution', 'integrity', 'revision', 'peerDependencies', 'id', 'dependencies', 'optionalDependencies',
  'optional', 'unboundPeerDependencies', 'snapshots',
])

function readPackage(key: string, entry: Json): { metadata: Json; snapshots: PeerSnapshot[] } {
  const metadata: Json = { resolution: readResolution(key, entry) }
  for (const [name, value] of Object.entries(entry)) if (!GRAPH_KEYS.has(name)) metadata[name] = value
  const ranges: Json = {}
  const meta: Json = {}
  for (const [name, peer] of Object.entries(mapOf(entry.peerDependencies))) {
    const specifier = isMap(peer) ? peer.specifier : peer
    if (typeof specifier === 'string') ranges[name] = specifier
    if (isMap(peer) && typeof peer.optional === 'boolean') meta[name] = { optional: peer.optional }
  }
  if (!isEmpty(ranges)) metadata.peerDependencies = ranges
  if (!isEmpty(meta)) metadata.peerDependenciesMeta = meta
  const directory = mapOf(metadata.resolution).type === 'directory'
  const specifiers = directory ? readDeclarations(entry) : undefined
  if (specifiers !== undefined) metadata.specifiers = specifiers

  const shared = readSnapshot(key, entry)
  const list = Array.isArray(entry.snapshots) ? entry.snapshots : []
  return {
    metadata,
    snapshots: list.length === 0 ? [shared] : list.map(item => withShared(readSnapshot(key, mapOf(item)), shared)),
  }
}

function readSnapshot(key: string, entry: Json): PeerSnapshot {
  const peers: PeerRefs = new Map()
  const below: PeerRefs = new Map()
  for (const [name, peer] of Object.entries(mapOf(entry.peerDependencies))) {
    if (!isMap(peer) || peer.version === undefined) continue
    ;(peer.below === true ? below : peers).set(name, readRef(peer, `the peer ${name} of ${key}`))
  }
  const read = (block: unknown): PeerRefs => new Map(Object.entries(mapOf(block)).flatMap(([alias, value]) =>
    // A directory package may declare a dependency its instances resolve, or none does.
    (isMap(value) && value.version === undefined && value.specifier !== undefined
      ? []
      : [[alias, readRef(value, `${alias} of ${key}`)] as const])))
  return {
    ...(typeof entry.id === 'string' ? { id: entry.id } : {}),
    dependencies: read(entry.dependencies),
    optionalDependencies: read(entry.optionalDependencies),
    peers,
    below,
    ...(Array.isArray(entry.unboundPeerDependencies) ? { unbound: entry.unboundPeerDependencies as string[] } : {}),
    optional: entry.optional === true,
  }
}

function withShared(own: PeerSnapshot, shared: PeerSnapshot): PeerSnapshot {
  return {
    id: own.id ?? shared.id,
    dependencies: new Map([...own.dependencies, ...shared.dependencies]),
    optionalDependencies: new Map([...own.optionalDependencies, ...shared.optionalDependencies]),
    peers: new Map([...own.peers, ...shared.peers]),
    below: new Map([...own.below, ...shared.below]),
    unbound: own.unbound ?? shared.unbound,
    optional: own.optional || shared.optional,
  }
}

/**
 * What a directory package's manifest declares, which only v13 records: a string is the
 * specifier and the version, a map may hold both. Maps without any specifier mean the
 * lock records no declarations; no maps at all mean there is nothing to declare.
 */
function readDeclarations(entry: Json): Json | undefined {
  const blocks = (['dependencies', 'optionalDependencies'] as const).filter(block => isMap(entry[block]))
  const declares = (value: unknown): boolean => !isMap(value) || value.specifier !== undefined
  if (blocks.length > 0 && !blocks.some(block => Object.values(entry[block] as Json).some(declares))) return undefined
  const output: Json = {}
  const injected: string[] = []
  for (const block of blocks) {
    const declared = Object.entries(entry[block] as Json).filter(([, value]) => declares(value))
    if (declared.length > 0) {
      output[block] = Object.fromEntries(declared.map(([alias, value]) => [alias, isMap(value) ? value.specifier : value]))
    }
    injected.push(...declared.filter(([, value]) => mapOf(value).injected === true).map(([alias]) => alias))
  }
  if (injected.length > 0) output.injected = injected
  return output
}

// === RESOLUTIONS ============================================================

const directoryOf = (key: string): string | undefined => {
  const range = rangeOf(withoutPeerGroups(key))
  return range?.startsWith('file:') === true ? range.slice('file:'.length) : undefined
}

const isCrate = (key: string): boolean => rangeOf(key)?.startsWith('crate:') === true

/** undefined for a package from a source that records no tarball hash; pnpm refuses such a lock. */
function readResolution(key: string, entry: Json): Json | undefined {
  const { resolution, integrity, revision } = entry
  const beside = { ...(integrity === undefined ? {} : { integrity }), ...(revision === undefined ? {} : { revision }) }
  if (resolution === undefined) {
    if (integrity !== undefined) return isCrate(key) ? { ...beside, type: 'crate' } : beside
    const directory = directoryOf(key)
    return directory === undefined ? undefined : { directory, type: 'directory' }
  }
  const recorded = mapOf(resolution)
  for (const [field, value] of Object.entries(beside)) {
    if (recorded[field] !== undefined && recorded[field] !== value) invalid(`${key} records two different values of ${field}`)
  }
  const read = { ...beside, ...withVariantIntegrity(recorded) }
  const binaries = Array.isArray(recorded.variants)
    ? (read as Json & { variants: Json[] }).variants.map(({ resolution: own }) => mapOf(own))
    : [read as Json]
  // Without one, a binary would be installed unchecked.
  if (binaries.some(({ type, integrity: own }) => type === 'binary' && own === undefined)) invalid(`${key} records no integrity`)
  return read
}

/** v13 writes the integrity of a platform variant beside its resolution, v9 inside. */
function withVariantIntegrity(resolution: Json): Json {
  if (!Array.isArray(resolution.variants)) return resolution
  return {
    ...resolution,
    variants: resolution.variants.map(variant => {
      const { resolution: own, integrity, ...rest } = mapOf(variant)
      return { resolution: { ...mapOf(own), ...(integrity === undefined ? {} : { integrity }) }, ...rest }
    }),
  }
}

/** The entry fields that record a resolution, without what the key already says. */
function writeResolution(key: string, value: unknown): Json {
  if (!isMap(value)) return {}
  const { integrity, revision, ...rest } = value
  const beside = { ...(integrity === undefined ? {} : { integrity }), ...(revision === undefined ? {} : { revision }) }
  if (integrity !== undefined && (isEmpty(rest) ? !isCrate(key) : rest.type === 'crate' && isCrate(key))) return beside
  if (rest.type === 'directory' && rest.directory === directoryOf(key)) return beside
  const resolution = !Array.isArray(rest.variants) ? rest : {
    ...rest,
    variants: rest.variants.map(variant => {
      const { resolution: own, ...others } = mapOf(variant)
      const { integrity: ownIntegrity, ...ownRest } = mapOf(own)
      return { resolution: sorted(Object.entries(ownRest)), ...(ownIntegrity === undefined ? {} : { integrity: ownIntegrity }), ...others }
    }),
  }
  return { resolution: sorted(Object.entries(resolution)), ...beside }
}

// === WRITE: V9 → V13 ========================================================

/** Writes a v9 document as the v13 lockfile of the same lock. */
export function writeV13(v9: YamlMap, { peerHashes, fromPnpm = true }: V13State = {}): string {
  const packages = Object.fromEntries(Object.entries(mapOf(v9.packages)).map(([key, entry]) => [key, mapOf(entry)]))
  const importers = mapOf(v9.importers)
  const rules = peerRulesOf(packages, mapOf(v9.settings), mapOf(v9.patchedDependencies), peerHashes)
  const { snapshots, importers: references } = nameSnapshots(v9, importers, rules, fromPnpm)

  const linked = oneToOne(Object.entries(importers).flatMap(([project, entry]) => linkedNames(project, mapOf(entry), importers)))
  const context: ImpliedContext = {
    catalogs: mapOf(v9.catalogs),
    injected: injectedDirectories([...snapshots.keys()]),
    linked,
  }
  const nameOf = new Map([...linked].map(([name, project]) => [project, name] as const))
  const document: Json = { lockfileVersion: V13 }
  const settings = writeSettings(v9)
  if (!isEmpty(settings)) document.settings = settings
  document.projects = sorted(Object.entries(importers).map(([project, entry]) =>
    [project, writeProject(project, mapOf(entry), references.get(project)!, nameOf.get(project), context)] as const))
  const entries = sorted([...snapshots].map(([key, list]) => [asTool(key), writePackage(key, packages[key] ?? {}, list)] as const))
  if (!isEmpty(entries)) document.packages = entries
  if (isMap(v9.time)) document.time = sorted(Object.entries(v9.time))
  const known: readonly string[] = [...SECTION_KEYS, ...LOCK_WIDE_KEYS]
  for (const [key, value] of Object.entries(v9)) if (!known.includes(key)) document[key] = value
  return writeDocument(document)
}

function nameSnapshots(v9: Json, importers: Json, rules: PeerRules, fromPnpm: boolean): ReturnType<typeof namePeerSnapshots> {
  const references = (block: unknown): Map<string, string> =>
    new Map(Object.entries(mapOf(block)).filter((entry): entry is [string, string] => typeof entry[1] === 'string'))
  const snapshots = new Map(Object.entries(mapOf(v9.snapshots)).map(([key, value]) => {
    const { id, dependencies, optionalDependencies, transitivePeerDependencies, optional } = mapOf(value)
    return [key, {
      ...(typeof id === 'string' ? { id } : {}),
      dependencies: references(dependencies),
      optionalDependencies: references(optionalDependencies),
      ...(Array.isArray(transitivePeerDependencies) ? { transitivePeerDependencies } : {}),
      optional: optional === true,
    }] as const
  }))
  const projects = new Map(Object.entries(importers).map(([project, entry]) => [
    project,
    new Map(DEPENDENCY_BLOCKS.flatMap(block => Object.entries(mapOf(mapOf(entry)[block]))
      .map(([alias, value]) => [alias, String(mapOf(value).version)] as const))),
  ] as const))
  try {
    // Another package manager lists no unbound peers at all; the graph's answer is better.
    const listsUnbound = fromPnpm || [...snapshots.values()].some(entry => entry.transitivePeerDependencies !== undefined)
    return namePeerSnapshots(snapshots, projects, rules, listsUnbound)
  } catch (cause) {
    if (!(cause instanceof PeerNamingError)) throw cause
    throw new LockfileError({
      code: 'IRREDUCIBLE_LOSS',
      message: `pnpm-v13: the lockfile cannot name every peer instance: ${cause.message}`,
      cause,
    })
  }
}

/** The projects a `workspace:` dependency links to, by the name it uses. */
function linkedNames(project: string, entry: Json, importers: Json): Array<[string, string]> {
  return DEPENDENCY_BLOCKS.flatMap(block => Object.entries(mapOf(entry[block])).flatMap(([alias, value]): Array<[string, string]> => {
    const { specifier, version } = mapOf(value)
    if (typeof specifier !== 'string' || !specifier.startsWith('workspace:')) return []
    if (typeof version !== 'string' || !version.startsWith('link:')) return []
    const target = linkedProject(project, version.slice('link:'.length))
    if (target === undefined || importers[target] === undefined) return []
    const range = specifier.slice('workspace:'.length)
    return [[rangeOf(range) === undefined ? alias : packageNameOf(range), target]]
  }))
}

function writeProject(
  project: string,
  entry: Json,
  references: ReadonlyMap<string, PeerRef>,
  name: string | undefined,
  context: ImpliedContext,
): Json {
  const output: Json = {}
  const meta = mapOf(entry.dependenciesMeta)
  for (const [key, value] of Object.entries(entry)) {
    if (key === 'dependenciesMeta') continue
    output[key] = !(DEPENDENCY_BLOCKS as readonly string[]).includes(key) ? value : sorted(
      Object.entries(mapOf(value)).map(([alias, dependency]) => {
        const specifier = String(mapOf(dependency).specifier)
        return [alias, writeProjectDependency(
          specifier, references.get(alias)!, flagsOf(mapOf(meta[alias])), impliedVersion(project, alias, specifier, context),
        )] as const
      }))
  }
  return { ...(name === undefined ? {} : { name }), ...sorted(Object.entries(output)) }
}

function writeProjectDependency(specifier: string, reference: PeerRef, flags: Json, implied: string | undefined): unknown {
  const written = asTool(specifier)
  const isImplied = implied === reference.version
  if (isImplied && reference.with === undefined && isEmpty(flags)) return written
  return { specifier: written, ...(isImplied ? {} : { version: asTool(reference.version) }), ...writeBindings(reference), ...flags }
}

/** pnpm's order of the package fields; the others follow alphabetically. */
const PACKAGE_KEY_ORDER = [
  'resolution', 'integrity', 'version', 'engines', 'cpu', 'os', 'libc', 'hasBin', 'prepare', 'bundledDependencies',
  'peerDependencies', 'specifiers', 'id', 'optional', 'dependencies', 'optionalDependencies', 'snapshots',
]

function inPackageOrder(entry: Json): Json {
  const rank = (key: string): number => {
    const at = PACKAGE_KEY_ORDER.indexOf(key)
    return at < 0 ? PACKAGE_KEY_ORDER.length : at
  }
  return Object.fromEntries(Object.entries(entry).filter(([, value]) => value !== undefined)
    .sort((a, b) => rank(a[0]) - rank(b[0]) || cmp(a[0], b[0])))
}

function writePackage(key: string, metadata: Json, snapshots: readonly PeerSnapshot[]): Json {
  const { resolution, peerDependencies, peerDependenciesMeta, specifiers, engines, ...rest } = metadata
  // The registry can change this notice after the version is locked, so v13 leaves it out.
  delete rest.deprecated
  const { shared, own } = hoist(snapshots)
  const directory = mapOf(resolution).type === 'directory'
  const written = writeSnapshot(shared)
  return inPackageOrder({
    ...writeResolution(key, resolution),
    ...rest,
    ...(isMap(engines) ? { engines: sorted(Object.entries(engines)) } : {}),
    ...written,
    ...(directory ? writeDeclared(shared, isMap(specifiers) ? specifiers : undefined) : {}),
    peerDependencies: writePeers(mapOf(peerDependencies), mapOf(peerDependenciesMeta), shared),
    ...(own === undefined ? {} : { snapshots: own.map(entry => inPackageOrder(writeSnapshot(entry))) }),
  })
}

/** What all instances share is written once in the entry; `own` holds the rest. */
function hoist(snapshots: readonly PeerSnapshot[]): { shared: PeerSnapshot; own?: PeerSnapshot[] } {
  const [first, ...others] = snapshots
  if (first === undefined || others.length === 0) return { shared: first! }
  const common = (block: (entry: PeerSnapshot) => PeerRefs): PeerRefs => new Map([...block(first)].filter(([name, reference]) =>
    others.every(other => {
      const same = block(other).get(name)
      return same !== undefined && sameRef(same, reference)
    })))
  const sameValue = <T>(value: (entry: PeerSnapshot) => T): T | undefined =>
    (others.every(other => JSON.stringify(value(other)) === JSON.stringify(value(first))) ? value(first) : undefined)
  const shared: PeerSnapshot = {
    id: sameValue(entry => entry.id),
    dependencies: common(entry => entry.dependencies),
    optionalDependencies: common(entry => entry.optionalDependencies),
    peers: common(entry => entry.peers),
    below: common(entry => entry.below),
    unbound: sameValue(entry => entry.unbound),
    optional: snapshots.every(entry => entry.optional),
  }
  const without = (own: PeerRefs, both: PeerRefs): PeerRefs => new Map([...own].filter(([name]) => !both.has(name)))
  return {
    shared,
    own: snapshots.map(entry => ({
      id: shared.id === undefined ? entry.id : undefined,
      dependencies: without(entry.dependencies, shared.dependencies),
      optionalDependencies: without(entry.optionalDependencies, shared.optionalDependencies),
      peers: without(entry.peers, shared.peers),
      below: without(entry.below, shared.below),
      unbound: shared.unbound === undefined ? entry.unbound : undefined,
      optional: entry.optional && !shared.optional,
    })),
  }
}

function writeSnapshot({ id, dependencies, optionalDependencies, peers, below, unbound, optional }: PeerSnapshot): Json {
  const block = (references: PeerRefs): Json | undefined =>
    (references.size === 0 ? undefined : sorted([...references].map(([name, reference]) => [name, writeRef(reference)] as const)))
  const bindings = writePeers({}, {}, { peers, below })
  return {
    id,
    optional: optional ? true : undefined,
    dependencies: block(dependencies),
    optionalDependencies: block(optionalDependencies),
    peerDependencies: bindings,
    unboundPeerDependencies: unbound,
  }
}

/** One map for what v9 keeps in two and the suffix: ranges, optional marks and bindings. */
function writePeers(ranges: Json, meta: Json, { peers, below }: Pick<PeerSnapshot, 'peers' | 'below'>): Json | undefined {
  const names = [...new Set([...Object.keys(ranges), ...Object.keys(meta), ...peers.keys(), ...below.keys()])]
  if (names.length === 0) return undefined
  return sorted(names.map(name => {
    const bound = below.get(name) ?? peers.get(name)
    const optional = mapOf(meta[name]).optional
    if (bound === undefined && meta[name] === undefined) return [name, ranges[name]] as const
    return [name, {
      specifier: ranges[name],
      ...(bound === undefined ? {} : writeRefMap(bound)),
      ...(meta[name] === undefined ? {} : { optional: optional === true }),
      ...(below.has(name) ? { below: true } : {}),
    }] as const
  }))
}

/** A directory package tells its references from the specifiers its manifest declares. */
function writeDeclared({ dependencies, optionalDependencies }: PeerSnapshot, specifiers: Json | undefined): Json {
  const injected = Array.isArray(specifiers?.injected) ? specifiers!.injected as string[] : []
  const write = (references: PeerRefs, declared: Json): Json | undefined => {
    const names = [...new Set([...Object.keys(declared), ...references.keys()])]
    if (names.length === 0) return undefined
    return sorted(names.map(name => {
      const reference = references.get(name)
      const specifier = declared[name]
      const isInjected = specifier !== undefined && injected.includes(name)
      if (specifier !== undefined && !isInjected && reference?.with === undefined && reference?.version === specifier) {
        return [name, specifier] as const
      }
      return [name, {
        specifier,
        ...(reference === undefined ? {} : writeRefMap(reference)),
        ...(isInjected ? { injected: true } : {}),
      }] as const
    }))
  }
  return {
    dependencies: write(dependencies, mapOf(specifiers?.dependencies)) ?? (specifiers === undefined ? {} : undefined),
    optionalDependencies: write(optionalDependencies, mapOf(specifiers?.optionalDependencies)),
  }
}
