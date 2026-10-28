import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { parse, stringify } from '../../main/ts/api/format-api.ts'
import { newBuilder } from '../../main/ts/graph.ts'
import {
  FROZEN_ORACLE_MATRIX, runFrozenOracle,
  type FrozenOracleAdapter, type FrozenOracleCandidate,
} from '../helpers/frozen-oracle.ts'

const targets = ['bun', 'pm-bun-v2'].map(alias => FROZEN_ORACLE_MATRIX.find(item => item.alias === alias)!)
const root = { name: 'root', version: '1.0.0' }
const member = { name: 'app', version: '1.0.0' }

function plainInstall(output: string, target: FrozenOracleAdapter, files: Record<string, string>): { status: number | null; lockfile: string } {
  const base = mkdtempSync(join(tmpdir(), 'lockgraph-bun-config-'))
  const cwd = join(base, 'project'), home = join(base, 'home'), cache = join(base, 'cache')
  for (const path of [cwd, home, cache]) mkdirSync(path)
  try {
    for (const [file, bytes] of Object.entries({ ...files, 'bun.lock': output })) {
      const path = join(cwd, file)
      mkdirSync(dirname(path), { recursive: true })
      writeFileSync(path, bytes)
    }
    const pkgRoot = resolve('node_modules', target.alias)
    const pkg = JSON.parse(readFileSync(join(pkgRoot, 'package.json'), 'utf8')) as { bin: Record<string, string> }
    const binary = resolve(pkgRoot, pkg.bin.bun!)
    const env = { HOME: home, PATH: process.env.PATH, CI: '1', NO_COLOR: '1', BUN_INSTALL_CACHE_DIR: cache }
    expect(spawnSync(binary, ['--version'], { env, encoding: 'utf8' }).stdout.trim()).toBe(target.version)
    // Deliberately ordinary install, not --lockfile-only: B6 also governs the
    // installed linker. These dependency-free controls isolate configVersion
    // from the independent cross-format registry-tuple normalization gap.
    const installed = spawnSync(binary, ['install', '--ignore-scripts', '--no-progress'], {
      cwd, env, encoding: 'utf8', timeout: 30_000,
    })
    expect(installed.error).toBeUndefined()
    expect(installed.signal).toBeNull()
    return { status: installed.status, lockfile: readFileSync(join(cwd, 'bun.lock'), 'utf8') }
  } finally {
    rmSync(base, { recursive: true, force: true })
  }
}

describe('infra: Bun configVersion converted-lock frozen and ordinary-install oracle', () => {
  for (const target of targets) {
    for (const strategy of ['hoisted', 'isolated'] as const) {
      it(`lockgraph ${strategy} workspace -> ${target.alias}: frozen and whole-lock ordinary-install byte identity`, () => {
        const manifests = { '': { ...root, workspaces: ['packages/*'] }, 'packages/app': member }
        const builder = newBuilder()
        for (const [workspacePath, manifest] of Object.entries(manifests)) builder.addNode({
          id: `${manifest.name}@${manifest.version}`, name: manifest.name, version: manifest.version, peerContext: [], workspacePath,
        })
        builder.layoutHints({ strategy })
        // Explicit canonical member identity avoids testing the separate pnpm
        // importer-placeholder convergence backlog. No registry tuple is needed.
        const graph = parse(stringify(builder.seal(), 'lockgraph'), 'lockgraph')
        const output = stringify(graph, target.format)
        expect(output).toContain(`"configVersion": ${strategy === 'isolated' ? 1 : 0}`)
        const files = Object.fromEntries(Object.entries(manifests).map(([path, value]) => [
          path === '' ? 'package.json' : `${path}/package.json`, JSON.stringify(value, null, 2) + '\n',
        ]))
        const request = { format: target.format, managerVersion: target.version }
        const candidate: FrozenOracleCandidate = {
          protocol: 'lockgraph-frozen-projection/v1', target: request, lockfile: output, companions: [],
          projectionDigest: `sha256:${createHash('sha256').update(JSON.stringify({ target: request, lockfile: output, companions: [] })).digest('hex')}`,
        }
        const plain = plainInstall(output, target, files)
        expect(plain.status).toBe(0)
        expect(plain.lockfile).toBe(output)
        const frozen = runFrozenOracle(candidate, target, files)
        expect(frozen.reason).toBeUndefined()
        expect(frozen.receipt?.verification).toBe('frozen-verified')
      }, 60_000)
    }
  }
})
