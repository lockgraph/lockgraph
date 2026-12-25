// Live HTTPS RegistryAdapter — Phase D-A.
//
// Implements the Phase C `RegistryAdapter` contract over the npm
// registry HTTP API (npmjs.org and bug-compatible mirrors). Pure read
// facade: `packument(name)` does ONE GET, `resolve(name, range)` reuses
// the packument it just fetched. No caching, no retries, no tarball
// reads — those layers stack on top via CacheAdapter (Phase D-B) and
// the modify/complete tree-walks (already landed on Phase B/Phase C).
//
// Normalization: the npm registry returns each version under
// `versions[v]` with `dist.tarball` / `dist.integrity` nested under dist.
// Per Phase C contract `PackumentVersion.tarball` / `.integrity` are
// flat fields, so we lift them out of `dist` during normalization.
// dist-tags ship under the hyphenated key `'dist-tags'`; we re-key it
// to `distTags` for the contract.
//
// Fetch impl: `opts.fetch` overrides (tests pass a spy); otherwise the
// default is node-fetch-native — `globalThis.fetch` on Node 18+ (zero-
// overhead passthrough), a polyfill on Node 14–17 (the lib's runtime
// floor). Real network calls happen ONLY when no `fetch` override is
// supplied AND the consumer triggers a method. Proxy / custom-CA
// environments should inject a pre-configured `opts.fetch`: the default
// reads no `HTTP_PROXY` env below Node 24.

import semver from 'semver'
import { LockfileError } from '../api/errors.ts'
import { fetch as nodeFetchNative } from 'node-fetch-native'
import { parseSri, isEmptyIntegrity, mergeIntegrity, emptyIntegrity } from '../recipe/integrity.ts'
import { isStringList } from './payload.ts'
import {
  isWithinRegistryRoute,
  registryRouteFor,
  resolveRegistry,
  DEFAULT_REGISTRY,
  type RegistryConfig,
  type RegistryRoute,
  type ResolveRegistryOptions,
} from './config.ts'
import type {
  Limiter,
  MutablePackumentVersion,
  Packument,
  PackumentVersion,
  RemoteArtifactRegistry,
} from './types.ts'

interface RegistryTransportOptions {
  /** Fetch implementation override for proxies, custom CAs, and tests. */
  readonly fetch?: typeof fetch
  /** Scheduling policy shared by metadata and artifact byte requests. */
  readonly limit?: Limiter
}

export interface LiveRegistryDirectOptions extends RegistryTransportOptions {
  /** Registry URL. Default: 'https://registry.npmjs.org'. */
  readonly url?: string
  /** Full `Authorization` header value (`Bearer …` / `Basic …`), used verbatim —
   *  takes precedence over `auth`. Supplied by `fromConfig` (`authHeaderFor`) so
   *  Basic-auth registries get the right scheme. */
  readonly authHeader?: string
  readonly cwd?: never
  readonly config?: never
  readonly registry?: never
  readonly env?: never
  readonly home?: never
  /**
   * Fetch implementation. Default: node-fetch-native (native `fetch` on Node
   * 18+, polyfill on 14–17). Pass to mock in tests, or to supply a
   * proxy / custom-CA-configured client. This is ALSO where RETRY (backoff) and
   * an HTTP RESPONSE CACHE belong — compose your own (e.g. `make-fetch-happen`);
   * the library ships no retry/cache policy. Guardrail: a retried or cached GET
   * (packument / manifest) must return the SAME bytes — else the lock diverges
   * (frozen-clean). The POST audit is retry-safe for availability only; NEVER
   * cache it (advisories are time-varying — a stale cache under-remediates).
   */
  /**
   * Scheduling policy for EVERY registry call (packument / manifest / audit) —
   * a concurrency pool / rate limiter / debouncer. The library ships none; wrap
   * with your own (e.g. `p-limit`). Also surfaced on the adapter as `.limit` so
   * a custom completion constraint can share the same quota. Unset ⇒ immediate.
   */
}

export interface LiveRegistryDiscoveryOptions
  extends ResolveRegistryOptions, RegistryTransportOptions {
  readonly cwd: string
  readonly url?: never
  readonly authHeader?: never
}

