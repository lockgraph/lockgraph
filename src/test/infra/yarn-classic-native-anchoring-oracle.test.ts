import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { parse, stringify, type Manifest } from '../../main/ts/index.ts'

// yarn 1.22.22 is the oracle: it writes each lock offline from local `file:` packages,
// lockgraph replays it through an ANCHORED parse (the caller's manifests decide which
// entries are live), and yarn must accept the replay byte-identically under
// `--frozen-lockfile`.
const yarnClassicBin = resolve(process.cwd(), 'node_modules/pm-yarn-1/bin/yarn.js')

type ProjectManifest = Manifest & { private?: boolean; resolutions?: Record<string, string> }

function writeJson(path: string, value: unknown): void {
  mkdirSync(resolve(path, '..'), { recursive: true })
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`)
}

function yarn(cwd: string, ...args: string[]): void {
  execFileSync(process.execPath, [
    yarnClassicBin, 'install', '--offline', '--ignore-scripts', '--no-progress', '--non-interactive', ...args,
  ], {
    cwd,
    encoding: 'utf8',
    timeout: 30_000,
    stdio: 'pipe',
    env: { ...process.env, YARN_CACHE_FOLDER: resolve(cwd, '.yarn-cache') },
  })
}

function withProject(prefix: string, run: (root: string) => void): void {
  const root = mkdtempSync(resolve(tmpdir(), prefix))
  try { run(root) } finally { rmSync(root, { recursive: true, force: true }) }
}

/** Write the manifests, let yarn write the lock, replay it anchored, ask yarn to accept it. */
function anchoredReplayAccepted(root: string, manifests: Record<string, ProjectManifest>): { native: string; replay: string } {
  for (const [path, manifest] of Object.entries(manifests)) writeJson(resolve(root, path, 'package.json'), manifest)
  yarn(root)
  const native = readFileSync(resolve(root, 'yarn.lock'), 'utf8')
  const replay = stringify(parse(native, 'yarn-classic', { manifests }), 'yarn-classic')
  writeFileSync(resolve(root, 'yarn.lock'), replay)
  rmSync(resolve(root, 'node_modules'), { recursive: true, force: true })
  yarn(root, '--frozen-lockfile')
  expect(readFileSync(resolve(root, 'yarn.lock'), 'utf8')).toBe(replay)
  return { native, replay }
}

describe('yarn-classic native anchoring oracle', () => {
  it('keeps an entry only a root resolutions pin requests', () => {
    withProject('lockgraph-yarn-classic-pin-', root => {
      writeJson(resolve(root, 'vendor/pinned/package.json'), { name: 'pinned', version: '0.22.35' })
      writeJson(resolve(root, 'vendor/used/package.json'), { name: 'used', version: '1.0.0' })

      const { native, replay } = anchoredReplayAccepted(root, {
        '': {
          name: 'pin-oracle',
          version: '1.0.0',
          private: true,
          dependencies: { used: 'file:./vendor/used' },
          resolutions: { '**/pinned': 'file:./vendor/pinned' },
        },
      })

      expect(native).toMatch(/^"pinned@file:\.\/vendor\/pinned":$/m)
      expect(replay).toBe(native)
    })
  })
})
