import { createHash } from 'node:crypto'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { parse, stringify } from '../../main/ts/api/format-api.ts'
import { rebindFormatAdapterState } from '../../main/ts/api/format-registry.ts'
import type { Graph } from '../../main/ts/graph.ts'
import {
  createNativeLock, FROZEN_ORACLE_MATRIX, runFrozenOracle, runMutableLockfileOracle,
  type FrozenOracleAdapter, type FrozenOracleCandidate, type FrozenOracleProjectFiles,
} from '../helpers/frozen-oracle.ts'
import { startFrozenRegistry, stopFrozenRegistry, type FrozenRegistryProcess } from '../helpers/frozen-registry-process.ts'

const here = dirname(fileURLToPath(import.meta.url))
const manifest = { dependencies: { ms: '2.1.3' } }
const aliases = ['pm-npm-11', 'pm-npm-12', 'pm-yarn-berry-v10', 'bun', 'pm-bun-v2', 'pm-pnpm-10', 'pm-yarn-1'] as const
const adapters = aliases.map(alias => FROZEN_ORACLE_MATRIX.find(item => item.alias === alias)!)
const legacyNpm = FROZEN_ORACLE_MATRIX.find(item => item.alias === 'pm-npm-6')!
const native = new Map<string, FrozenOracleProjectFiles>()
let registry: FrozenRegistryProcess

const lockPath = (adapter: FrozenOracleAdapter): string => adapter.family === 'npm' ? 'package-lock.json'
  : adapter.family === 'pnpm' ? 'pnpm-lock.yaml' : adapter.family === 'bun' ? 'bun.lock' : 'yarn.lock'
const projectFiles = (adapter: FrozenOracleAdapter): FrozenOracleProjectFiles => ({
  'package.json': JSON.stringify({ private: true, ...manifest, ...(adapter.family === 'yarn-berry' ? { packageManager: `yarn@${adapter.version}` } : {}) }, null, 2) + '\n',
  ...(adapter.family === 'yarn-berry' ? {
    '.yarnrc.yml': 'nodeLinker: node-modules\nenableScripts: false\nnpmMinimalAgeGate: 0\nunsafeHttpWhitelist:\n  - 127.0.0.1\n',
  } : {}),
})
const candidate = (lockfile: string, adapter: FrozenOracleAdapter): FrozenOracleCandidate => {
  const target = { format: adapter.format, managerVersion: adapter.version }
  return {
    protocol: 'lockgraph-frozen-projection/v1', target, lockfile, companions: [],
    projectionDigest: `sha256:${createHash('sha256').update(JSON.stringify({ target, lockfile, companions: [] })).digest('hex')}`,
  }
}

beforeAll(async () => {
  registry = await startFrozenRegistry(resolve(here, '../helpers/frozen-registry.mjs'), [resolve(here, '../resources/fixtures/tarballs/ms-2.1.3.tgz')])
  if (registry.registry === undefined) return
  process.env.LOCKGRAPH_TEST_REGISTRY = registry.registry
  for (const adapter of adapters) native.set(adapter.alias, createNativeLock(adapter, projectFiles(adapter)))
  native.set(legacyNpm.alias, createNativeLock(legacyNpm, projectFiles(legacyNpm)))
}, 60_000)

afterAll(async () => {
  delete process.env.LOCKGRAPH_TEST_REGISTRY
  await stopFrozenRegistry(registry?.child)
})

function sourceGraph(alias: 'pm-pnpm-10' | 'pm-yarn-1', target: FrozenOracleAdapter, knownRoot?: string): Graph {
  const source = adapters.find(item => item.alias === alias)!
  // Registry rehosting is not the root-identity subject of this oracle.
  const input = String(native.get(alias)![lockPath(source)]).replaceAll(registry.registry!, 'https://registry.npmjs.org/')
  let graph = parse(input, source.format, {
    manifests: { '': manifest }, ...(knownRoot === undefined ? {} : { workspaceRoot: knownRoot }),
  })
  if (target.family === 'yarn-berry') {
    const berry = parse(String(native.get(target.alias)![lockPath(target)]), target.format)
    const checksum = berry.tarballOf('ms@2.1.3')!
    const payload = graph.tarballOf('ms@2.1.3')!
    const hydrated = graph.mutate(mutation => mutation.setTarball({ name: 'ms', version: '2.1.3' }, {
      ...payload,
      integrity: { hashes: [...payload.integrity!.hashes, ...checksum.integrity!.hashes] },
      berryChecksumCacheKey: checksum.berryChecksumCacheKey,
    })).graph
    graph = rebindFormatAdapterState(source.format, graph, hydrated).graph
  }
  return graph
}

