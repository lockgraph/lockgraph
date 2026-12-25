import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  LockfileError,
  complete,
  modify,
  parse,
  stringify,
  type FormatId,
} from '../../main/ts/index.ts'
import type { Graph } from '../../main/ts/graph.ts'
import type { PackumentVersion, RegistryAdapter } from '../../main/ts/registry/types.ts'

type Manifest = Omit<Partial<PackumentVersion>, 'name' | 'version'>

const sri = (character: string): string => `sha512-${character.repeat(85)}A==`

/** A registry whose packages each have the versions given, the last of which is the highest. */
function registryOf(packages: Record<string, Record<string, Manifest>>): RegistryAdapter {
  const versionsOf = (name: string): Record<string, PackumentVersion> =>
    Object.fromEntries(Object.entries(packages[name] ?? {}).map(([version, manifest]) => [version, {
      name,
      version,
      tarball: `https://registry.npmjs.org/${name}/-/${name.split('/').pop()}-${version}.tgz`,
      integrity: { hashes: [{ algorithm: 'sha512', digest: 'ab'.repeat(64), origin: 'sri' }] },
      ...manifest,
    }]))
  return {
    async packument(name) {
      const versions = versionsOf(name)
      const latest = Object.keys(versions).at(-1)
      return latest === undefined ? undefined : { name, distTags: { latest }, versions }
    },
    async resolve(name, range) {
      const versions = versionsOf(name)
      return versions[range] ?? Object.values(versions).at(-1)
    },
  }
}

async function bump(
  format: FormatId,
  lock: string,
  name: string,
  to: string,
  packages: Record<string, Record<string, Manifest>>,
): Promise<Graph> {
  const options = { target: format, sources: { packuments: [registryOf(packages)] }, store: false } as const
  const modified = await modify(parse(format, lock), { kind: 'replaceVersion', selector: { name }, to }, options)
  return (await complete(modified.graph, { ...options, seed: modified.frontier, pruneOrphans: true })).graph
}

const V9 = [
  "lockfileVersion: '9.0'", '',
  'settings:', '  autoInstallPeers: true', '  excludeLinksFromLockfile: false', '',
  'catalogs:', '  default:', '    tool:', '      specifier: ^1.0.0', '      version: 1.0.0', '',
  'pnpmfileChecksum: sha256-b=', '',
  'importers:', '',
  '  .:', '    dependencies:',
  '      helper:', '        specifier: ^1.0.0', '        version: 1.0.0',
  "      tool:", "        specifier: 'catalog:'", '        version: 1.0.0', '',
  'packages:', '',
  '  helper@1.0.0:', `    resolution: {integrity: ${sri('A')}}`, '    deprecated: old', '',
  '  tool@1.0.0:', `    resolution: {integrity: ${sri('B')}}`, "    engines: {node: '>=14'}", '',
  'snapshots:', '',
  '  helper@1.0.0: {}', '',
  '  tool@1.0.0: {}', '',
].join('\n')

