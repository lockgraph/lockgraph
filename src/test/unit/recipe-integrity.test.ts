import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, resolve } from 'node:path'
import { createHash } from 'node:crypto'
import { canonicalDigest, parseSri, pickAlgorithm } from '../../main/ts/recipe/integrity.ts'
import { parse as parseNpm1, rebindAdapterState as rebindNpm1AdapterState, stringify as stringifyNpm1 } from '../../main/ts/formats/npm-1.ts'
import type { Diagnostic } from '../../main/ts/graph.ts'
import { convert, parse, stringify, type Diagnostic as PublicDiagnostic, type FormatId } from '../../main/ts/index.ts'

// Adapter-level integrity BEHAVIOUR under (the multi-hash carrier).
// Codec units (parseSri/emitSri/parseBerryChecksum/…) live in
// `recipe-integrity-multihash.test.ts`; this file pins how each adapter parses
// and emits integrity, and the cross-family origin-aware emit contract.

const here = dirname(fileURLToPath(import.meta.url))
const fixture = (rel: string): string =>
  readFileSync(resolve(here, '../resources/fixtures/lockfiles', rel), 'utf8')

// ms@2.1.3 real digests.
const MS_NPM_SRI  = 'sha512-6FlzubTLZG3J2a/NVCAleEhjzq5oxgHyaCU9yYXvcLsvoVaHJq/s5xXI6/XXP6tz7R9xAOtHnSO/tXtF3WRTlA=='
const MS_NPM_HEX  = 'e85973b9b4cb646dc9d9afcd542025784863ceae68c601f268253dc985ef70bb2fa1568726afece715c8ebf5d73fab73ed1f7100eb479d23bfb57b45dd645394'
const MS_YARN_HEX = 'd924b57e7312b3b63ad21fc5b3dc0af5e78d61a1fc7cfb5457edaf26326bf62be5307cc87ffb6862ef1c2b33b0233cdb5d4f01c4c958cc0d660948b65a287a48'
const MS_SHA1_SRI = 'sha1-VgiurfwAvmwpAd9fmGF4jeDVl8g='
// Real sha256/sha384 SRIs (preserved verbatim now that the sha512-only filter is gone).
const SHA256_SRI = `sha256-${createHash('sha256').update('lockfile').digest('base64')}`
const SHA384_SRI = `sha384-${createHash('sha384').update('lockfile').digest('base64')}`

const npm3With = (integrity: string): string => JSON.stringify({
  name: 'x', version: '0.0.0', lockfileVersion: 3, requires: true,
  packages: {
    '': { name: 'x', version: '0.0.0', dependencies: { ms: '2.1.3' } },
    'node_modules/ms': {
      version:   '2.1.3',
      resolved:  'https://registry.npmjs.org/ms/-/ms-2.1.3.tgz',
      integrity,
    },
  },
})

describe('integrity parse — preserves every algorithm ()', () => {
  it('npm-3: a sha1-only SRI is preserved, not dropped, no diagnostic', () => {
    const g = parse('npm-3', npm3With(MS_SHA1_SRI))
    const integ = g.tarballOf('ms@2.1.3')?.integrity
    expect(integ).toBeDefined()
    expect(pickAlgorithm(integ!, 'sha1')).toBeDefined()
    expect(g.diagnostics().some(d => d.code === 'NPM_INVALID_INTEGRITY')).toBe(false)
  })

  it('npm-3: a space-joined multi-hash SRI keeps every member in source order', () => {
    const g = parse('npm-3', npm3With(`${MS_SHA1_SRI} ${MS_NPM_SRI}`))
    const integ = g.tarballOf('ms@2.1.3')!.integrity!
    expect(integ.hashes.map(h => h.algorithm)).toEqual(['sha1', 'sha512'])
    expect(canonicalDigest(integ)).toBe(MS_NPM_SRI) // strongest tarball digest
  })

  it('npm-3: sha256 + sha384 are preserved verbatim (no longer dropped as non-sha512)', () => {
    const g = parse('npm-3', npm3With(`${SHA256_SRI} ${SHA384_SRI}`))
    const integ = g.tarballOf('ms@2.1.3')!.integrity!
    expect(integ.hashes.map(h => h.algorithm)).toEqual(['sha256', 'sha384'])
    expect(g.diagnostics().some(d => d.code === 'NPM_INVALID_INTEGRITY')).toBe(false)
  })

  it('npm-3: a canonical sha512 round-trips through canonicalDigest', () => {
    const g = parse('npm-3', npm3With(MS_NPM_SRI))
    expect(canonicalDigest(g.tarballOf('ms@2.1.3')!.integrity!)).toBe(MS_NPM_SRI)
    expect(pickAlgorithm(g.tarballOf('ms@2.1.3')!.integrity!, 'sha512')!.digest).toBe(MS_NPM_HEX)
  })
})

