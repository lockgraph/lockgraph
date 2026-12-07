import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { parse, stringify, type Manifest } from '../../main/ts/index.ts'

// yarn 1.22.22 is the oracle: it writes each lock offline from local `file:` packages,
// lockgraph replays it, and yarn must accept the replay under `--frozen-lockfile`.
const yarnClassicBin = resolve(process.cwd(), 'node_modules/pm-yarn-1/bin/yarn.js')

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

/** Replay the lock yarn wrote, put the replay back, and ask yarn to accept it frozen. */
function replayAccepted(root: string, manifests?: Record<string, Manifest>): string {
  const native = readFileSync(resolve(root, 'yarn.lock'), 'utf8')
  const replay = stringify(parse(native, 'yarn-classic', manifests === undefined ? {} : { manifests }), 'yarn-classic')
  writeFileSync(resolve(root, 'yarn.lock'), replay)
  rmSync(resolve(root, 'node_modules'), { recursive: true, force: true })
  yarn(root, '--frozen-lockfile')
  expect(readFileSync(resolve(root, 'yarn.lock'), 'utf8')).toBe(replay)
  return replay
}

describe('yarn-classic native spelling oracle', () => {
  it('keeps dependency names that begin with a digit or true/false quoted', () => {
    withProject('lockgraph-yarn-classic-quoting-', root => {
      writeJson(resolve(root, 'vendor/7zip-bin/package.json'), { name: '7zip-bin', version: '5.2.0' })
      writeJson(resolve(root, 'vendor/true-case-path/package.json'), { name: 'true-case-path', version: '2.2.1' })
      writeJson(resolve(root, 'vendor/consumer/package.json'), {
        name: 'consumer',
        version: '1.0.0',
        dependencies: {
          '7zip-bin': `file:${resolve(root, 'vendor/7zip-bin')}`,
          'true-case-path': `file:${resolve(root, 'vendor/true-case-path')}`,
        },
      })
      writeJson(resolve(root, 'package.json'), {
        name: 'quoting-oracle',
        version: '1.0.0',
        private: true,
        dependencies: { consumer: 'file:./vendor/consumer' },
      })
      yarn(root)
      const native = readFileSync(resolve(root, 'yarn.lock'), 'utf8')
      expect(native).toMatch(/\n {4}"7zip-bin" "file:[^"]+"\n {4}"true-case-path" "file:[^"]+"\n/)

      expect(replayAccepted(root)).toBe(native)
    })
  })

  it('accepts a root and a workspace member that share a name@version', () => {
    withProject('lockgraph-yarn-classic-shared-name-', root => {
      // yarn requires `private` on a workspace root; lockgraph's Manifest does not model it.
      const manifests: Record<string, Manifest & { private?: boolean }> = {
        '': {
          name: 'dup',
          version: '1.0.0',
          private: true,
          workspaces: ['cli', 'a'],
          devDependencies: { 'left-pad': 'file:./vendor/left-pad' },
        },
        cli: { name: 'dup', version: '1.0.0' },
        a: { name: 'a', version: '1.0.0', dependencies: { dup: '1.0.0' } },
      }
      writeJson(resolve(root, 'vendor/left-pad/package.json'), { name: 'left-pad', version: '1.3.0' })
      for (const [path, manifest] of Object.entries(manifests)) {
        writeJson(resolve(root, path, 'package.json'), manifest)
      }
      yarn(root)
      const native = readFileSync(resolve(root, 'yarn.lock'), 'utf8')

      expect(replayAccepted(root, manifests)).toBe(native)
    })
  })
})
