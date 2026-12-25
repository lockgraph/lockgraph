import { describe, expect, it } from 'vitest'
import {
  LockfileError,
  complete,
  enrich,
  modify,
  parse,
  stringify,
  type FormatId,
} from '../../main/ts/index.ts'
import type { RegistryAdapter } from '../../main/ts/registry/types.ts'
import { fixture } from '../helpers/lockfile-test-utils.ts'

function harmlessMutation(format: FormatId, input: string) {
  return parse(format, input).mutate(mutator => {
    mutator.diagnostic({
      code: 'TEST_MUTATION',
      severity: 'info',
      message: 'mutation with no canonical graph delta',
    })
  }).graph
}

function strictError(format: FormatId, input: string): LockfileError {
  try {
    stringify(format, harmlessMutation(format, input))
  } catch (error) {
    expect(error).toBeInstanceOf(LockfileError)
    return error as LockfileError
  }
  throw new Error(`expected ${format} mutation to fail closed`)
}

const PNPM_V9 =
  `lockfileVersion: '9.0'\n\n` +
  `settings:\n  autoInstallPeers: false\n  dedupePeers: true\n  excludeLinksFromLockfile: false\n\n` +
  `overrides:\n  left-pad: 1.3.0\n\n` +
  `packageExtensionsChecksum: sha256-a=\n\n` +
  `pnpmfileChecksum: sha256-b=\n\n` +
  `importers:\n\n  .: {}\n\npackages: {}\n\nsnapshots: {}\n`

const PNPM_V5 =
  `lockfileVersion: 5.4\n\n` +
  `overrides:\n  left-pad: 1.3.0\n\n` +
  `specifiers: {}\n\npackages: {}\n`

const BUN = JSON.stringify({
  lockfileVersion: 1,
  workspaces: { '': { name: 'root', dependencies: { lodash: '^4.17.20' } } },
  overrides: { lodash: '4.17.21' },
  trustedDependencies: ['esbuild'],
  patchedDependencies: { 'lodash@4.17.21': 'patches/lodash.patch' },
  packages: {
    lodash: ['lodash@4.17.21', '', {}, 'sha512-YQ=='],
  },
}, null, 2)

