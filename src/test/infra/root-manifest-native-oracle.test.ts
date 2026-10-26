import { createHash } from 'node:crypto'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { convert, parse, stringify } from '../../main/ts/index.ts'
import {
  createNativeLock, FROZEN_ORACLE_MATRIX, frozenOracleSkipReason, runFrozenOracle, runMutableLockfileOracle,
  type FrozenOracleCandidate,
} from '../helpers/frozen-oracle.ts'
import { startFrozenRegistry, stopFrozenRegistry, type FrozenRegistryProcess } from '../helpers/frozen-registry-process.ts'

const here = dirname(fileURLToPath(import.meta.url))
const manifest = { name: 'real-name', version: '2.3.4', dependencies: { ms: '2.1.3' } }
const files = { 'package.json': JSON.stringify(manifest, null, 2) + '\n' }
const source = FROZEN_ORACLE_MATRIX.find(item => item.alias === 'pm-pnpm-10')!
const targets = ['pm-npm-11', 'pm-npm-12'].map(alias => FROZEN_ORACLE_MATRIX.find(item => item.alias === alias)!)
let registry: FrozenRegistryProcess
let cwd: string
let lockfile: string

beforeAll(async () => {
  registry = await startFrozenRegistry(resolve(here, '../helpers/frozen-registry.mjs'), [resolve(here, '../resources/fixtures/tarballs/ms-2.1.3.tgz')])
  if (registry.registry === undefined) return
  process.env.LOCKGRAPH_TEST_REGISTRY = registry.registry
  cwd = mkdtempSync(join(tmpdir(), 'lockgraph-root-discovery-'))
  writeFileSync(join(cwd, 'package.json'), files['package.json'])
  // Registry rehosting is not the root-identity subject. The native helper
  // routes the public registry through its isolated local frozen registry.
  writeFileSync(join(cwd, '.npmrc'), 'registry=https://registry.npmjs.org/\n')
  lockfile = String(createNativeLock(source, files)['pnpm-lock.yaml'])
    .replaceAll(registry.registry, 'https://registry.npmjs.org/')
}, 60_000)

afterAll(async () => {
  delete process.env.LOCKGRAPH_TEST_REGISTRY
  if (cwd !== undefined) rmSync(cwd, { recursive: true, force: true })
  await stopFrozenRegistry(registry?.child)
})

describe('infra: cwd-only named root manifest native oracle', () => {
  for (const target of targets) {
    for (const api of ['parse/stringify', 'convert'] as const) {
      it(`${api} -> ${target.alias}: frozen accepts and plain install preserves every lock byte`, async context => {
        if (registry.registry === undefined) return context.skip(registry.unavailableReason)
        const skipped = frozenOracleSkipReason(target)
        if (skipped !== undefined) return context.skip(skipped)
        const output = api === 'convert'
          ? await convert(lockfile, { target: 'npm-3', cwd })
          : stringify(parse(lockfile, 'pnpm-v9', { cwd }), 'npm-3')
        expect(JSON.parse(output)).toMatchObject({
          name: manifest.name, version: manifest.version,
          packages: { '': manifest },
        })
        const request = { format: target.format, managerVersion: target.version }
        const candidate: FrozenOracleCandidate = {
          protocol: 'lockgraph-frozen-projection/v1', target: request, lockfile: output, companions: [],
          projectionDigest: `sha256:${createHash('sha256').update(JSON.stringify({ target: request, lockfile: output, companions: [] })).digest('hex')}`,
        }
        const frozen = runFrozenOracle(candidate, target, files)
        expect(frozen.reason).toBeUndefined()
        expect(frozen.receipt?.verification).toBe('frozen-verified')
        const plain = runMutableLockfileOracle(output, target, files)
        expect(plain.reason).toBeUndefined()
        expect(plain.status).toBe(0)
        expect(plain.lockfile).toBe(output)
      }, 60_000)
    }
  }
})