export interface LiveRegistryConfigOptions extends RegistryTransportOptions {
  readonly config: RegistryConfig
  readonly cwd?: never
  readonly registry?: never
  readonly env?: never
  readonly home?: never
  readonly url?: never
  readonly authHeader?: never
}

export type LiveRegistryOptions =
  | LiveRegistryDiscoveryOptions
  | LiveRegistryConfigOptions
  | LiveRegistryDirectOptions

/** @internal pre-0.6 direct-constructor input. */
interface LegacyLiveRegistryOptions extends RegistryTransportOptions {
  readonly url?: string
  readonly auth?: string
  readonly authHeader?: string
}

// The three option shapes are exclusive, and the public types say so. A field of
// another shape would otherwise be dropped without a word: a `url` next to `cwd`
// would leave the discovered registry in charge, and a dialect name without
// `cwd` would fall through to the default registry. Such a call is refused as a
// TypeError before anything is read or requested. A field set to `undefined` or
// `null` counts as absent, so callers can forward optional values unchanged.
const SHAPE_FIELDS = {
  discovery: ['cwd', 'config', 'registry', 'env', 'home'],
  config: ['config'],
  direct: ['url', 'authHeader', 'auth'],
} as const
const TRANSPORT_FIELDS = ['fetch', 'limit'] as const

function assertLiveRegistryShape(opts: unknown): void {
  if (opts === null || typeof opts !== 'object') {
    throw new TypeError('liveRegistry: options must be an object')
  }
  const given = Object.keys(opts).filter(key => (opts as Record<string, unknown>)[key] != null)
  const value = (key: string): unknown => (opts as Record<string, unknown>)[key]
  for (const key of TRANSPORT_FIELDS) {
    if (given.includes(key) && typeof value(key) !== 'function') {
      throw new TypeError(`liveRegistry: opts.${key} is not a function`)
    }
  }
  const config = value('config')
  const shape = given.includes('cwd')
    ? 'discovery'
    : typeof config === 'object' && config !== null
      ? 'config'
      : given.includes('config') || given.some(key => ['registry', 'env', 'home'].includes(key))
        ? undefined
        : 'direct'
  if (shape === undefined) {
    throw new TypeError('liveRegistry: config as a dialect name, registry, env and home need cwd to discover the configuration')
  }
  if (shape === 'discovery' && typeof value('cwd') !== 'string') {
    throw new TypeError('liveRegistry: cwd must be a string')
  }
  const allowed: readonly string[] = SHAPE_FIELDS[shape]
  const known: readonly string[] = Object.values(SHAPE_FIELDS).flat()
  const foreign = given.filter(key => known.includes(key) && !allowed.includes(key))
  if (foreign.length > 0) {
    const anchor = shape === 'discovery' ? 'cwd' : shape === 'config' ? 'a config object' : 'url'
    throw new TypeError(`liveRegistry: ${foreign.join(', ')} cannot be combined with ${anchor}; pick one option shape`)
  }
}

/** A raw npm advisory object, passed through UNnormalized — audit semantics
 *  (severity, vulnerable ranges, fix selection) are the consumer's, not the
 *  lib's. Shape per the npm bulk-advisory endpoint. */
export type RawAdvisory = Readonly<Record<string, unknown>>

export interface AuditOptions {
  /** Max packages per bulk request (the endpoint is size-limited). Default 250. */
  readonly chunkSize?: number
}

/** `liveRegistry`'s adapter — the read facade (`packument`/`resolve`) plus a
 *  thin RAW bulk-advisory fetch. */
export interface LiveRegistryAdapter extends RemoteArtifactRegistry {
  /** POST the `{ name: versions[] }` map to
   *  `<registry>/-/npm/v1/security/advisories/bulk` (chunked by `chunkSize`),
   *  returning the RAW per-package advisories merged across chunks. No
   *  normalization — only packages WITH advisories appear in the result. */
  audit(
    packages: Readonly<Record<string, readonly string[]>>,
    options?: AuditOptions,
  ): Promise<Readonly<Record<string, readonly RawAdvisory[]>>>
}