describe('integrity parse — still rejects GENUINELY malformed input', () => {
  // Malformed now means "no parseable hash" — a wrong byte length for the
  // algorithm, or a non-SRI / non-berry-checksum shape — NOT merely non-sha512.

  it('npm-3: a sha512 of the wrong byte length → NPM_INVALID_INTEGRITY + dropped', () => {
    const g = parse('npm-3', npm3With('sha512-AAAA')) // 3 bytes, not 64
    expect(g.tarballOf('ms@2.1.3')?.integrity).toBeUndefined()
    expect(g.diagnostics().some(d => d.code === 'NPM_INVALID_INTEGRITY' && d.subject === 'ms@2.1.3')).toBe(true)
  })

  it('pnpm-v9: a wrong-length integrity → PNPM_V9_INVALID_INTEGRITY + dropped', () => {
    const lf =
      "lockfileVersion: '9.0'\n" +
      'settings:\n  autoInstallPeers: true\n  excludeLinksFromLockfile: false\n' +
      'importers:\n  .:\n    dependencies:\n      ms:\n        specifier: ^2.1.3\n        version: 2.1.3\n' +
      'packages:\n' +
      "  ms@2.1.3:\n    resolution: {integrity: sha512-AAAA, tarball: 'https://registry.npmjs.org/ms/-/ms-2.1.3.tgz'}\n" +
      'snapshots:\n  ms@2.1.3: {}\n'
    const g = parse('pnpm-v9', lf)
    expect(g.tarballOf('ms@2.1.3')?.integrity).toBeUndefined()
    expect(g.diagnostics().some(d => d.code.startsWith('PNPM') && d.code.endsWith('_INVALID_INTEGRITY') && d.subject === 'ms@2.1.3')).toBe(true)
  })

  it('yarn-berry-v9: a non-128-hex checksum → YARN_BERRY_V9_INVALID_INTEGRITY + dropped', () => {
    const lf =
      '__metadata:\n  version: 9\n  cacheKey: 10c0\n\n' +
      '"ms@npm:2.1.3":\n  version: 2.1.3\n  resolution: "ms@npm:2.1.3"\n  checksum: sha1-deadbeef\n' +
      '  languageName: node\n  linkType: hard\n'
    const g = parse('yarn-berry-v9', lf)
    expect(g.tarballOf('ms@2.1.3')?.integrity).toBeUndefined()
    expect(g.diagnostics().some(d => d.code === 'YARN_BERRY_V9_INVALID_INTEGRITY' && d.subject === 'ms@2.1.3')).toBe(true)
  })
})

describe('integrity parse — yarn-berry checksum is a berry-zip digest, not a tarball SRI', () => {
  it('yarn-berry-v9 fixture: integrity is a berry-zip sha512; canonicalDigest is undefined (no tarball digest)', () => {
    const g = parse('yarn-berry-v9', fixture('simple/yarn-berry-v9.lock'))
    const integ = g.tarballOf('ms@2.1.3')!.integrity!
    const sha512 = pickAlgorithm(integ, 'sha512')!
    expect(sha512.origin).toBe('berry-zip')
    expect(sha512.digest).toBe(MS_YARN_HEX)
    expect(canonicalDigest(integ)).toBeUndefined()
  })
})

