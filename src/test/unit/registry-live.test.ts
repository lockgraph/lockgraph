// Phase D-A — `liveRegistry` HTTPS adapter unit suite.
//
// All tests use a mock `fetch` (vi.fn) — NEVER hit a real network. The
// suite covers the contract surface (packument 200/404/5xx, scoped name
// encoding, auth header, custom URL) and the resolve() dispatch matrix
// (exact / dist-tag / range / unresolved / unknown package).

import { describe, expect, it, vi } from 'vitest'
import { LockfileError, liveRegistry, type LiveRegistryDirectOptions } from '../../main/ts/index.ts'
import {
  canonicalDigest,
  emitSri,
  integrityEquivalent,
  tarballHashes,
} from '../../main/ts/recipe/integrity.ts'
import { encodeIntegrityColumn } from '../../main/ts/formats/lockgraph.ts'
import * as denoV5 from '../../main/ts/formats/deno-v5.ts'
import { deriveResolvedFromCanonical } from '../../main/ts/formats/yarn-classic.ts'

const LODASH_BODY = {
  name: 'lodash',
  'dist-tags': { latest: '4.17.21' },
  versions: {
    '4.16.0': {
      name:    'lodash',
      version: '4.16.0',
      dist:    {
        tarball:   'https://registry.npmjs.org/lodash/-/lodash-4.16.0.tgz',
        integrity: 'sha512-aaa==',
      },
    },
    '4.17.20': {
      name:    'lodash',
      version: '4.17.20',
      dist:    {
        tarball:   'https://registry.npmjs.org/lodash/-/lodash-4.17.20.tgz',
        integrity: 'sha512-bbb==',
      },
    },
    '4.17.21': {
      name:         'lodash',
      version:      '4.17.21',
      dist:         {
        tarball:   'https://registry.npmjs.org/lodash/-/lodash-4.17.21.tgz',
        integrity: 'sha512-6IMTriUmvsjHUjNtEDudZfuDQUoWXVxKHhlEGSk81n4YFS+r/Kl99wXiwlVXtPBtJenozv2P+hxDsw9eA7Xo6g==',
      },
      dependencies: { 'pretend-dep': '^1.0.0' },
      engines:      { node: '>=4' },
      funding:      { url: 'https://example.test/fund' },
      scripts:      { install: 'node install.js' },
      workspaces:   ['packages/b', 'packages/a'],
    },
  },
}

interface MockResponseInit {
  status?:   number
  body?:     unknown
  jsonThrows?: boolean
}

function mockResponse({ status = 200, body = {}, jsonThrows = false }: MockResponseInit = {}) {
  return {
    ok:     status >= 200 && status < 300,
    status,
    json:   async () => {
      if (jsonThrows) throw new Error('invalid json')
      return body
    },
  } as Response
}

function buildOpts(
  spy: typeof fetch,
  extras: Partial<LiveRegistryDirectOptions> = {},
): LiveRegistryDirectOptions {
  return { fetch: spy, ...extras }
}