describe('a bumped pnpm-v9 lock', () => {
  it('keeps the settings, checksums and entries, and moves the catalog', async () => {
    const graph = await bump('pnpm-v9', V9, 'tool', '1.1.0', {
      tool: { '1.1.0': { engines: { node: '>=18' }, bin: { tool: 'cli.js' }, dependencies: { helper: '^1.0.0' }, license: 'MIT' } },
      helper: { '1.0.0': {} },
    })
    const output = stringify('pnpm-v9', graph)
    expect(output).toContain('excludeLinksFromLockfile: false')
    expect(output).toContain('pnpmfileChecksum: sha256-b=')
    expect(output).toContain("    tool:\n      specifier: ^1.0.0\n      version: 1.1.0\n")
    expect(output).toContain("specifier: 'catalog:'\n        version: 1.1.0\n")
    expect(output).toContain("    deprecated: old\n")
    expect(output).toContain("    engines: {node: '>=18'}\n    hasBin: true\n")
    expect(output).toContain('  tool@1.1.0:\n    dependencies:\n      helper: 1.0.0\n')
    expect(output).not.toContain('tool@1.0.0')
    expect(output).not.toContain('tarball')
  })

  it('stays within what the lock records when it is changed again', async () => {
    const graph = await bump('pnpm-v9', V9, 'tool', '1.1.0', { tool: { '1.1.0': {} } })
    const again = graph.mutate(mutator => {
      mutator.diagnostic({ code: 'TEST_MUTATION', severity: 'info', message: 'second mutation' })
    }).graph
    expect(stringify('pnpm-v9', again)).toBe(stringify('pnpm-v9', graph))
  })

  it('keeps the boot document', async () => {
    const boot = "---\nlockfileVersion: '9.0'\n\nimporters:\n\n  .: {}\n\npackages: {}\n\nsnapshots: {}\n\n---\n"
    const output = stringify('pnpm-v9', await bump('pnpm-v9', boot + V9, 'tool', '1.1.0', { tool: { '1.1.0': {} } }))
    expect(output.startsWith("---\nlockfileVersion: '9.0'")).toBe(true)
    expect(output).toContain('\n---\n')
    expect(output).toContain('tool@1.1.0')
  })

  it('marks what only an optional dependency still leads to', async () => {
    const lock = V9
      .replace('  helper@1.0.0: {}\n\n  tool@1.0.0: {}', '  helper@1.0.0: {}\n\n  tool@1.0.0:\n    dependencies:\n      leaf: 1.0.0\n\n  leaf@1.0.0: {}')
      .replace('  tool@1.0.0:\n    resolution', `  leaf@1.0.0:\n    resolution: {integrity: ${sri('C')}}\n\n  tool@1.0.0:\n    resolution`)
    const output = stringify('pnpm-v9', await bump('pnpm-v9', lock, 'tool', '1.1.0', {
      tool: { '1.1.0': { optionalDependencies: { leaf: '^1.0.0' } } },
      leaf: { '1.0.0': {} },
    }))
    expect(output).toContain('  leaf@1.0.0:\n    optional: true\n')
  })
})

describe('the peers of a bumped pnpm-v9 package', () => {
  const withPeer = [
    "lockfileVersion: '9.0'", '',
    'importers:', '',
    '  .:', '    dependencies:',
    '      host:', '        specifier: ^1.0.0', '        version: 1.0.0',
    '      kit:', '        specifier: ^1.0.0', '        version: 1.0.0(host@1.0.0)',
    '      plugin:', '        specifier: ^1.0.0', '        version: 1.0.0(host@1.0.0)', '',
    'packages:', '',
    '  host@1.0.0:', `    resolution: {integrity: ${sri('A')}}`, '',
    '  kit@1.0.0:', `    resolution: {integrity: ${sri('B')}}`, '    peerDependencies:', "      host: '*'", '',
    '  plugin@1.0.0:', `    resolution: {integrity: ${sri('C')}}`, '    peerDependencies:', "      host: '*'", '',
    'snapshots:', '',
    '  host@1.0.0: {}', '',
    '  kit@1.0.0(host@1.0.0):', '    dependencies:', '      host: 1.0.0', '      plugin: 1.0.0(host@1.0.0)', '',
    '  plugin@1.0.0(host@1.0.0):', '    dependencies:', '      host: 1.0.0', '',
  ].join('\n')

  it('follow the version of the package they bind', async () => {
    const output = stringify('pnpm-v9', await bump('pnpm-v9', withPeer, 'host', '1.1.0', { host: { '1.1.0': {} } }))
    expect(output).toContain('  kit@1.0.0(host@1.1.0):\n    dependencies:\n      host: 1.1.0\n      plugin: 1.0.0(host@1.1.0)\n')
    expect(output).not.toContain('host@1.0.0')
    expect(output).not.toContain('host: 1.0.0')
  })

  it('stay with it, and so does the copy of a dependency that binds the same ones', async () => {
    const output = stringify('pnpm-v9', await bump('pnpm-v9', withPeer, 'kit', '1.1.0', {
      host: { '1.0.0': {} },
      kit: { '1.1.0': { peerDependencies: { host: '*' }, dependencies: { plugin: '^1.0.0' } } },
      plugin: { '1.0.0': { peerDependencies: { host: '*' } } },
    }))
    expect(output).toContain('  kit@1.1.0(host@1.0.0):\n    dependencies:\n      host: 1.0.0\n      plugin: 1.0.0(host@1.0.0)\n')
  })

  it('go when the new version declares none and has none below it', async () => {
    const output = stringify('pnpm-v9', await bump('pnpm-v9', withPeer, 'kit', '1.1.0', { kit: { '1.1.0': {} } }))
    expect(output).toContain("        version: 1.1.0\n")
    expect(output).toContain('  kit@1.1.0: {}\n')
  })

  it('are not made up: a new one that pnpm would bind makes strict output refuse', async () => {
    const graph = await bump('pnpm-v9', V9, 'tool', '1.1.0', {
      tool: { '1.1.0': { peerDependencies: { helper: '^1.0.0' } } },
    })
    expect(() => stringify('pnpm-v9', graph)).toThrow(LockfileError)
    const diagnostics: unknown[] = []
    stringify('pnpm-v9', graph, { strict: false, onDiagnostic: diagnostic => diagnostics.push(diagnostic) })
    expect(diagnostics).toContainEqual(expect.objectContaining({
      code: 'PNPM_PEER_MISBOUND',
      severity: 'warning',
      subject: 'tool@1.1.0',
      data: { peers: ['helper'] },
    }))
  })

  it('may be missing where the version before went without them too', async () => {
    const lock = V9
      .replace("    engines: {node: '>=14'}", "    peerDependencies:\n      absent: '*'\n    peerDependenciesMeta:\n      absent:\n        optional: true")
    const output = stringify('pnpm-v9', await bump('pnpm-v9', lock, 'tool', '1.1.0', {
      tool: { '1.1.0': { peerDependencies: { absent: '*' }, peerDependenciesMeta: { absent: { optional: true } } } },
    }))
    expect(output).toContain('  tool@1.1.0:\n')
  })
})