describe('integrity round-trip WITHIN a family preserves the digest', () => {
  it('npm-3 → npm-3 keeps the tarball sha512 byte-exact', async () => {
    const g = parse('npm-3', await convert(fixture('simple/npm-3.lock'), { from: 'npm-3', to: 'npm-3', strict: false }))
    expect(canonicalDigest(g.tarballOf('ms@2.1.3')!.integrity!)).toBe(MS_NPM_SRI)
  })

  it('yarn-berry-v4 → yarn-berry-v9 round-trips the berry-zip checksum (cacheKey re-applied)', async () => {
    const v4src = fixture('simple/yarn-berry-v4.lock')
    const v4hex = pickAlgorithm(parse('yarn-berry-v4', v4src).tarballOf('ms@2.1.3')!.integrity!, 'sha512')!.digest
    const v9 = await convert(v4src, { from: 'yarn-berry-v4', to: 'yarn-berry-v9', cacheKey: '10c0', strict: false })
    expect(v9).toMatch(new RegExp(`checksum: 10c0/${v4hex}`))
    const sha512 = pickAlgorithm(parse('yarn-berry-v9', v9).tarballOf('ms@2.1.3')!.integrity!, 'sha512')!
    expect(sha512.origin).toBe('berry-zip')
    expect(sha512.digest).toBe(v4hex)
  })
})

describe('integrity cross-family emit — OMITS, never fabricates (the headline fix)', () => {
  it('yarn-berry-v9 → npm-3: the berry-zip digest is NOT re-encoded as an npm SRI (integrity omitted)', async () => {
    const npm3 = await convert(fixture('simple/yarn-berry-v9.lock'), { from: 'yarn-berry-v9', to: 'npm-3', strict: false })
    expect(parse('npm-3', npm3).tarballOf('ms@2.1.3')?.integrity).toBeUndefined()
  })

  it('npm-3 → yarn-berry-v9: the tarball sha512 is NOT re-encoded as a berry checksum (line omitted) + RECIPE_INTEGRITY_INCOMPLETE', async () => {
    const captured: Diagnostic[] = []
    const v9 = await convert(fixture('simple/npm-3.lock'), {
      from: 'npm-3', to: 'yarn-berry-v9', cacheKey: '10c0', strict: false, onDiagnostic: d => captured.push(d),
    })
    expect(v9).not.toMatch(/checksum:/)
    expect(captured.some(d => d.code === 'RECIPE_INTEGRITY_INCOMPLETE' && d.subject === 'ms@2.1.3')).toBe(true)
  })

  // Every SRI-family source must omit-not-fabricate on →berry (same codec, but a
  // regression in one adapter's emit would otherwise slip through silently).
  it('yarn-classic → yarn-berry-v9: tarball SRI not re-encoded as a checksum (omitted) + RECIPE_INTEGRITY_INCOMPLETE', async () => {
    const classic = await convert(fixture('simple/npm-3.lock'), { from: 'npm-3', to: 'yarn-classic', strict: false })
    const captured: Diagnostic[] = []
    const v9 = await convert(classic, { from: 'yarn-classic', to: 'yarn-berry-v9', cacheKey: '10c0', strict: false, onDiagnostic: d => captured.push(d) })
    expect(v9).not.toMatch(/checksum:/)
    expect(captured.some(d => d.code === 'RECIPE_INTEGRITY_INCOMPLETE' && d.subject === 'ms@2.1.3')).toBe(true)
  })

  it('bun-text → yarn-berry-v9: tarball SRI not re-encoded as a checksum (omitted) + RECIPE_INTEGRITY_INCOMPLETE', async () => {
    const bun = await convert(fixture('simple/npm-3.lock'), { from: 'npm-3', to: 'bun-text', strict: false })
    const captured: Diagnostic[] = []
    const v9 = await convert(bun, { from: 'bun-text', to: 'yarn-berry-v9', cacheKey: '10c0', strict: false, onDiagnostic: d => captured.push(d) })
    expect(v9).not.toMatch(/checksum:/)
    expect(captured.some(d => d.code === 'RECIPE_INTEGRITY_INCOMPLETE' && d.subject === 'ms@2.1.3')).toBe(true)
  })
})

describe('integrity cross-family emit WITHIN the SRI family preserves the tarball digest', () => {
  it('npm-3 → pnpm-v9 keeps the tarball sha512 (both carry tarball SRIs)', async () => {
    const pnpm = await convert(fixture('simple/npm-3.lock'), { from: 'npm-3', to: 'pnpm-v9', strict: false })
    expect(canonicalDigest(parse('pnpm-v9', pnpm).tarballOf('ms@2.1.3')!.integrity!)).toBe(MS_NPM_SRI)
  })
})