describe('registry/live — packument()', () => {
  it('returns a normalised Packument on 200', async () => {
    const spy = vi.fn(async () => mockResponse({ body: LODASH_BODY }))
    const reg = liveRegistry(buildOpts(spy as unknown as typeof fetch))

    const packument = await reg.packument('lodash')
    expect(packument).toBeDefined()
    expect(packument!.name).toBe('lodash')
    expect(packument!.distTags).toEqual({ latest: '4.17.21' })
    expect(Object.keys(packument!.versions).sort())
      .toEqual(['4.16.0', '4.17.20', '4.17.21'])
    // dist.tarball / dist.integrity lifted to flat PackumentVersion fields
    const v = packument!.versions['4.17.21']!
    expect(v.tarball).toBe('https://registry.npmjs.org/lodash/-/lodash-4.17.21.tgz')
    expect(canonicalDigest(v.integrity!)).toBe('sha512-6IMTriUmvsjHUjNtEDudZfuDQUoWXVxKHhlEGSk81n4YFS+r/Kl99wXiwlVXtPBtJenozv2P+hxDsw9eA7Xo6g==')
    expect(v.dependencies).toEqual({ 'pretend-dep': '^1.0.0' })
    expect(v.engines).toEqual({ node: '>=4' })
    expect(v.funding).toEqual({ url: 'https://example.test/fund' })
    expect(v.hasInstallScript).toBe(true)
    expect(v.workspaces).toEqual(['packages/b', 'packages/a'])
  })

  it('returns undefined on 404 (no throw)', async () => {
    const spy = vi.fn(async () => mockResponse({ status: 404 }))
    const reg = liveRegistry(buildOpts(spy as unknown as typeof fetch))

    const packument = await reg.packument('does-not-exist')
    expect(packument).toBeUndefined()
  })

  it('throws on 500 with status and URL in message', async () => {
    const spy = vi.fn(async () => mockResponse({ status: 500 }))
    const reg = liveRegistry(buildOpts(spy as unknown as typeof fetch))

    await expect(reg.packument('lodash')).rejects.toThrow(/500/)
    await expect(reg.packument('lodash')).rejects.toThrow(/lodash/)
  })

  it('refuses an error status as REGISTRY_UNAVAILABLE with the status, URL and package', async () => {
    const spy = vi.fn(async () => mockResponse({ status: 503 }))
    const reg = liveRegistry(buildOpts(spy as unknown as typeof fetch))

    const error = await reg.packument('lodash').catch((caught: unknown) => caught)
    expect(error).toBeInstanceOf(LockfileError)
    expect(error).toMatchObject({
      code: 'REGISTRY_UNAVAILABLE',
      diagnostics: [expect.objectContaining({
        code: 'REGISTRY_UNAVAILABLE',
        subject: 'lodash',
        data: expect.objectContaining({ operation: 'packument', status: 503 }),
      })],
    })
  })

  it('refuses an unreachable registry as REGISTRY_UNAVAILABLE and keeps the network error as cause', async () => {
    const network = new TypeError('fetch failed')
    const spy = vi.fn(async () => { throw network })
    const reg = liveRegistry(buildOpts(spy as unknown as typeof fetch))

    const error = await reg.packument('lodash').catch((caught: unknown) => caught)
    expect(error).toMatchObject({ code: 'REGISTRY_UNAVAILABLE', cause: network })
    expect((error as Error).message).toContain('could not be reached (fetch failed)')
  })

  it('masks userinfo in the registry URL it reports', async () => {
    const spy = vi.fn(async () => mockResponse({ status: 500 }))
    const reg = liveRegistry({ url: 'https://user:s3cret@reg.example.com', fetch: spy as unknown as typeof fetch })

    const error = await reg.packument('lodash').catch((caught: unknown) => caught) as LockfileError
    expect(error.message).not.toContain('s3cret')
    expect(JSON.stringify(error.diagnostics)).not.toContain('s3cret')
    expect(error.message).toContain('https://***@reg.example.com/lodash')
  })

  it('lets a rejection from the caller\'s scheduler through unchanged', async () => {
    const aborted = new Error('queue cleared')
    const spy = vi.fn(async () => mockResponse({ body: LODASH_BODY }))
    const reg = liveRegistry({ ...buildOpts(spy as unknown as typeof fetch), limit: async () => { throw aborted } })

    await expect(reg.packument('lodash')).rejects.toBe(aborted)
  })

  it('encodes scoped package names (@scope/pkg → @scope%2Fpkg)', async () => {
    const spy = vi.fn(async () => mockResponse({ body: { name: '@scope/pkg', 'dist-tags': {}, versions: {} } }))
    const reg = liveRegistry(buildOpts(spy as unknown as typeof fetch))

    await reg.packument('@scope/pkg')
    expect(spy).toHaveBeenCalledOnce()
    const [url] = (spy as any).mock.calls[0]
    expect(url).toContain('@scope%2Fpkg')
    expect(url).not.toContain('@scope/pkg')
  })

  it('sends the configured Authorization header', async () => {
    const spy = vi.fn(async () => mockResponse({ body: { name: 'private-pkg', 'dist-tags': {}, versions: {} } }))
    const reg = liveRegistry(buildOpts(spy as unknown as typeof fetch, {
      authHeader: 'Bearer secret-token',
    }))

    await reg.packument('private-pkg')
    const [, init] = (spy as any).mock.calls[0]
    const headers = init.headers as Record<string, string>
    expect(headers.authorization).toBe('Bearer secret-token')
  })

  it('omits Authorization header when opts.auth is absent', async () => {
    const spy = vi.fn(async () => mockResponse({ body: { name: 'lodash', 'dist-tags': {}, versions: {} } }))
    const reg = liveRegistry(buildOpts(spy as unknown as typeof fetch))

    await reg.packument('lodash')
    const [, init] = (spy as any).mock.calls[0]
    const headers = init.headers as Record<string, string>
    expect(headers.authorization).toBeUndefined()
  })

  it('sends compact-form Accept header', async () => {
    const spy = vi.fn(async () => mockResponse({ body: { name: 'lodash', 'dist-tags': {}, versions: {} } }))
    const reg = liveRegistry(buildOpts(spy as unknown as typeof fetch))

    await reg.packument('lodash')
    const [, init] = (spy as any).mock.calls[0]
    const headers = init.headers as Record<string, string>
    expect(headers.accept).toContain('application/vnd.npm.install-v1+json')
  })

  it('respects a custom registry URL', async () => {
    const spy = vi.fn(async () => mockResponse({ body: { name: 'lodash', 'dist-tags': {}, versions: {} } }))
    const reg = liveRegistry(buildOpts(spy as unknown as typeof fetch, { url: 'https://npm.example.com' }))

    await reg.packument('lodash')
    const [url] = (spy as any).mock.calls[0]
    expect(url).toBe('https://npm.example.com/lodash')
  })

  it('strips a trailing slash on the registry URL', async () => {
    const spy = vi.fn(async () => mockResponse({ body: { name: 'lodash', 'dist-tags': {}, versions: {} } }))
    const reg = liveRegistry(buildOpts(spy as unknown as typeof fetch, { url: 'https://npm.example.com/' }))

    await reg.packument('lodash')
    const [url] = (spy as any).mock.calls[0]
    expect(url).toBe('https://npm.example.com/lodash')
  })
})

