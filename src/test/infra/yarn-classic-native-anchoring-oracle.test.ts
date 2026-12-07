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

  it('binds a range the workspace member admits to the member ahead of a root resolutions rule', () => {
    withProject('lockgraph-yarn-classic-member-rule-', root => {
      writeJson(resolve(root, 'vendor/utils-1/package.json'), { name: 'utils', version: '1.1.1' })

      const { native, replay } = anchoredReplayAccepted(root, {
        '': {
          name: 'member-rule-oracle',
          version: '1.0.0',
          private: true,
          workspaces: ['packages/*'],
          resolutions: { utils: 'file:./vendor/utils-1' },
        },
        'packages/utils': { name: 'utils', version: '2.3.10' },
        'packages/a': { name: 'a', version: '1.0.0', dependencies: { utils: '^2.3.10' } },
      })

      expect(native).not.toContain('utils@^2.3.10')
      expect(replay).toBe(native)
    })
  })

  it('applies no resolutions rule a workspace member declares', () => {
    withProject('lockgraph-yarn-classic-member-resolutions-', root => {
      writeJson(resolve(root, 'vendor/dep-1/package.json'), { name: 'dep', version: '1.0.0' })
      writeJson(resolve(root, 'vendor/dep-2/package.json'), { name: 'dep', version: '2.0.0' })

      const { native, replay } = anchoredReplayAccepted(root, {
        '': {
          name: 'member-resolutions-oracle',
          version: '1.0.0',
          private: true,
          workspaces: ['packages/*'],
          dependencies: { dep: 'file:./vendor/dep-1' },
        },
        'packages/a': {
          name: 'a',
          version: '1.0.0',
          resolutions: { dep: 'file:../../vendor/dep-2' },
        },
      })

      expect(native).not.toContain('dep-2')
      expect(replay).toBe(native)
    })
  })

  it('binds a range the workspace member admits to the member, not a lone out-of-range entry', () => {
    withProject('lockgraph-yarn-classic-member-', root => {
      // The root's `consumer` pulls in a non-workspace `utils@1.1.1`; member `a`
      // declares `utils@^2.3.10`, which only the workspace member at 2.3.10 admits.
      writeJson(resolve(root, 'vendor/utils-1/package.json'), { name: 'utils', version: '1.1.1' })
      writeJson(resolve(root, 'vendor/consumer/package.json'), {
        name: 'consumer',
        version: '1.0.0',
        dependencies: { utils: `file:${resolve(root, 'vendor/utils-1')}` },
      })

      const { native, replay } = anchoredReplayAccepted(root, {
        '': {
          name: 'member-oracle',
          version: '1.0.0',
          private: true,
          workspaces: ['packages/*'],
          dependencies: { consumer: 'file:./vendor/consumer' },
        },
        'packages/utils': { name: 'utils', version: '2.3.10' },
        'packages/a': { name: 'a', version: '1.0.0', dependencies: { utils: '^2.3.10' } },
      })

      expect(native).not.toContain('utils@^2.3.10')
      expect(replay).toBe(native)
    })
  })
})