describe('infra: nameless root native producer and conversion oracles', () => {
  it('measures native nameless roots in the known directory named project', context => {
    if (registry.registry === undefined) return context.skip(registry.unavailableReason)
    for (const adapter of adapters.filter(item => item.family === 'npm')) {
      const lock = JSON.parse(String(native.get(adapter.alias)![lockPath(adapter)]))
      expect(lock.name).toBe('project')
      expect(lock).not.toHaveProperty('version')
      expect(lock.packages['']).toEqual({ dependencies: manifest.dependencies })
    }
    const berry = String(native.get('pm-yarn-berry-v10')!['yarn.lock'])
    expect(berry).toContain('"root-workspace-0b6124@workspace:.":\n  version: 0.0.0-use.local\n  resolution: "root-workspace-0b6124@workspace:."')
    for (const alias of ['bun', 'pm-bun-v2']) {
      const lock = String(native.get(alias)!['bun.lock'])
      expect(lock).not.toMatch(/"(?:name|version)":/)
      expect(lock).toContain('"workspaces": {\n    "": {\n      "dependencies":')
    }
    const pnpm = String(native.get('pm-pnpm-10')!['pnpm-lock.yaml'])
    expect(pnpm).not.toMatch(/^(?:name|version):|^ {4}(?:name|version):/m)
    const legacy = JSON.parse(String(native.get(legacyNpm.alias)!['package-lock.json']))
    expect(legacy).not.toHaveProperty('name')
    expect(legacy).not.toHaveProperty('version')
  })

  for (const source of ['pm-pnpm-10', 'pm-yarn-1'] as const) {
    it(`${source} -> npm 6: native legacy output omits the nameless root identity`, context => {
      if (registry.registry === undefined) return context.skip(registry.unavailableReason)
      const graph = sourceGraph(source, legacyNpm, resolve('project'))
      const output = stringify(graph, 'npm-1')
      expect(JSON.parse(output)).not.toHaveProperty('name')
      expect(JSON.parse(output)).not.toHaveProperty('version')
      const frozen = runFrozenOracle(candidate(output, legacyNpm), legacyNpm, projectFiles(legacyNpm))
      expect(frozen.reason).toBeUndefined()
      const plain = runMutableLockfileOracle(output, legacyNpm, projectFiles(legacyNpm))
      expect(plain.reason).toBeUndefined()
      // npm 6 also normalizes legacy key order / undetermined registry slots.
      // This supplemental legacy probe certifies root omission, not unrelated
      // whole-lock normalization. The requested npm 11/12 probes below require
      // complete byte identity when the project root is known.
      expect(JSON.parse(plain.lockfile!)).not.toHaveProperty('name')
      expect(JSON.parse(plain.lockfile!)).not.toHaveProperty('version')
    }, 60_000)

    for (const target of adapters.filter(item => item.family === 'bun' || item.family === 'yarn-berry')) {
      it(`${source} -> ${target.alias}: frozen accepts and mutable producer preserves the nameless root`, context => {
        if (registry.registry === undefined) return context.skip(registry.unavailableReason)
        const graph = sourceGraph(source, target)
        // B7 closes the recorded Classic registry projection gap: these
        // conversions now use the strict path, with no lenient exemption.
        const output = stringify(graph, target.format, {
          ...(target.family === 'yarn-berry' ? { cacheKey: '10c0' } : {}),
        })
        expect(graph.getNode('.@0.0.0')).toBeDefined()
        const files = projectFiles(target)
        const frozen = runFrozenOracle(candidate(output, target), target, files)
        expect(frozen.reason).toBeUndefined()
        expect(frozen.receipt?.verification).toBe('frozen-verified')
        const plain = runMutableLockfileOracle(output, target, files)
        expect(plain.reason).toBeUndefined()
        expect(plain.status).toBe(0)
        if (target.family === 'yarn-berry') expect(plain.lockfile).toBe(output)
        else {
          // This older mutable helper runs Bun with --lockfile-only, not an
          // ordinary install: it recalculates the tuple URL against its local
          // default registry. Keep this B3 check scoped to root preservation.
          // The B7 tuple oracle separately proves WHOLE-lock ordinary-install
          // byte identity without normalization, using real cold-cache fetches.
          const workspaceBlock = (text: string) => text.match(/"workspaces": \{\n([\s\S]*?)\n  \},/u)?.[0]
          expect(workspaceBlock(plain.lockfile!)).toBe(workspaceBlock(output))
          expect(plain.lockfile).toContain('"configVersion": 1')
        }
      }, 60_000)
    }
    for (const target of adapters.filter(item => item.family === 'npm')) {
      it(`${source} -> ${target.alias}: known project root gives frozen and ordinary-install byte identity`, context => {
        if (registry.registry === undefined) return context.skip(registry.unavailableReason)
        const graph = sourceGraph(source, target, resolve('project'))
        const output = stringify(graph, target.format)
        expect(JSON.parse(output)).toMatchObject({ name: 'project', packages: { '': { dependencies: manifest.dependencies } } })
        expect(JSON.parse(output).packages['']).not.toHaveProperty('name')
        expect(JSON.parse(output)).not.toHaveProperty('version')
        const frozen = runFrozenOracle(candidate(output, target), target, projectFiles(target))
        expect(frozen.reason).toBeUndefined()
        const plain = runMutableLockfileOracle(output, target, projectFiles(target))
        expect(plain.reason).toBeUndefined()
        expect(plain.lockfile).toBe(output)
      }, 60_000)

      it(`${source} -> ${target.alias}: strict defers because ordinary install needs a directory-derived name`, context => {
        if (registry.registry === undefined) return context.skip(registry.unavailableReason)
        const graph = sourceGraph(source, target)
        expect(() => stringify(graph, target.format)).toThrow(expect.objectContaining({ code: 'ENRICH_REQUIRED' }))
        const output = stringify(graph, target.format, { strict: false })
        expect(JSON.parse(output)).not.toHaveProperty('name')
        const frozen = runFrozenOracle(candidate(output, target), target, projectFiles(target))
        expect(frozen.reason).toBeUndefined()
        const plain = runMutableLockfileOracle(output, target, projectFiles(target))
        expect(plain.reason).toBeUndefined()
        expect(JSON.parse(plain.lockfile!).name).toBe('project')
        expect(plain.lockfile).not.toBe(output)
      }, 60_000)
    }
  }
})