describe('registry/live — resolve()', () => {
  it('resolves an exact version', async () => {
    const spy = vi.fn(async () => mockResponse({ body: LODASH_BODY }))
    const reg = liveRegistry(buildOpts(spy as unknown as typeof fetch))

    const v = await reg.resolve('lodash', '4.17.21')
    expect(v?.version).toBe('4.17.21')
    expect(v?.tarball).toBe('https://registry.npmjs.org/lodash/-/lodash-4.17.21.tgz')
  })

  it('resolves a dist-tag (latest)', async () => {
    const spy = vi.fn(async () => mockResponse({ body: LODASH_BODY }))
    const reg = liveRegistry(buildOpts(spy as unknown as typeof fetch))

    const v = await reg.resolve('lodash', 'latest')
    expect(v?.version).toBe('4.17.21')
  })

  it('resolves a semver range via maxSatisfying', async () => {
    const spy = vi.fn(async () => mockResponse({ body: LODASH_BODY }))
    const reg = liveRegistry(buildOpts(spy as unknown as typeof fetch))

    const v = await reg.resolve('lodash', '^4.17.0')
    expect(v?.version).toBe('4.17.21')
  })

  it('resolves a semver range when only an older satisfier exists', async () => {
    const spy = vi.fn(async () => mockResponse({ body: LODASH_BODY }))
    const reg = liveRegistry(buildOpts(spy as unknown as typeof fetch))

    const v = await reg.resolve('lodash', '4.16.x')
    expect(v?.version).toBe('4.16.0')
  })

  it('returns undefined when the package is unknown (404 packument)', async () => {
    const spy = vi.fn(async () => mockResponse({ status: 404 }))
    const reg = liveRegistry(buildOpts(spy as unknown as typeof fetch))

    const v = await reg.resolve('does-not-exist', '^1.0.0')
    expect(v).toBeUndefined()
  })

  it('returns undefined for an unsatisfiable range', async () => {
    const spy = vi.fn(async () => mockResponse({ body: LODASH_BODY }))
    const reg = liveRegistry(buildOpts(spy as unknown as typeof fetch))

    const v = await reg.resolve('lodash', '^9999.0.0')
    expect(v).toBeUndefined()
  })

  it('returns undefined for a malformed range without throwing', async () => {
    const spy = vi.fn(async () => mockResponse({ body: LODASH_BODY }))
    const reg = liveRegistry(buildOpts(spy as unknown as typeof fetch))

    const v = await reg.resolve('lodash', 'not-a-valid-range >>>')
    expect(v).toBeUndefined()
  })
})