const DEFAULT_URL    = DEFAULT_REGISTRY
const INSTALL_ACCEPT = 'application/vnd.npm.install-v1+json, application/json;q=0.8'

// === API ====================================================================

export function liveRegistry(opts?: LiveRegistryOptions): LiveRegistryAdapter
/** @internal pre-0.6 overload. */
export function liveRegistry(opts?: LegacyLiveRegistryOptions): LiveRegistryAdapter
export function liveRegistry(
  opts: LiveRegistryOptions | LegacyLiveRegistryOptions = {},
): LiveRegistryAdapter {
  assertLiveRegistryShape(opts)
  if ('cwd' in opts && typeof opts.cwd === 'string') {
    const { cwd, fetch, limit, config, registry, env, home } = opts
    return liveRegistryFromConfig(resolveRegistry(cwd, {
      config,
      ...(registry === undefined ? {} : { registry }),
      ...(env === undefined ? {} : { env }),
      ...(home === undefined ? {} : { home }),
    }), fetch, limit)
  }
  if ('config' in opts && typeof opts.config === 'object' && opts.config !== null) {
    return liveRegistryFromConfig(opts.config, opts.fetch, opts.limit)
  }
  const fetchImpl = opts.fetch ?? (nodeFetchNative as typeof fetch)
  // Every registry call runs through the caller's scheduler (pool / rate-limit /
  // debounce). Unset ⇒ identity (immediate). Also surfaced on the adapter below.
  const limit: Limiter = opts.limit ?? (task => task())

  const legacyAuth = 'auth' in opts ? opts.auth : undefined
  const authHeader = opts.authHeader ?? (legacyAuth !== undefined ? `Bearer ${legacyAuth}` : undefined)
  return endpointBoundRegistryClient(
    directRegistryRoute(opts.url ?? DEFAULT_URL, authHeader),
    fetchImpl,
    limit,
  )
}

// === REQUEST FAILURES ========================================================

type RegistryOperation = 'packument' | 'audit'

/**
 * A registry the caller pointed us at answered with an error status, or could not
 * be reached at all. Either way the operation cannot proceed on evidence it was
 * told to use, so it refuses with a typed error instead of a bare `Error`: the
 * caller can tell an unavailable or unauthorized registry from a library bug.
 * A 404 is not a failure; it means the package does not exist.
 */
function registryRequestFailed(
  operation: RegistryOperation,
  subject: string,
  url: string,
  failure: Readonly<{ status: number }> | Readonly<{ cause: unknown }>,
): LockfileError {
  const reason = 'status' in failure
    ? `answered ${failure.status}`
    : `could not be reached (${failure.cause instanceof Error ? failure.cause.message : String(failure.cause)})`
  // Credentials travel in headers; a registry URL configured with userinfo
  // (`https://user:token@host/`) must still not reach a message or diagnostic.
  const shown = url.replace(/^([a-z][a-z\d+.-]*:\/\/)[^/@]*@/iu, '$1***@')
  const message = `liveRegistry: ${operation} request to ${shown} ${reason}`
  return new LockfileError({
    code: 'REGISTRY_UNAVAILABLE',
    message,
    ...('cause' in failure ? { cause: failure.cause } : {}),
    diagnostics: [{
      code: 'REGISTRY_UNAVAILABLE',
      severity: 'error',
      subject,
      message,
      data: { operation, url: shown, ...('status' in failure ? { status: failure.status } : {}) },
    }],
  })
}

// Wraps the transport call only, inside the caller's scheduler: a rejection from
// the scheduler itself (a cleared queue, an abort) is the caller's, not the
// registry's, and propagates unchanged.
async function registryRequest(
  operation: RegistryOperation,
  subject: string,
  url: string,
  send: () => Promise<Response>,
): Promise<Response> {
  try {
    return await send()
  } catch (cause) {
    if (cause instanceof LockfileError) throw cause
    throw registryRequestFailed(operation, subject, url, { cause })
  }
}

// === ENDPOINT-BOUND CLIENT ==================================================

/** Bind one registry route to its transport and scheduling policy. All npm
 *  protocol operations below share this single credential attachment boundary. */