// An integrity value the model cannot reproduce is still the lock's checksum. A
// package manager refuses an entry whose value it cannot verify, and installs an
// entry with NO integrity unchecked, so a writer that drops the value turns a
// refused install into an unverified one. Each same-format writer keeps it.
const UNPARSEABLE_CASES: ReadonlyArray<Readonly<{ label: string; value: (valid: string) => string; unparseable: (valid: string) => string[] }>> = [
  { label: 'a truncated sha512', value: valid => valid.slice(0, -8), unparseable: valid => [valid.slice(0, -8)] },
  { label: 'invalid base64', value: () => `sha512-${'!'.repeat(86)}==`, unparseable: () => [`sha512-${'!'.repeat(86)}==`] },
  { label: 'an unknown algorithm too short to be a digest', value: () => 'sha999-abcd', unparseable: () => ['sha999-abcd'] },
  { label: 'a bad member beside a valid one', value: valid => `${valid} sha1-AAAA`, unparseable: () => ['sha1-AAAA'] },
]

// The first package integrity: the value after an `integrity` key, or for bun the
// hash that closes a package tuple. A lock-level hash (npm-4's root
// `packageExtensionsHash`) is not one.
function firstPackageIntegrity(lock: string): string {
  return (/integrity["']?:?\s*"?(sha512-[A-Za-z0-9+/]+={0,2})/.exec(lock) ?? /"(sha512-[A-Za-z0-9+/]+={0,2})"\]/.exec(lock))![1]!
}

function expectUnparseableIntegrityKept(format: FormatId, code: string): void {
  const lock = fixture(`simple/${format}.lock`)
  const valid = firstPackageIntegrity(lock)
  for (const { label, value, unparseable } of UNPARSEABLE_CASES) {
    const bad = value(valid)
    // yarn 1 quotes a value that holds a space; a test lock must be spelled as yarn writes it.
    const input = lock.split(valid).join(format === 'yarn-classic' && bad.includes(' ') ? `"${bad}"` : bad)
    const diagnostics: PublicDiagnostic[] = []
    const graph = parse(input, format, { onDiagnostic: diagnostic => diagnostics.push(diagnostic) })
    expect(stringify(graph, format, { strict: false }), `${format}: ${label}`).toBe(input)
    expect(diagnostics, `${format}: ${label}`).toContainEqual(expect.objectContaining({
      code,
      message: expect.stringContaining('carried verbatim'),
      data: { integrity: bad, unparseable: unparseable(valid) },
    }))
  }
}

describe('unparseable integrity — npm keeps it verbatim', () => {
  it.each(['npm-1', 'npm-2', 'npm-3', 'npm-4'] as const)('%s writes the value back byte for byte and names what has no hash', format => {
    expectUnparseableIntegrityKept(format, 'NPM_INVALID_INTEGRITY')
  })

  it('drops the value in another format, after naming it', async () => {
    const lock = fixture('simple/npm-3.lock')
    const valid = firstPackageIntegrity(lock)
    const diagnostics: PublicDiagnostic[] = []
    const output = await convert(lock.split(valid).join(valid.slice(0, -8)), {
      target: 'pnpm-v9', strict: false, onDiagnostic: diagnostic => diagnostics.push(diagnostic),
    })
    expect(output).not.toContain(valid.slice(0, -8))
    expect(diagnostics).toContainEqual(expect.objectContaining({
      code: 'NPM_INVALID_INTEGRITY',
      message: expect.stringContaining('dropped elsewhere'),
    }))
  })
})

describe('unparseable integrity — pnpm keeps it verbatim', () => {
  it.each(['pnpm-v5', 'pnpm-v6', 'pnpm-v9'] as const)('%s writes the resolution back byte for byte and names what has no hash', format => {
    expectUnparseableIntegrityKept(format, 'PNPM_INVALID_INTEGRITY')
  })
})

describe('unparseable integrity — bun keeps it verbatim', () => {
  it.each(['bun-text', 'bun-text-v2'] as const)('%s writes the value back byte for byte and names what has no hash', format => {
    expectUnparseableIntegrityKept(format, 'BUN_TEXT_INVALID_INTEGRITY')
  })
})