describe('registry/live — option handling', () => {
  it('constructs without a global fetch — node-fetch-native is the default impl', () => {
    // The default fetch is node-fetch-native (native `fetch` on Node 18+, a
    // polyfill on 14–17), so construction never depends on `globalThis.fetch`.
    const originalFetch = (globalThis as any).fetch
    try {
      delete (globalThis as any).fetch
      const reg = liveRegistry()
      expect(typeof reg.packument).toBe('function')
      expect(typeof reg.resolve).toBe('function')
    } finally {
      ;(globalThis as any).fetch = originalFetch
    }
  })

  it('throws at construction when opts.fetch is supplied but not a function', () => {
    expect(() => liveRegistry({ fetch: 123 as unknown as typeof fetch })).toThrow(TypeError)
    expect(() => liveRegistry({ fetch: 123 as unknown as typeof fetch })).toThrow(/fetch/)
  })

  it('checks fetch and limit in every option shape', () => {
    const notAFunction = 123 as unknown as typeof fetch
    const config = { registryFor: () => 'https://registry.example', authHeaderFor: () => undefined }
    expect(() => liveRegistry({ cwd: '.', config: 'npm', fetch: notAFunction })).toThrow(/opts\.fetch is not a function/)
    expect(() => liveRegistry({ config, fetch: notAFunction })).toThrow(/opts\.fetch is not a function/)
    expect(() => liveRegistry({ url: 'https://registry.example', limit: 1 as never })).toThrow(/opts\.limit is not a function/)
  })

  it('refuses options that mix fields of different shapes', () => {
    const config = { registryFor: () => 'https://registry.example', authHeaderFor: () => undefined }
    const cases: Array<[unknown, RegExp]> = [
      [{ cwd: '.', config: 'npm', url: 'https://other.example' }, /url cannot be combined with cwd/],
      [{ cwd: '.', config: 'npm', authHeader: 'Bearer x' }, /authHeader cannot be combined with cwd/],
      [{ config, url: 'https://other.example' }, /url cannot be combined with a config object/],
      [{ config, registry: 'https://other.example' }, /registry cannot be combined with a config object/],
      [{ config: 'npm' }, /need cwd/],
      [{ url: 'https://registry.example', registry: 'https://other.example' }, /need cwd/],
      [{ cwd: 1, config: 'npm' }, /cwd must be a string/],
    ]
    for (const [options, message] of cases) {
      expect(() => liveRegistry(options as never)).toThrow(TypeError)
      expect(() => liveRegistry(options as never)).toThrow(message)
    }
  })

  it('treats a field set to null as absent', () => {
    const reg = liveRegistry({ url: 'https://registry.example', fetch: null, limit: null, cwd: null, config: null } as never)
    expect(typeof reg.packument).toBe('function')
  })

  it('treats a field set to undefined as absent', () => {
    const reg = liveRegistry({
      url: 'https://registry.example',
      authHeader: undefined,
      fetch: undefined,
      limit: undefined,
      ...{ cwd: undefined, registry: undefined },
    } as never)
    expect(typeof reg.packument).toBe('function')
  })
})

describe('registry/live — resolve() libc enrichment (corgi drops libc → YN0028 without this)', () => {
  const corgiOf = (name: string, extra: Record<string, unknown>) => ({
    name, 'dist-tags': { latest: '1.0.1' },
    versions: { '1.0.1': { name, version: '1.0.1', dist: { tarball: 't', integrity: 'sha512-x==' }, ...extra } },
  })

  it('enriches a LINUX platform version with libc from the single-version manifest', async () => {
    const corgi = corgiOf('native-linux', { os: ['linux'], cpu: ['x64'] })          // corgi: NO libc
    const full  = { name: 'native-linux', version: '1.0.1', os: ['linux'], cpu: ['x64'], libc: ['glibc'], dist: { tarball: 't', integrity: 'sha512-x==' } }
    const spy = vi.fn(async (url: string) => mockResponse({ body: String(url).endsWith('/1.0.1') ? full : corgi }))
    const reg = liveRegistry(buildOpts(spy as unknown as typeof fetch))
    const pv = await reg.resolve('native-linux', '^1.0.0')
    expect(pv?.libc).toEqual(['glibc'])
    expect(spy.mock.calls.some(c => String(c[0]).endsWith('/1.0.1'))).toBe(true)     // single-version doc consulted
  })

  it('does NOT extra-fetch for a NON-linux platform version (corgi already complete)', async () => {
    const corgi = corgiOf('native-darwin', { os: ['darwin'], cpu: ['arm64'] })
    const spy = vi.fn(async (_url: string) => mockResponse({ body: corgi }))
    const reg = liveRegistry(buildOpts(spy as unknown as typeof fetch))
    const pv = await reg.resolve('native-darwin', '^1.0.0')
    expect(pv?.os).toEqual(['darwin'])
    expect(pv?.libc).toBeUndefined()
    expect(spy.mock.calls.every(c => !String(c[0]).endsWith('/1.0.1'))).toBe(true)   // no enrichment fetch
  })

  it('falls back to the corgi version when the single-version manifest fetch fails', async () => {
    const corgi = corgiOf('native-linux', { os: ['linux'], cpu: ['x64'] })
    const spy = vi.fn(async (url: string) => String(url).endsWith('/1.0.1') ? mockResponse({ status: 500 }) : mockResponse({ body: corgi }))
    const reg = liveRegistry(buildOpts(spy as unknown as typeof fetch))
    const pv = await reg.resolve('native-linux', '^1.0.0')
    expect(pv?.os).toEqual(['linux'])                                               // still resolves, degraded (no libc, no throw)
    expect(pv?.libc).toBeUndefined()
  })
})