function endpointBoundRegistryClient(
  route: RegistryRoute,
  fetchImpl: typeof fetch,
  limit: Limiter,
): LiveRegistryAdapter {
  const baseUrl = stripTrailingSlash(route.registryUrl)

  // Fetch the FULL single-version manifest (`<registry>/<pkg>/<version>`, ~1-2 KB) —
  // used to backfill fields the abbreviated (corgi) packument omits, notably `libc`.
  // Returns undefined on any failure so the caller falls back to the corgi version.
  const fetchVersionManifest = async (name: string, version: string): Promise<PackumentVersion | undefined> => {
    const url = `${baseUrl}/${encodePackageName(name)}/${version}`
    const headers = registryHeaders(route, { accept: 'application/json' })
    try {
      const response = await limit(() => fetchImpl(url, { headers }))
      if (!response.ok) return undefined
      return normalizeVersion(name, version, await response.json())
    } catch {
      return undefined
    }
  }

  return {
    async packument(name) {
      const url = `${baseUrl}/${encodePackageName(name)}`
      const headers = registryHeaders(route, {
        accept: INSTALL_ACCEPT,
      })

      const response = await limit(() => registryRequest('packument', name, url, () => fetchImpl(url, { headers })))
      if (response.status === 404) return undefined
      if (!response.ok) throw registryRequestFailed('packument', name, url, { status: response.status })

      const body = await response.json()
      return normalizePackument(name, body)
    },

    async resolve(name, range) {
      const packument = await this.packument(name)
      if (packument === undefined) return undefined

      let version: string | undefined
      if (packument.versions[range] !== undefined) {
        version = range
      } else if (packument.distTags[range] !== undefined) {
        version = packument.distTags[range]
      } else {
        try {
          version = semver.maxSatisfying(Object.keys(packument.versions), range) ?? undefined
        } catch {
          return undefined
        }
      }
      if (version === undefined) return undefined
      const base = packument.versions[version]
      if (base === undefined) return undefined

      // The abbreviated (corgi) packument DROPS `libc`, so a linux platform package
      // would emit `conditions: os=linux & cpu=x64` MISSING `& libc=<glibc|musl>` —
      // which yarn re-adds on `install --immutable` (YN0028).
      // Backfill a linux version from the light single-version manifest (full
      // os/cpu/libc). Non-linux platform packages carry no libc, so corgi is already
      // complete for them (verified byte-identical for os+cpu-only entries).
      if (base.os?.includes('linux') === true && base.libc === undefined) {
        const full = await fetchVersionManifest(name, version)
        if (full !== undefined) return full
      }
      return base
    },

    // Full single-version manifest — the fields corgi omits (notably `license`).
    // Surfaces the same fetch `resolve` uses for its `libc` backfill.
    manifest(name, version) {
      return fetchVersionManifest(name, version)
    },

    async audit(pkgs, opts = {}) {
      const chunkSize = opts.chunkSize ?? 250
      const url = `${baseUrl}/-/npm/v1/security/advisories/bulk`
      const headers = registryHeaders(route, { 'content-type': 'application/json', accept: 'application/json' })

      const names = Object.keys(pkgs)
      const out: Record<string, RawAdvisory[]> = {}
      for (let i = 0; i < names.length; i += chunkSize) {
        const batch: Record<string, string[]> = {}
        for (const name of names.slice(i, i + chunkSize)) batch[name] = [...pkgs[name]!]
        // `redirect: 'manual'` → a 3xx surfaces as a non-ok response and throws below,
        // rather than re-POSTing the package list to a redirect target (credential
        // attachment invariant: "advisory POST rejects on >=300").
        const subject = Object.keys(batch).join(', ')
        const response = await limit(() => registryRequest('audit', subject, url, () => fetchImpl(url, { method: 'POST', headers, body: JSON.stringify(batch), redirect: 'manual' })))
        if (!response.ok) throw registryRequestFailed('audit', subject, url, { status: response.status })
        const body = (await response.json()) as Record<string, unknown>
        for (const [name, advisories] of Object.entries(body)) {
          (out[name] ??= []).push(...(Array.isArray(advisories) ? (advisories as RawAdvisory[]) : []))
        }
      }
      return out
    },

    // Surface the BOUND scheduler (identity-defaulted, always callable) so a
    // direct `registry.limit(task)` never NPEs, and completion can forward it to
    // custom constraints (`ConditionContext.limit`) — one quota for registry + checkers.
    limit,

    artifactRoute() {
      return Object.freeze({
        registryUrl: baseUrl,
        fetch: fetchImpl,
        authHeaderFor: route.authHeaderFor,
        limit,
      })
    },
  }
}