describe('a workspace package that others bind as a peer', () => {
  const lock = [
    "lockfileVersion: '9.0'", '',
    'importers:', '',
    '  .:', '    dependencies:',
    '      host:', '        specifier: ^1.0.0', '        version: 1.0.0',
    '      kit:', '        specifier: ^1.0.0', '        version: 1.0.0(host@1.0.0)(member@packages+member)',
    '      member:', '        specifier: workspace:*', '        version: link:packages/member', '',
    '  packages/member: {}', '',
    'packages:', '',
    '  host@1.0.0:', `    resolution: {integrity: ${sri('A')}}`, '',
    '  kit@1.0.0:', `    resolution: {integrity: ${sri('B')}}`,
    '    peerDependencies:', "      host: '*'", "      member: '*'", '',
    'snapshots:', '',
    '  host@1.0.0: {}', '',
    '  kit@1.0.0(host@1.0.0)(member@packages+member):',
    '    dependencies:', '      host: 1.0.0', '      member: link:packages/member', '',
  ].join('\n')

  it('stays bound when another of their peers moves', async () => {
    const output = stringify('pnpm-v9', await bump('pnpm-v9', lock, 'host', '1.1.0', { host: { '1.1.0': {} } }))
    expect(output).toContain(
      '  kit@1.0.0(host@1.1.0)(member@packages+member):\n    dependencies:\n      host: 1.1.0\n      member: link:packages/member\n')
  })

  it('stays bound to the next version of the package that binds it', async () => {
    const peers = { host: '*', member: '*' }
    const output = stringify('pnpm-v9', await bump('pnpm-v9', lock, 'kit', '1.1.0', { kit: { '1.1.0': { peerDependencies: peers } } }))
    expect(output).toContain(
      '  kit@1.1.0(host@1.0.0)(member@packages+member):\n    dependencies:\n      host: 1.0.0\n      member: link:packages/member\n')
  })
})