describe('unparseable integrity — yarn-classic keeps it verbatim', () => {
  it('writes the value back byte for byte and names what has no hash', () => {
    expectUnparseableIntegrityKept('yarn-classic', 'YARN_CLASSIC_INVALID_INTEGRITY')
  })
})

describe('unparseable integrity — npm-1 keeps each install path its own value', () => {
  const tgz = (name: string, version: string): string => `https://registry.npmjs.org/${name}/-/${name}-${version}.tgz`
  const A_SRI = `sha512-${createHash('sha512').update('a').digest('base64')}`
  const npm1With = (top: string | undefined, nested: string | undefined): string => JSON.stringify({
    name: 'x', version: '0.0.0', lockfileVersion: 1, requires: true,
    dependencies: {
      a: {
        version: '1.0.0', resolved: tgz('a', '1.0.0'), integrity: A_SRI,
        requires: { ms: '2.1.3' },
        dependencies: { ms: { version: '2.1.3', resolved: tgz('ms', '2.1.3'), ...(nested === undefined ? {} : { integrity: nested }) } },
      },
      ms: { version: '2.1.3', resolved: tgz('ms', '2.1.3'), ...(top === undefined ? {} : { integrity: top }) },
    },
  }, null, 2) + '\n'
  const truncated = MS_NPM_SRI.slice(0, -8)

  it.each([
    ['a valid top copy and a truncated nested one', MS_NPM_SRI, truncated],
    ['a truncated top copy and a valid nested one', truncated, MS_NPM_SRI],
    ['two different unparseable copies', truncated, 'sha999-abcd'],
    ['no top value and a truncated nested one', undefined, truncated],
  ] as const)('writes back %s byte for byte', (_label, top, nested) => {
    const input = npm1With(top, nested)
    const diagnostics: PublicDiagnostic[] = []
    const graph = parse(input, 'npm-1', { onDiagnostic: diagnostic => diagnostics.push(diagnostic) })
    expect(stringify(graph, 'npm-1', { strict: false })).toBe(input)
    const named = [top, nested].filter(value => value !== undefined && value !== MS_NPM_SRI)
    expect(diagnostics.filter(diagnostic => diagnostic.code === 'NPM_INVALID_INTEGRITY').map(diagnostic => diagnostic.data?.integrity))
      .toEqual(expect.arrayContaining(named))
  })
})

describe('unparseable integrity — where it is carried', () => {
  // Each diagnostic names the formats that write the value back. A conversion
  // among them keeps it; any other target drops it.
  const withBad = (format: FormatId): Readonly<{ input: string; bad: string }> => {
    const lock = fixture(`simple/${format}.lock`)
    const valid = firstPackageIntegrity(lock)
    const bad = valid.slice(0, -8)
    return { input: lock.split(valid).join(bad), bad }
  }

  it.each([
    ['npm-3', 'npm-2, npm-3 and npm-4', ['npm-2', 'npm-4'], ['npm-1', 'pnpm-v9']],
    ['npm-2', 'npm-2, npm-3 and npm-4', ['npm-3'], ['npm-1']],
    ['npm-1', 'npm-1', [], ['npm-2', 'npm-3']],
    ['pnpm-v9', 'pnpm-v6 and pnpm-v9', ['pnpm-v6'], ['pnpm-v5', 'npm-3']],
    ['pnpm-v5', 'pnpm-v5', [], ['pnpm-v6', 'pnpm-v9']],
    ['bun-text', 'bun-text and bun-text-v2', ['bun-text-v2'], ['npm-3']],
  ] as const)('%s names %s, and conversions agree', (source, carriers, keeps, drops) => {
    const { input, bad } = withBad(source)
    const diagnostics: PublicDiagnostic[] = []
    const graph = parse(input, source, { onDiagnostic: diagnostic => diagnostics.push(diagnostic) })
    expect(diagnostics).toContainEqual(expect.objectContaining({
      message: expect.stringContaining(`carried verbatim in ${carriers} output, dropped elsewhere`),
    }))
    for (const target of keeps) expect(stringify(graph, target, { strict: false }), target).toContain(bad)
    for (const target of drops) expect(stringify(graph, target, { strict: false }), target).not.toContain(bad)
  })

  it('converts npm-3 to npm-4 under strict, keeping the value', () => {
    const { input, bad } = withBad('npm-3')
    expect(stringify(parse(input, 'npm-3'), 'npm-4')).toContain(bad)
  })
})