describe('registry/live — limit (scheduling seam)', () => {
  it('routes every registry call through the injected limiter', async () => {
    let scheduled = 0
    const limit = <T,>(task: () => Promise<T>): Promise<T> => { scheduled++; return task() }
    const spy = vi.fn(async () => mockResponse({ body: LODASH_BODY }))
    const reg = liveRegistry(buildOpts(spy as unknown as typeof fetch, { limit }))
    await reg.packument('lodash')
    expect(scheduled).toBe(1)             // the fetch was scheduled through the limiter
    expect(spy).toHaveBeenCalledTimes(1)  // and actually ran
  })

  it('surfaces the injected limiter on the adapter (.limit); a callable identity when unset', async () => {
    const limit = <T,>(task: () => Promise<T>): Promise<T> => task()
    expect(liveRegistry(buildOpts(vi.fn() as unknown as typeof fetch, { limit })).limit).toBe(limit)
    // unset ⇒ a bound identity limiter, always callable (no NPE for a direct registry.limit(task))
    const unset = liveRegistry(buildOpts(vi.fn() as unknown as typeof fetch)).limit
    expect(unset).toBeTypeOf('function')
    expect(await unset!(async () => 42)).toBe(42)
  })

  it('bounds concurrency — a pool of 1 serialises overlapping calls (peak = 1)', async () => {
    let active = 0, peak = 0, chain: Promise<unknown> = Promise.resolve()
    const limit = <T,>(task: () => Promise<T>): Promise<T> => {
      const run = chain.then(async () => {
        active++; peak = Math.max(peak, active)
        try { return await task() } finally { active-- }
      })
      chain = run.catch(() => undefined)
      return run
    }
    const spy = vi.fn(async () => mockResponse({ body: LODASH_BODY }))
    const reg = liveRegistry(buildOpts(spy as unknown as typeof fetch, { limit }))
    await Promise.all([reg.packument('a'), reg.packument('b'), reg.packument('c')])
    expect(peak).toBe(1)
    expect(spy).toHaveBeenCalledTimes(3)
  })
})