describe('older pnpm layouts', () => {
  const v6 = [
    "lockfileVersion: '6.0'", '',
    'settings:', '  autoInstallPeers: true', '  excludeLinksFromLockfile: false', '',
    'dependencies:',
    '  al:', '    specifier: npm:leaf@^1.0.0', '    version: /leaf@1.0.0',
    '  tool:', '    specifier: ^1.0.0', '    version: 1.0.0', '',
    'packages:', '',
    '  /leaf@1.0.0:', `    resolution: {integrity: ${sri('A')}}`, '    dev: false', '',
    '  /tool@1.0.0:', `    resolution: {integrity: ${sri('B')}}`, '    dependencies:', '      other: /leaf@1.0.0', '    dev: false', '',
  ].join('\n')
  const v5 = [
    'lockfileVersion: 5.4', '',
    'specifiers:', '  al: npm:leaf@^1.0.0', '  tool: ^1.0.0', '',
    'dependencies:', '  al: /leaf/1.0.0', '  tool: 1.0.0', '',
    'packages:', '',
    '  /leaf/1.0.0:', `    resolution: {integrity: ${sri('A')}}`, '    deprecated: old', '    dev: false', '',
    '  /tool/1.0.0:', `    resolution: {integrity: ${sri('B')}}`, '    dependencies:', '      other: /leaf/1.0.0', '    dev: false', '',
  ].join('\n')

  it.each([
    ['pnpm-v5', v5, '/leaf/1.0.0', '/leaf/1.1.0'],
    ['pnpm-v6', v6, '/leaf@1.0.0', '/leaf@1.1.0'],
  ] as const)('links the npm aliases of a %s lock and moves them with a bump', async (format, lock, from, to) => {
    const graph = parse(format, lock)
    expect(graph.out('tool@1.0.0').map(edge => [edge.attrs?.alias, edge.dst])).toEqual([['other', 'leaf@1.0.0']])
    expect(stringify(format, graph)).toBe(lock)

    const output = stringify(format, await bump(format, lock, 'leaf', '1.1.0', { leaf: { '1.1.0': {} } }))
    expect(output.split(to)).toHaveLength(4)
    expect(output).not.toContain(from)
    expect(output.match(/dev: false/g)).toHaveLength(2)
  })
  it('keeps what a pnpm-v5 importer says beside its dependencies', () => {
    const lock = [
      'lockfileVersion: 5.4', '',
      'importers:', '',
      '  .:', '    specifiers: {}', '',
      '  packages/a:', '    specifiers:', '      leaf: ^1.0.0', '    dependencies:', '      leaf: 1.0.0',
      '    dependenciesMeta:', '      leaf:', '        injected: false', '',
      'packages:', '',
      '  /leaf/1.0.0:', `    resolution: {integrity: ${sri('A')}}`, '    dev: false', '',
    ].join('\n')
    expect(stringify('pnpm-v5', parse('pnpm-v5', lock))).toBe(lock)
  })
})

describe('the fields pnpm computes from the tree', () => {
  // `app` leads to `kit`, which leaves the peer `host` open.
  const packages = (key: (name: string) => string, value: string): string[] => [
    `  ${key('app')}:`, `    resolution: {integrity: ${sri('A')}}`, '    dependencies:', `      kit: ${value}`,
    '    transitivePeerDependencies:', '    - host', '    dev: true', '',
    `  ${key('kit')}:`, `    resolution: {integrity: ${sri('B')}}`, '    peerDependencies:', "      host: '*'", '    dev: true', '',
  ]
  const v5 = [
    'lockfileVersion: 5.4', '', 'specifiers:', '  app: ^1.0.0', '', 'devDependencies:', '  app: 1.0.0', '',
    'packages:', '', ...packages(name => `/${name}/1.0.0`, '1.0.0'),
  ].join('\n')
  const v6 = [
    "lockfileVersion: '6.0'", '', 'settings:', '  autoInstallPeers: false', '  excludeLinksFromLockfile: false', '',
    'devDependencies:', '  app:', '    specifier: ^1.0.0', '    version: 1.0.0', '',
    'packages:', '', ...packages(name => `/${name}@1.0.0`, '1.0.0'),
  ].join('\n')

  it.each([
    ['pnpm-v5', v5],
    ['pnpm-v6', v6],
  ] as const)('are replayed for %s and stay on what a bump does not touch', async (format, lock) => {
    expect(stringify(format, parse(format, lock))).toBe(lock)
    const output = stringify(format, await bump(format, lock, 'app', '1.1.0', {
      app: { '1.1.0': { dependencies: { kit: '^1.0.0' } } },
      kit: { '1.0.0': { peerDependencies: { host: '*' } } },
    }))
    expect(output.match(/dev: true/g)).toHaveLength(2)
    expect(output.match(/transitivePeerDependencies:\n    - host\n/g)).toHaveLength(1)
  })
})