// === INTERNALS ==============================================================

function directRegistryRoute(registryUrl: string, authHeader: string | undefined): RegistryRoute {
  const baseUrl = stripTrailingSlash(registryUrl)
  // Never send a credential over a plaintext channel — matches resolveRegistry's
  // https-only `authHeaderFor`, and defends the raw direct-constructor path too.
  const safeAuthHeader = baseUrl.startsWith('https:') ? authHeader : undefined
  return Object.freeze({
    registryUrl: baseUrl,
    authHeader: safeAuthHeader,
    authHeaderFor(url: string) {
      return safeAuthHeader !== undefined && isWithinRegistryRoute(url, baseUrl)
        ? safeAuthHeader
        : undefined
    },
  })
}

function registryHeaders(
  route: RegistryRoute,
  headers: Record<string, string>,
): Record<string, string> {
  if (route.authHeader !== undefined) headers.authorization = route.authHeader
  return headers
}

function stripTrailingSlash(url: string): string {
  return url.endsWith('/') ? url.slice(0, -1) : url
}

function encodePackageName(name: string): string {
  // Scoped packages encode their slash; unscoped names are URL-safe.
  // E.g. `@scope/pkg` -> `@scope%2Fpkg`.
  return name.startsWith('@') ? name.replace('/', '%2F') : name
}

function normalizePackument(name: string, body: any): Packument {
  const rawDistTags: Record<string, string> = body?.['dist-tags'] ?? body?.distTags ?? {}
  const rawVersions: Record<string, any>   = body?.versions ?? {}

  const versions: Record<string, PackumentVersion> = {}
  for (const [version, raw] of Object.entries(rawVersions)) {
    versions[version] = normalizeVersion(name, version, raw)
  }

  return {
    name:     typeof body?.name === 'string' ? body.name : name,
    distTags: { ...rawDistTags },
    versions,
  }
}