// `dist.shasum` is the registry's legacy sha1 of the published tarball. It is registry
// metadata, exactly like `dist.integrity`, so it carries `origin: 'registry'` — the origin
// whose own definition names it. It is NOT `url-fragment`: that origin names a lockfile
// SLOT (the `#<sha1>` yarn 1.0–1.5 append to a `resolved` URL) and by _common.md §3.2 it
// must never enter the integrity multiset.
//
// Ingesting it as `url-fragment` made the digest non-tarball-origin, which silently
// DROPPED it from every SRI emit, threw INVARIANT_VIOLATION on a lockgraph encode, and
// made strict equivalence report a false difference against the byte-identical digest the
// deno adapter parses out of a shasum-only lock. Each is pinned below.
describe('registry/live — dist.shasum ingestion', () => {
  const SHASUM = '21413001973106cda1c3a9b91eedd4ccd5469d76'
  const TARBALL = 'http://mirror.invalid/mirrored/download/mirrored-1.0.0.tgz'

  // A cnpm-style mirror packument: `dist.shasum` and NO `dist.integrity`.
  const shasumOnlyBody = {
    name: 'mirrored',
    'dist-tags': { latest: '1.0.0' },
    versions: {
      '1.0.0': {
        name: 'mirrored', version: '1.0.0',
        dist: { tarball: TARBALL, shasum: SHASUM },
      },
    },
  }

  const ingest = async (body: unknown = shasumOnlyBody) => {
    const spy = vi.fn(async () => mockResponse({ body }))
    const reg = liveRegistry(buildOpts(spy as unknown as typeof fetch))
    return (await reg.packument('mirrored'))!.versions['1.0.0']!.integrity!
  }

  it('tags the shasum `registry` — what the value IS, not where a fragment rides', async () => {
    expect((await ingest()).hashes).toEqual([
      { algorithm: 'sha1', digest: SHASUM, origin: 'registry' },
    ])
  })

  it('keeps the shasum SRI-emittable, so a shasum-only registry never loses it', async () => {
    const integrity = await ingest()
    expect(tarballHashes(integrity)).toHaveLength(1)
    expect(emitSri(integrity)).toBe(`sha1-${Buffer.from(SHASUM, 'hex').toString('base64')}`)
  })

  it('encodes into a lockgraph integrity column instead of throwing INVARIANT_VIOLATION', async () => {
    const integrity = await ingest()
    expect(() => encodeIntegrityColumn(integrity, undefined, undefined)).not.toThrow()
  })

  it('is strictly equivalent to the same shasum parsed from a deno lock', async () => {
    // Same 40 hex characters, same tarball, same registry that served them — deno wrote
    // this lock by storing `dist.integrity() ?? dist.shasum` for a mirror that serves only
    // the shasum. Two carriers of one fact must not compare as different.
    const fromDenoLock = denoV5.parse(`{
  "version": "5",
  "npm": {
    "mirrored@1.0.0": {
      "integrity": "${SHASUM}",
      "tarball": "${TARBALL}"
    }
  }
}
`).tarballOf('mirrored@1.0.0')!.integrity!

    expect(integrityEquivalent(await ingest(), fromDenoLock)).toBe(true)
  })

  it('merges alongside a sha512 `dist.integrity` without displacing it', async () => {
    const sri = 'sha512-6IMTriUmvsjHUjNtEDudZfuDQUoWXVxKHhlEGSk81n4YFS+r/Kl99wXiwlVXtPBtJenozv2P+hxDsw9eA7Xo6g=='
    const integrity = await ingest({
      name: 'mirrored',
      'dist-tags': { latest: '1.0.0' },
      versions: {
        '1.0.0': {
          name: 'mirrored', version: '1.0.0',
          dist: { tarball: TARBALL, shasum: SHASUM, integrity: sri },
        },
      },
    })
    expect(integrity.hashes.map(h => `${h.algorithm}:${h.origin}`))
      .toEqual(['sha512:registry', 'sha1:registry'])
    expect(canonicalDigest(integrity)).toBe(sri)
  })

  // The other half of "never lose a checksum": correcting the origin must not cost
  // yarn-classic its `resolved#<sha1>`. This asserts the real producer feeds the real
  // consumer — the ingested carrier, not a hand-written fixture, still renders a fragment.
  it('still renders yarn-classic a `#<sha1>` fragment from the ingested carrier', async () => {
    const integrity = await ingest()
    expect(deriveResolvedFromCanonical(
      { type: 'tarball', url: 'https://registry.npmjs.org/mirrored/-/mirrored-1.0.0.tgz' },
      integrity,
      'https://registry.yarnpkg.com',
    )).toBe(`https://registry.yarnpkg.com/mirrored/-/mirrored-1.0.0.tgz#${SHASUM}`)
  })

  it('ignores a malformed shasum rather than carrying a bogus digest', async () => {
    const body = {
      name: 'mirrored',
      'dist-tags': { latest: '1.0.0' },
      versions: {
        '1.0.0': {
          name: 'mirrored', version: '1.0.0',
          dist: { tarball: TARBALL, shasum: 'not-a-sha1' },
        },
      },
    }
    const spy = vi.fn(async () => mockResponse({ body }))
    const reg = liveRegistry(buildOpts(spy as unknown as typeof fetch))
    expect((await reg.packument('mirrored'))!.versions['1.0.0']!.integrity).toBeUndefined()
  })
})