describe('a pnpm lock read with a registry of the project', () => {
  let cwd: string
  beforeAll(() => {
    cwd = mkdtempSync(join(tmpdir(), 'lockgraph-registry-'))
    writeFileSync(join(cwd, '.npmrc'), 'registry=https://npm.example.test/\n')
  })
  afterAll(() => rmSync(cwd, { recursive: true, force: true }))

  it('is written back without the tarballs that the registry has', () => {
    expect(stringify('pnpm-v9', parse('pnpm-v9', V9, { cwd }))).toBe(stringify('pnpm-v9', parse('pnpm-v9', V9)))
  })
})

describe('a pnpm lock with patched packages', () => {
  const HASH = '(patch_hash=0123456789abcdef)'
  const patched = [
    "lockfileVersion: '9.0'", '',
    'patchedDependencies:', '  kit@1.0.0:', '    hash: 0123456789abcdef', '    path: patches/kit.patch', '',
    'importers:', '',
    '  .:', '    dependencies:',
    '      host:', '        specifier: ^1.0.0', '        version: 1.0.0',
    '      top:', '        specifier: ^1.0.0', '        version: 1.0.0(host@1.0.0)', '',
    'packages:', '',
    '  host@1.0.0:', `    resolution: {integrity: ${sri('A')}}`, '',
    '  kit@1.0.0:', `    resolution: {integrity: ${sri('B')}}`, '    peerDependencies:', "      host: '*'", '',
    '  top@1.0.0:', `    resolution: {integrity: ${sri('C')}}`, '    peerDependencies:', "      host: '*'", '',
    'snapshots:', '',
    '  host@1.0.0: {}', '',
    `  kit@1.0.0${HASH}(host@1.0.0):`, '    dependencies:', '      host: 1.0.0', '',
    '  top@1.0.0(host@1.0.0):', '    dependencies:', '      host: 1.0.0', `      kit: 1.0.0${HASH}(host@1.0.0)`, '',
  ].join('\n')
  const top = { peerDependencies: { host: '*' }, dependencies: { kit: '^1.0.0' } }

  it('names the patch where a dependent moves', async () => {
    const output = stringify('pnpm-v9', await bump('pnpm-v9', patched, 'top', '1.1.0', { top: { '1.1.0': top } }))
    expect(output).toContain(`  top@1.1.0(host@1.0.0):\n    dependencies:\n      host: 1.0.0\n      kit: 1.0.0${HASH}(host@1.0.0)\n`)
  })

  it('names the patch where a peer of the package moves', async () => {
    const output = stringify('pnpm-v9', await bump('pnpm-v9', patched, 'host', '1.1.0', { host: { '1.1.0': {} } }))
    expect(output).toContain(`  kit@1.0.0${HASH}(host@1.1.0):\n`)
    expect(output).toContain(`      kit: 1.0.0${HASH}(host@1.1.0)\n`)
  })

  it('warns when the patched version is gone', async () => {
    const graph = await bump('pnpm-v9', patched, 'kit', '1.1.0', { kit: { '1.1.0': { peerDependencies: { host: '*' } } } })
    const codes: string[] = []
    const output = stringify('pnpm-v9', graph, { onDiagnostic: diagnostic => { codes.push(diagnostic.code) } })
    expect(codes).toContain('PNPM_PATCH_UNUSED')
    expect(output).toContain('  kit@1.1.0(host@1.0.0):\n')
  })

  it('applies a patch without a version to the next one', async () => {
    const output = stringify('pnpm-v9', await bump('pnpm-v9', patched.replace('  kit@1.0.0:\n    hash', '  kit:\n    hash'),
      'kit', '1.1.0', { kit: { '1.1.0': { peerDependencies: { host: '*' } } } }))
    expect(output).toContain(`  kit@1.1.0${HASH}(host@1.0.0):\n`)
  })

  it('has them in pnpm-v6 too, edited or not', () => {
    const lock = [
      "lockfileVersion: '6.0'", '', 'settings:', '  autoInstallPeers: true', '  excludeLinksFromLockfile: false', '',
      'patchedDependencies:', '  kit@1.0.0:', '    hash: abc123', '    path: patches/kit.patch', '',
      'dependencies:', '  kit:', '    specifier: ^1.0.0', '    version: 1.0.0(patch_hash=abc123)', '',
      'packages:', '',
      '  /kit@1.0.0(patch_hash=abc123):', `    resolution: {integrity: ${sri('A')}}`, '    dev: false', '    patched: true', '',
    ].join('\n')
    const output = stringify('pnpm-v6', parse('pnpm-v6', lock))
    expect(output).toContain('    version: 1.0.0(patch_hash=abc123)\n')
    expect(output).toContain('  /kit@1.0.0(patch_hash=abc123):\n')
    expect(output).toContain('    patched: true\n')
  })
})