function normalizeVersion(name: string, version: string, raw: any): PackumentVersion {
  const dist: any = raw?.dist ?? {}
  const out: MutablePackumentVersion = {
    name:    typeof raw?.name === 'string' ? raw.name : name,
    version: typeof raw?.version === 'string' ? raw.version : version,
  }
  if (typeof dist.integrity === 'string') {
    const integrity = parseSri(dist.integrity, 'registry')
    if (!isEmptyIntegrity(integrity)) out.integrity = integrity
  }
  // `dist.shasum` is the registry's legacy sha1 OF THE PUBLISHED TARBALL (a raw 40-hex
  // sha1, served alongside — or instead of — the SRI in `dist.integrity`). Origin states
  // what the value IS and where it came FROM, so registry metadata is `registry`, exactly
  // like `dist.integrity` above. This is the same value, and the same origin, that the
  // deno adapter records when a shasum-only packument (cnpm mirrors) puts the bare hex in
  // deno.lock's integrity FIELD (`_deno-core.ts`).
  //
  // NOT `url-fragment`: that origin names a lockfile SLOT — the `#<sha1>` yarn 1.0–1.5
  // glue onto a `resolved` URL — and by _common.md §3.2 it must never enter the integrity
  // multiset at all (the lockgraph emitter throws INVARIANT_VIOLATION on one). Tagging it
  // so made this sha1 non-SRI-emittable, which DROPPED it on every emit and made strict
  // equivalence report a false difference against the identical deno-parsed digest.
  if (typeof dist.shasum === 'string' && /^[0-9a-f]{40}$/i.test(dist.shasum)) {
    out.integrity = mergeIntegrity(out.integrity ?? emptyIntegrity(),
      { hashes: [{ algorithm: 'sha1', digest: dist.shasum.toLowerCase(), origin: 'registry' }] })
  }
  if (typeof dist.tarball   === 'string') out.tarball   = dist.tarball
  if (isStringMap(raw?.dependencies))         out.dependencies         = { ...raw.dependencies }
  if (isStringMap(raw?.devDependencies))      out.devDependencies      = { ...raw.devDependencies }
  if (isStringMap(raw?.optionalDependencies)) out.optionalDependencies = { ...raw.optionalDependencies }
  if (isStringMap(raw?.peerDependencies))     out.peerDependencies     = { ...raw.peerDependencies }
  if (isObject(raw?.peerDependenciesMeta))    out.peerDependenciesMeta = { ...raw.peerDependenciesMeta }
  if (isStringMap(raw?.engines))              out.engines              = { ...raw.engines }
  if (raw?.funding !== undefined)             out.funding              = raw.funding
  if (Array.isArray(raw?.os))                 out.os                   = raw.os.filter((v: any) => typeof v === 'string')
  if (Array.isArray(raw?.cpu))                out.cpu                  = raw.cpu.filter((v: any) => typeof v === 'string')
  if (Array.isArray(raw?.libc))               out.libc                 = raw.libc.filter((v: any) => typeof v === 'string')
  if (typeof raw?.deprecated === 'string')    out.deprecated           = raw.deprecated
  if (isObject(raw?.scripts) && ['preinstall', 'install', 'postinstall']
    .some(name => typeof raw.scripts[name] === 'string')) out.hasInstallScript = true
  const license = normalizeLicense(raw)
  if (license !== undefined)                  out.license              = license
  // Module-format fields (full manifest only; corgi omits them) — for custom
  // module-format constraints via ctx.manifest().
  if (typeof raw?.type === 'string')          out.type                 = raw.type
  if (typeof raw?.main === 'string')          out.main                 = raw.main
  if (raw?.exports !== undefined)             out.exports              = raw.exports
  if (typeof raw?.bin === 'string' || isStringMap(raw?.bin)) {
    out.bin = typeof raw.bin === 'string' ? raw.bin : { ...raw.bin }
  }
  if (Array.isArray(raw?.bundledDependencies)) {
    out.bundledDependencies = raw.bundledDependencies.filter((v: any) => typeof v === 'string')
  } else if (Array.isArray(raw?.bundleDependencies)) {
    // npm registry historically uses both spellings.
    out.bundledDependencies = raw.bundleDependencies.filter((v: any) => typeof v === 'string')
  }
  if (isStringList(raw?.workspaces)) out.workspaces = [...raw.workspaces]
  return out
}