describe('strict mutation sidecar containment', () => {
  it.each([
    ['pnpm-v9', PNPM_V9],
    ['pnpm-v5', PNPM_V5],
  ] as const)('%s rejects a public mutation after native replay state is detached', (format, input) => {
    const error = strictError(format, input)
    expect(error.code).toBe('IRREDUCIBLE_LOSS')
    expect(error.losses?.some(loss => loss.feature === 'adapter-state')).toBe(true)
    expect(error.message).toContain('adapter state')
  })

  it('covers every non-propagating public adapter, not only the two carrier repros', () => {
    const fixtures: Array<[FormatId, string]> = [
      ['npm-1', fixture('simple/npm-1.lock')],
      ['npm-2', fixture('simple/npm-2.lock')],
      ['npm-3', fixture('simple/npm-3.lock')],
      ['pnpm-v5', fixture('simple/pnpm-v5.lock')],
      ['pnpm-v6', fixture('simple/pnpm-v6.lock')],
      ['pnpm-v9', fixture('simple/pnpm-v9.lock')],
    ]
    for (const [format, input] of fixtures) {
      const error = strictError(format, input)
      expect(error.losses?.some(loss => loss.feature === 'adapter-state')).toBe(true)
    }
  })

  it('leaves parse → stringify untouched and preserves all demonstrated carriers', () => {
    const pnpmV9 = stringify('pnpm-v9', parse('pnpm-v9', PNPM_V9))
    expect(pnpmV9).toContain('dedupePeers: true')
    expect(pnpmV9).toContain('packageExtensionsChecksum: sha256-a=')
    expect(pnpmV9).toContain('pnpmfileChecksum: sha256-b=')
    expect(pnpmV9).toContain('overrides:')

    expect(stringify('pnpm-v5', parse('pnpm-v5', PNPM_V5))).toContain('overrides:')
    const bun = stringify('bun-text', parse('bun-text', BUN))
    expect(bun).toContain('"overrides"')
    expect(bun).toContain('"trustedDependencies"')
    expect(bun).toContain('"patchedDependencies"')
  })

  it('keeps strict:false as an explicit, diagnosed loss escape hatch', () => {
    const diagnostics: string[] = []
    const output = stringify('pnpm-v9', harmlessMutation('pnpm-v9', PNPM_V9), {
      strict: false,
      onDiagnostic: diagnostic => diagnostics.push(diagnostic.code),
    })
    expect(output).not.toContain('dedupePeers: true')
    expect(output).not.toContain('packageExtensionsChecksum')
    expect(output).not.toContain('pnpmfileChecksum')
    expect(output).not.toContain('overrides:')
    expect(diagnostics).toContain('COMPLETENESS_ADAPTER_STATE_LOST')
    expect(diagnostics).toContain('PROJECTION_LOSS')
  })

  it('accepts the enrich facade after it explicitly rebinds adapter state', async () => {
    const graph = parse('pnpm-v9', PNPM_V9)
    const enriched = await enrich(graph, {
      config: {
        kind: 'pm-config',
        manager: 'pnpm',
        version: '10.0.0',
        source: 'pnpm-workspace.yaml',
        surface: 'overrides',
        coverage: 'complete',
        overrides: [],
      },
    }, {
      target: { format: 'pnpm-v9' },
      contract: 'snapshot',
    })
    expect(() => stringify('pnpm-v9', enriched.graph)).not.toThrow()
    expect(stringify('pnpm-v9', enriched.graph)).toContain('dedupePeers: true')
  })

  it('does not penalize Yarn adapters whose graph wrappers propagate sidecars', () => {
    for (const format of ['yarn-classic', 'yarn-berry-v9'] as const) {
      const input = fixture(`simple/${format}.lock`)
      const mutated = harmlessMutation(format, input)
      expect(() => stringify(format, mutated)).not.toThrow()
    }
  })

  it('carries every bun-text block across a mutation', () => {
    expect(stringify('bun-text', harmlessMutation('bun-text', BUN)))
      .toBe(stringify('bun-text', parse('bun-text', BUN)))
  })

  it('accepts a bun-text bump and a mutation after it', async () => {
    const lock = JSON.stringify({
      lockfileVersion: 1,
      workspaces: { '': { name: 'root', dependencies: { ms: '^2.1.0' } } },
      trustedDependencies: ['esbuild'],
      packages: { ms: ['ms@2.1.2', '', {}, `sha512-${'A'.repeat(86)}==`] },
    }, null, 2)
    const integrity = `sha512-${'B'.repeat(85)}A==`
    const next = {
      name: 'ms',
      version: '2.1.3',
      tarball: 'https://registry.npmjs.org/ms/-/ms-2.1.3.tgz',
      integrity: { hashes: [{ algorithm: 'sha512', digest: Buffer.from(integrity.slice(7), 'base64').toString('hex'), origin: 'sri' }] },
    } as const
    const registry = {
      async packument() { return { name: 'ms', distTags: { latest: '2.1.3' }, versions: { '2.1.3': next } } },
      async resolve() { return next },
    } as unknown as RegistryAdapter
    const options = { target: 'bun-text', sources: { packuments: [registry] }, store: false } as const
    const bumped = await modify(parse('bun-text', lock), {
      kind: 'replaceVersion',
      selector: { name: 'ms', fromRange: '2.1.2' },
      to: '2.1.3',
    }, options)

    const output = stringify('bun-text', bumped.graph)
    expect(output).toContain('"ms@2.1.3"')
    expect(output).toContain(integrity)
    expect(output).not.toContain('2.1.2')
    expect(output).toContain('"trustedDependencies"')
    const chained = bumped.graph.mutate(mutator => {
      mutator.diagnostic({ code: 'TEST_MUTATION', severity: 'info', message: 'second mutation' })
    }).graph
    expect(stringify('bun-text', chained)).toBe(output)
  })

  it.each([
    ['bun-text', {}],
    ['bun-text-v2', { libc: 'musl', hasInstallScript: true }],
  ] as const)('writes a bumped %s entry with the manifest fields bun keeps', async (format, onlyInV2) => {
    const lock = JSON.stringify({
      lockfileVersion: format === 'bun-text' ? 1 : 2,
      workspaces: { '': { name: 'root', dependencies: { tool: '^1.0.0' } } },
      packages: { tool: ['tool@1.0.0', '', {}, `sha512-${'A'.repeat(86)}==`] },
    }, null, 2)
    const hash = (algorithm: 'sha1' | 'sha512', length: number) =>
      ({ algorithm, digest: 'ab'.repeat(length), origin: 'sri' }) as const
    const next = {
      name: 'tool',
      version: '1.1.0',
      tarball: 'https://registry.npmjs.org/tool/-/tool-1.1.0.tgz',
      integrity: { hashes: [hash('sha1', 20), hash('sha512', 64)] },
      engines: { node: '>=18' },
      license: 'MIT',
      peerDependencies: { react: '^18.0.0' },
      peerDependenciesMeta: { react: { optional: true }, vue: { optional: true } },
      os: ['linux'],
      cpu: ['x64'],
      libc: ['musl'],
      hasInstallScript: true,
      bin: { tool: 'cli.js' },
    } as const
    const registry = {
      async packument() { return { name: 'tool', distTags: { latest: '1.1.0' }, versions: { '1.1.0': next } } },
      async resolve() { return next },
    } as unknown as RegistryAdapter
    const options = { target: format, sources: { packuments: [registry] }, store: false } as const
    const bumped = await modify(parse(format, lock), {
      kind: 'replaceVersion',
      selector: { name: 'tool', fromRange: '1.0.0' },
      to: '1.1.0',
    }, options)
    const completed = await complete(bumped.graph, { ...options, seed: bumped.frontier, pruneOrphans: true })

    const output = JSON.parse(stringify(format, completed.graph).replace(/,(\s*[}\]])/g, '$1'))
    const inner = {
      peerDependencies: { react: '^18.0.0', vue: '*' },
      optionalPeers: ['react', 'vue'],
      os: 'linux',
      cpu: 'x64',
      ...onlyInV2,
      bin: { tool: 'cli.js' },
    }
    expect(output.packages).toEqual({
      tool: ['tool@1.1.0', '', inner, `sha512-${Buffer.from('ab'.repeat(64), 'hex').toString('base64')}`],
    })
    expect(Object.keys(output.packages.tool[2])).toEqual(Object.keys(inner))
  })

  it('names the root peerDependencies a conversion from npm to bun-text drops', () => {
    const lock = JSON.stringify({
      name: 'root',
      version: '1.0.0',
      lockfileVersion: 3,
      requires: true,
      packages: {
        '': { name: 'root', version: '1.0.0', peerDependencies: { ms: '^2.0.0' } },
        'node_modules/ms': {
          version: '2.1.3',
          resolved: 'https://registry.npmjs.org/ms/-/ms-2.1.3.tgz',
          integrity: `sha512-${'A'.repeat(86)}==`,
          peer: true,
        },
      },
    }, null, 2)
    let error: unknown
    try { stringify('bun-text', parse('npm-3', lock)) } catch (caught) { error = caught }
    expect(error).toBeInstanceOf(LockfileError)
    expect((error as LockfileError).losses?.map(loss => loss.feature)).toContain('root-entry:peerDependencies')
  })

  describe('a bumped bun-text package', () => {
    const sri = (character: string): string => `sha512-${character.repeat(86)}==`
    const lock = JSON.stringify({
      lockfileVersion: 1,
      workspaces: { '': { name: 'root', dependencies: { tool: '^1.0.0', helper: '^1.0.0' } } },
      packages: {
        helper: ['helper@1.0.0', '', {}, sri('A')],
        tool: ['tool@1.0.0', '', {}, sri('A')],
      },
    }, null, 2)

    async function bumpTool(manifest: Record<string, unknown>) {
      const next = {
        name: 'tool',
        version: '1.1.0',
        tarball: 'https://registry.npmjs.org/tool/-/tool-1.1.0.tgz',
        integrity: { hashes: [{ algorithm: 'sha512', digest: 'ab'.repeat(64), origin: 'sri' }] },
        ...manifest,
      }
      const helper = { name: 'helper', version: '1.0.0', integrity: { hashes: [] } }
      const registry = {
        async packument(name: string) {
          return name === 'tool'
            ? { name, distTags: { latest: '1.1.0' }, versions: { '1.1.0': next } }
            : { name, distTags: { latest: '1.0.0' }, versions: { '1.0.0': helper } }
        },
        async resolve(name: string) { return name === 'tool' ? next : helper },
      } as unknown as RegistryAdapter
      const options = { target: 'bun-text', sources: { packuments: [registry] }, store: false } as const
      const bumped = await modify(parse('bun-text', lock), {
        kind: 'replaceVersion', selector: { name: 'tool', fromRange: '1.0.0' }, to: '1.1.0',
      }, options)
      return (await complete(bumped.graph, { ...options, seed: bumped.frontier, pruneOrphans: true })).graph
    }
    const packagesOf = (output: string) => JSON.parse(output.replace(/,(\s*[}\]])/g, '$1')).packages

    it('keeps what it bundles under its own key, marked bundled', async () => {
      const graph = await bumpTool({ dependencies: { helper: '^1.0.0' }, bundledDependencies: ['helper'] })
      const packages = packagesOf(stringify('bun-text', graph))
      expect(packages['tool/helper']).toEqual(['helper@1.0.0', '', { bundled: true }, sri('A')])
      expect(packages.helper).toEqual(['helper@1.0.0', '', {}, sri('A')])
    })

    it('refuses a required peer the lock does not install, since bun cannot read such a lock', async () => {
      const graph = await bumpTool({ peerDependencies: { absent: '^1.0.0', helper: '^1.0.0' } })
      expect(() => stringify('bun-text', graph)).toThrow(LockfileError)
      const diagnostics: { code: string; subject?: unknown }[] = []
      const output = stringify('bun-text', graph, { strict: false, onDiagnostic: item => diagnostics.push(item) })
      expect(packagesOf(output).tool[2]).toEqual({ peerDependencies: { helper: '^1.0.0' } })
      expect(diagnostics).toContainEqual(expect.objectContaining({ code: 'BUN_TEXT_PEER_DROPPED', subject: 'tool@1.1.0' }))
    })
  })

  it('accepts a yarn-classic bump that leaves no recorded descriptor to carry', async () => {
    const lock = [
      '# yarn lockfile v1', '', '',
      '"vuln@^1.0.0":',
      '  version "1.0.0"',
      `  resolved "https://registry.yarnpkg.com/vuln/-/vuln-1.0.0.tgz#${'a'.repeat(40)}"`,
      `  integrity sha512-${'A'.repeat(86)}==`,
      '',
    ].join('\n')
    const versions = {
      '1.0.0': { name: 'vuln', version: '1.0.0' },
      '2.0.0': { name: 'vuln', version: '2.0.0' },
    }
    const registry: RegistryAdapter = {
      async packument() { return { name: 'vuln', distTags: { latest: '2.0.0' }, versions } },
      async resolve(_name, range) { return versions[range as keyof typeof versions] ?? versions['2.0.0'] },
    }
    const bumped = await modify(parse('yarn-classic', lock), {
      kind: 'replaceVersion',
      selector: { name: 'vuln', fromRange: '1.0.0' },
      to: '2.0.0',
    }, { target: 'yarn-classic', sources: { packuments: [registry] } })

    expect(stringify('yarn-classic', bumped.graph)).toContain('vuln@2.0.0:')
    const chained = bumped.graph.mutate(mutator => {
      mutator.diagnostic({ code: 'TEST_MUTATION', severity: 'info', message: 'second mutation' })
    }).graph
    expect(() => stringify('yarn-classic', chained)).not.toThrow()
  })
})