describe('an edited pnpm lock that pnpm would not take', () => {
  const refusal = (graph: Graph): string[] => {
    try {
      stringify('pnpm-v9', graph)
    } catch (error) {
      return (error as LockfileError).diagnostics.map(diagnostic => diagnostic.code)
    }
    return []
  }

  it('is refused where the project does not allow the version', async () => {
    const graph = await bump('pnpm-v9', V9, 'helper', '2.0.0', { helper: { '2.0.0': {} } })
    expect(refusal(graph)).toContain('PNPM_RANGE_UNSATISFIED')
  })

  it('is refused where an override holds the version back', async () => {
    const lock = V9.replace('importers:', 'overrides:\n  helper: 1.0.0\n\nimporters:').replace('specifier: ^1.0.0\n        version: 1.0.0\n      tool', 'specifier: 1.0.0\n        version: 1.0.0\n      tool')
    const graph = await bump('pnpm-v9', lock, 'helper', '1.1.0', { helper: { '1.1.0': {} } })
    expect(refusal(graph)).toContain('PNPM_RANGE_UNSATISFIED')
    expect(stringify('pnpm-v9', graph, { overrides: [{ package: 'helper', to: '1.1.0' }] })).toContain('overrides:\n  helper: 1.1.0\n')
  })

  it('is refused where a dependency on a URL cannot be resolved', async () => {
    const graph = await bump('pnpm-v9', V9, 'tool', '1.1.0', { tool: { '1.1.0': { dependencies: { far: 'https://example.test/far.tgz' } } } })
    // The registry stub answers any name it knows, and it does not know this one.
    expect(refusal(graph)).toContain('PNPM_DEPENDENCY_MISSING')
  })

  it('is refused where the new version could use the peer of the project instead of its own copy', async () => {
    const graph = await bump('pnpm-v9', V9, 'tool', '1.1.0', {
      tool: { '1.1.0': { dependencies: { helper: '^2.0.0' }, peerDependencies: { helper: '^1.0.0' } } },
      helper: { '2.0.0': {} },
    })
    expect(refusal(graph)).toContain('PNPM_PEER_MISBOUND')
  })
})