// Normalize npm's several `license` shapes to a single SPDX-id string (or an
// expression, left verbatim for the constraint layer to treat as unevaluable):
//   - `license: "MIT"`                     → `"MIT"`
//   - `license: { type: "MIT", url }`      → `"MIT"` (deprecated object form)
//   - `licenses: [{ type: "MIT" }, …]`     → `"MIT OR …"` (deprecated array form)
// The abbreviated (corgi) packument omits `license` entirely, so this only
// yields a value on a full single-version manifest.
function normalizeLicense(raw: any): string | undefined {
  const l = raw?.license
  // Empty / whitespace-only license strings are "unknown", not the id "" —
  // return undefined so a constraint treats them as unknown, not a comparable id.
  if (typeof l === 'string') return l.trim() === '' ? undefined : l
  if (isObject(l) && typeof l.type === 'string') return l.type.trim() === '' ? undefined : l.type
  if (Array.isArray(raw?.licenses)) {
    const types = raw.licenses
      .map((e: any) => (typeof e === 'string' ? e : isObject(e) && typeof e.type === 'string' ? e.type : undefined))
      .filter((v: unknown): v is string => typeof v === 'string')
    if (types.length > 0) return types.join(' OR ')
  }
  return undefined
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isStringMap(value: unknown): value is Record<string, string> {
  if (!isObject(value)) return false
  for (const v of Object.values(value)) {
    if (typeof v !== 'string') return false
  }
  return true
}

function liveRegistryFromConfig(
  config: RegistryConfig,
  fetchOverride?: typeof fetch,
  limitOverride?: Limiter,
): LiveRegistryAdapter {
  const fetchImpl = fetchOverride ?? (nodeFetchNative as typeof fetch)
  const limit: Limiter = limitOverride ?? (task => task())
  const adapterFor = (name: string): LiveRegistryAdapter => {
    return endpointBoundRegistryClient(registryRouteFor(config, name), fetchImpl, limit)
  }

  return {
    packument(name) {
      return adapterFor(name).packument(name)
    },
    resolve(name, range) {
      return adapterFor(name).resolve(name, range)
    },
    manifest(name, version) {
      return adapterFor(name).manifest!(name, version)
    },
    async audit(packages, auditOptions) {
      const grouped = new Map<string, { route: RegistryRoute; packages: Record<string, string[]> }>()
      for (const [name, versions] of Object.entries(packages)) {
        const route = registryRouteFor(config, name)
        const group = grouped.get(route.registryUrl) ?? { route, packages: {} }
        group.packages[name] = [...versions]
        grouped.set(route.registryUrl, group)
      }
      const output: Record<string, RawAdvisory[]> = {}
      for (const { route, packages: group } of grouped.values()) {
        const found = await endpointBoundRegistryClient(route, fetchImpl, limit).audit(group, auditOptions)
        for (const [name, advisories] of Object.entries(found)) {
          (output[name] ??= []).push(...advisories)
        }
      }
      return output
    },
    artifactRoute(name) {
      const route = registryRouteFor(config, name)
      return Object.freeze({
        registryUrl: route.registryUrl,
        fetch: fetchImpl,
        authHeaderFor: route.authHeaderFor,
        limit,
      })
    },
    limit,
  }
}

/** @internal Pre-0.6 named-constructor options. */
export interface FromConfigOptions extends ResolveRegistryOptions {
  /** Fetch override (proxy / custom-CA / test spy), forwarded to `liveRegistry`. */
  fetch?: typeof fetch
  /** Scheduling policy shared by registry metadata and artifact byte requests. */
  limit?: Limiter
}

// `liveRegistry.fromConfig(cwd, name?)` — named-constructor sugar that resolves
// the registry URL (scope-aware for `name`) and its host-bound token from the PM
// config under `cwd` (§registry/config), then opens a `liveRegistry` against it.
// The token is https-only by construction (`tokenFor` never returns one for a
// plaintext URL), so it is never sent over an insecure channel.
// eslint-disable-next-line @typescript-eslint/no-namespace
/** @internal Pre-0.6 named constructor retained only for source compatibility. */
export namespace liveRegistry {
  export function fromConfig(cwd: string, opts: FromConfigOptions): LiveRegistryAdapter
  /** @deprecated Pass only `(cwd, options)`; the returned adapter now routes
   * each package name through the resolved scope-aware registry configuration. */
  export function fromConfig(
    cwd: string,
    name: string | undefined,
    opts: FromConfigOptions,
  ): LiveRegistryAdapter
  export function fromConfig(
    cwd: string,
    nameOrOptions: string | FromConfigOptions | undefined,
    legacyOptions?: FromConfigOptions,
  ): LiveRegistryAdapter {
    if (legacyOptions !== undefined) {
      const opts = legacyOptions
      const cfg = resolveRegistry(cwd, opts)
      const route = registryRouteFor(cfg,
        typeof nameOrOptions === 'string' ? nameOrOptions : '',
      )
      const fetchImpl = opts.fetch ?? (nodeFetchNative as typeof fetch)
      const limit: Limiter = opts.limit ?? (task => task())
      return endpointBoundRegistryClient(route, fetchImpl, limit)
    }

    if (nameOrOptions === undefined || typeof nameOrOptions === 'string') {
      throw new TypeError('liveRegistry.fromConfig: options are required')
    }
    const opts = nameOrOptions
    const cfg = resolveRegistry(cwd, opts)
    return liveRegistryFromConfig(cfg, opts.fetch, opts.limit)
  }
}