describe('npm-1 bundled copies — no integrity is invented', () => {
  // npm 6 writes a bundled copy with no integrity: its bytes come inside the
  // parent's tarball. Fixture: one package with a bundled copy and a regular one.
  const bundled = (name: string): string => readFileSync(resolve(here, '../resources/fixtures/integrity/npm-bundled', name), 'utf8')
  const integrityByPath = (lock: string): Map<string, string | undefined> => {
    const out = new Map<string, string | undefined>()
    const walk = (deps: Record<string, { integrity?: string, dependencies?: unknown }> | undefined, prefix: string): void => {
      for (const [name, entry] of Object.entries(deps ?? {})) {
        out.set(`${prefix}/${name}`, entry.integrity)
        walk(entry.dependencies as typeof deps, `${prefix}/${name}`)
      }
    }
    walk(JSON.parse(lock).dependencies, '')
    return out
  }

  it('keeps every copy\'s integrity, or its absence, on a same-format round trip', () => {
    const input = bundled('npm-1.lock')
    const output = stringify(parse(input, 'npm-1'), 'npm-1', { strict: false })
    expect(integrityByPath(output)).toEqual(integrityByPath(input))
  })

  it('writes no integrity on a bundled copy when a regular copy is read first', () => {
    // The corpus shape (336 locks): the regular copy sorts before the parent that
    // bundles another copy, so the package's integrity is known when the bundled
    // copy is read, and must not be written onto it.
    const input = JSON.stringify({
      name: 'x', version: '0.0.0', lockfileVersion: 1, requires: true,
      dependencies: {
        ms: { version: '2.1.3', resolved: 'https://registry.npmjs.org/ms/-/ms-2.1.3.tgz', integrity: MS_NPM_SRI },
        'z-parent': {
          version: '1.0.0',
          resolved: 'https://registry.npmjs.org/z-parent/-/z-parent-1.0.0.tgz',
          integrity: SHA256_SRI,
          requires: { ms: '2.1.3' },
          dependencies: { ms: { version: '2.1.3', bundled: true } },
        },
      },
    }, null, 2) + '\n'
    const output = stringify(parse(input, 'npm-1'), 'npm-1', { strict: false })
    expect(integrityByPath(output)).toEqual(integrityByPath(input))
  })

  it('takes the package integrity from a regular copy read after a bundled one', () => {
    // In the fixture the bundled copy of `-b` sorts first. Its regular copy's
    // integrity and `resolved` still reach a target that writes one entry per package.
    const npm1 = bundled('npm-1.lock')
    const regular = JSON.parse(npm1).dependencies['@isaacs/testing-bundledeps-b']
    const npm3 = JSON.parse(stringify(parse(npm1, 'npm-1'), 'npm-3', { strict: false }))
    expect(npm3.packages['node_modules/@isaacs/testing-bundledeps-b']).toMatchObject({
      integrity: regular.integrity,
      resolved: regular.resolved,
    })
  })

  it('keeps a strict same-format emit when a bundled copy is read before the regular one', () => {
    // The corpus shape (178 locks): the parent that bundles a copy sorts before the
    // regular copy. The written regular copy also reads back as bundled, so the
    // package integrity must come from the copy that carries one, not from the flag.
    const input = JSON.stringify({
      name: 'x', version: '0.0.0', lockfileVersion: 1, requires: true,
      dependencies: {
        'a-parent': {
          version: '1.0.0',
          resolved: 'https://registry.npmjs.org/a-parent/-/a-parent-1.0.0.tgz',
          integrity: SHA256_SRI,
          requires: { ms: '2.1.3' },
          dependencies: { ms: { version: '2.1.3', bundled: true } },
        },
        ms: { version: '2.1.3', resolved: 'https://registry.npmjs.org/ms/-/ms-2.1.3.tgz', integrity: MS_NPM_SRI },
      },
    }, null, 2) + '\n'
    const output = stringify(parse(input, 'npm-1'), 'npm-1')
    expect(integrityByPath(output)).toEqual(integrityByPath(input))
    expect(parse(output, 'npm-1').tarballOf('ms@2.1.3')?.integrity).toEqual(parseSri(MS_NPM_SRI, 'sri'))
  })

  it('writes `resolved` on a bundled copy only when the input copy had one', () => {
    // npm 6 writes a bundled copy with no `resolved` (45,422 of 45,424 corpus copies);
    // the package's `resolved`, taken from its regular copy, must not reach it.
    const copy = (resolved: boolean) => ({
      version: '2.1.3',
      bundled: true,
      ...resolved ? { resolved: 'https://registry.npmjs.org/ms/-/ms-2.1.3.tgz', integrity: MS_NPM_SRI } : {},
    })
    const parent = (name: string, resolved: boolean) => ({
      version: '1.0.0',
      resolved: `https://registry.npmjs.org/${name}/-/${name}-1.0.0.tgz`,
      integrity: SHA256_SRI,
      requires: { ms: '2.1.3' },
      dependencies: { ms: copy(resolved) },
    })
    const input = JSON.stringify({
      name: 'x', version: '0.0.0', lockfileVersion: 1, requires: true,
      dependencies: {
        'a-parent': parent('a-parent', false),
        ms: { version: '2.1.3', resolved: 'https://registry.npmjs.org/ms/-/ms-2.1.3.tgz', integrity: MS_NPM_SRI },
        'z-parent': parent('z-parent', true),
      },
    }, null, 2) + '\n'
    const output = JSON.parse(stringify(parse(input, 'npm-1'), 'npm-1', { strict: false })).dependencies
    expect(output['a-parent'].dependencies.ms.resolved).toBeUndefined()
    expect(output.ms.resolved).toBe('https://registry.npmjs.org/ms/-/ms-2.1.3.tgz')
    expect(output['z-parent'].dependencies.ms.resolved).toBe('https://registry.npmjs.org/ms/-/ms-2.1.3.tgz')
  })

  it('keeps the regular copy on the package integrity after it changes, and the bundled copy without one', () => {
    const input = JSON.stringify({
      name: 'x', version: '0.0.0', lockfileVersion: 1, requires: true,
      dependencies: {
        ms: { version: '2.1.3', resolved: 'https://registry.npmjs.org/ms/-/ms-2.1.3.tgz', integrity: MS_NPM_SRI },
        'z-parent': {
          version: '1.0.0', resolved: 'https://registry.npmjs.org/z-parent/-/z-parent-1.0.0.tgz', integrity: SHA256_SRI,
          requires: { ms: '2.1.3' },
          dependencies: { ms: { version: '2.1.3', bundled: true } },
        },
      },
    }, null, 2) + '\n'
    const graph = parseNpm1(input)
    const { graph: refilled } = graph.mutate(m => {
      m.setTarball({ name: 'ms', version: '2.1.3' }, { ...graph.tarballOf('ms@2.1.3'), integrity: parseSri(MS_SHA1_SRI, 'sri') })
    })
    rebindNpm1AdapterState(graph, refilled)
    const byPath = integrityByPath(stringifyNpm1(refilled))
    expect(byPath.get('/ms')).toBe(MS_SHA1_SRI)
    expect(byPath.get('/z-parent/ms')).toBeUndefined()
  })
})

describe('npm-1 git dependencies — an omitted integrity is named', () => {
  it('drops the integrity of a git-pinned entry, as npm 6 does, with an info diagnostic', () => {
    const git = 'git://github.com/requirejs/text.git#d04de4ffd7bf5ba6cb80cdca2d40d4f6f52a1b1f'
    const input = JSON.stringify({
      name: 'x', version: '0.0.0', lockfileVersion: 1, requires: true,
      dependencies: { text: { version: git, integrity: 'sha1-zgXS3wz2/9APWpIHyRwwVGIzuKg=' } },
    }, null, 2) + '\n'
    const diagnostics: PublicDiagnostic[] = []
    const output = stringify(parse(input, 'npm-1'), 'npm-1', { strict: false, onDiagnostic: diagnostic => diagnostics.push(diagnostic) })
    expect(JSON.parse(output).dependencies.text).toEqual({ version: git })
    expect(diagnostics).toContainEqual(expect.objectContaining({
      code: 'NPM_GIT_INTEGRITY_OMITTED',
      severity: 'info',
      data: { integrity: 'sha1-zgXS3wz2/9APWpIHyRwwVGIzuKg=', installPath: 'node_modules/text' },
    }))
  })
})