describe('an edited pnpm lock', () => {
  it.each([
    ['pnpm-v5', ['lockfileVersion: 5.4', '', 'specifiers:', '  a: ^1.0.0', '  d: file:./d', '', 'dependencies:', '  a: 1.0.0', '  d: file:d', '',
      'packages:', '', '  /a/1.0.0:', `    resolution: {integrity: ${sri('A')}}`, '    dev: false', '',
      '  file:d:', '    resolution: {directory: d, type: directory}', '    name: d', '    version: 1.0.0', '    dev: false', '']],
    ['pnpm-v6', ["lockfileVersion: '6.0'", '', 'dependencies:', '  a:', '    specifier: ^1.0.0', '    version: 1.0.0',
      '  d:', '    specifier: file:./d', '    version: file:d', '',
      'packages:', '', '  /a@1.0.0:', `    resolution: {integrity: ${sri('A')}}`, '    dev: false', '',
      '  file:d:', '    resolution: {directory: d, type: directory}', '    name: d', '    dev: false', '']],
  ] as const)('is refused in %s where the lock had an entry that could not be read', async (format, lines) => {
    const graph = await bump(format, lines.join('\n'), 'a', '1.1.0', { a: { '1.1.0': {} } })
    expect(() => stringify(format, graph)).toThrow(/pnpm-entry-dropped/)
  })

  it('records what pinOverride pins', async () => {
    const options = { target: 'pnpm-v9', sources: { packuments: [registryOf({ helper: { '1.1.0': {} } })] }, store: false } as const
    const pinned = await modify(parse('pnpm-v9', V9), { kind: 'pinOverride', name: 'helper', to: '1.1.0' }, options)
    const { graph } = await complete(pinned.graph, { ...options, seed: pinned.frontier, pruneOrphans: true })
    const output = stringify('pnpm-v9', graph)
    expect(output).toContain('overrides:\n  helper: 1.1.0\n')
    expect(output).toContain('      helper:\n        specifier: 1.1.0\n        version: 1.1.0\n')
  })

  it('writes down the tarball of a package from another registry', async () => {
    const url = 'https://npm.pkg.github.com/download/far/1.0.0/abc'
    const output = stringify('pnpm-v9', await bump('pnpm-v9', V9, 'tool', '1.1.0', {
      tool: { '1.1.0': { dependencies: { far: '^1.0.0' } } },
      far: { '1.0.0': { tarball: url } },
    }))
    expect(output).toContain(`tarball: ${url}`)
  })

  it('keeps a dependency on a URL that the new version declares the same way', async () => {
    const url = 'https://example.test/leaf-1.0.0.tgz'
    const lock = V9
      .replace('  tool@1.0.0: {}', `  tool@1.0.0:\n    dependencies:\n      leaf: ${url}\n\n  leaf@${url}: {}`)
      .replace('  tool@1.0.0:\n    resolution', `  leaf@${url}:\n    resolution: {integrity: ${sri('C')}, tarball: ${url}}\n    version: 1.0.0\n\n  tool@1.0.0:\n    resolution`)
    const output = stringify('pnpm-v9', await bump('pnpm-v9', lock, 'tool', '1.1.0', {
      tool: { '1.0.0': { dependencies: { leaf: url } }, '1.1.0': { dependencies: { leaf: url } } },
    }))
    expect(output).toContain(`  tool@1.1.0:\n    dependencies:\n      leaf: ${url}\n`)
  })

  it('has the new range in pnpm-v5', async () => {
    const lock = ['lockfileVersion: 5.4', '', 'specifiers:', '  a: ^1.0.0', '', 'dependencies:', '  a: 1.0.0', '',
      'packages:', '', '  /a/1.0.0:', `    resolution: {integrity: ${sri('A')}}`, '    dev: false', ''].join('\n')
    const options = { target: 'pnpm-v5', sources: { packuments: [registryOf({ a: { '2.0.0': {} } })] }, store: false } as const
    let graph = parse('pnpm-v5', lock)
    const parent = [...graph.nodes()].find(node => node.workspacePath === '')!.id
    for (const edit of [
      { kind: 'removeDependency', parent, name: 'a' },
      { kind: 'addDependency', parent, name: 'a', range: '^2.0.0', edge: 'dep' },
    ] as const) {
      const modified = await modify(graph, edit, options)
      graph = (await complete(modified.graph, { ...options, seed: modified.frontier, pruneOrphans: true })).graph
    }
    expect(stringify('pnpm-v5', graph)).toContain('specifiers:\n  a: ^2.0.0\n')
  })
})
