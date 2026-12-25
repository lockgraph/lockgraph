import { spawnSync } from 'node:child_process'
import { appendFileSync, cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { parse, stringify } from '../../main/ts/api/format-api.ts'
import type { FormatId } from '../../main/ts/api/format-contract.ts'

// pnpm 12.30.1 is the authority: a v13 lock we write has to pass its frozen mode, and a
// write-enabled run must find nothing to change.

const pnpm = resolve('node_modules/pm-pnpm-12/pnpm')
const fixtures = resolve('src/test/resources/fixtures')
const lockOf = (name: string, format: FormatId) =>
  readFileSync(resolve(fixtures, 'lockfiles', name, `${format}.lock`), 'utf8')

const toV13 = (source: FormatId, lockfile: string) =>
  stringify(parse(lockfile, source), 'pnpm-v13', { strict: false })

/**
 * pnpm reads the manifest of a `file:` directory and records that it declares `ms@2.0.0`.
 * The v9 lock has the version only, and v13 spells a bare reference as a map.
 */
const DECLARED = '"local@file:vendor/local": {\n\t\t\t"dependencies": {\n\t\t\t\t"ms": "2.0.0",\n'
const UNDECLARED = '"local@file:vendor/local": {\n\t\t\t"dependencies": {\n\t\t\t\t"ms": {\n\t\t\t\t\t"version": "2.0.0",\n\t\t\t\t},\n'

const PNPM_CASES = [
  'deps-with-scopes', 'peers-basic', 'peers-multi', 'pnpm-features', 'simple', 'workspace-cross-refs', 'workspaces-basic',
]

function install(name: string, lockfile: string, mode: 'frozen' | 'write'): { status: number | null; output: string; lockfile: string } {
  const root = mkdtempSync(resolve(tmpdir(), 'lockgraph-pnpm-v13-'))
  try {
    cpSync(resolve(fixtures, 'templates', name), root, { recursive: true })
    // The release-age and tarball-origin checks would ask the registry.
    appendFileSync(resolve(root, 'pnpm-workspace.yaml'), 'lockfile:\n  format: v13\nminimumReleaseAge: 0\ntrustLockfile: true\n')
    writeFileSync(resolve(root, 'pnpm-lock.yaml'), lockfile)
    // Nothing listens there: whatever pnpm accepts, it accepts from the lock alone.
    writeFileSync(resolve(root, '.npmrc'), 'registry=http://127.0.0.1:9/\n')
    const { status, stdout, stderr } = spawnSync(pnpm, [
      'install', '--lockfile-only', '--offline', '--ignore-scripts',
      mode === 'frozen' ? '--frozen-lockfile' : '--no-frozen-lockfile',
    ], { cwd: root, encoding: 'utf8', timeout: 30_000, env: { ...process.env, HOME: root, XDG_CONFIG_HOME: root } })
    return { status, output: `${stdout}${stderr}`, lockfile: readFileSync(resolve(root, 'pnpm-lock.yaml'), 'utf8') }
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
}

describe('pnpm v13 producer oracle', () => {
  it.each(PNPM_CASES)('writes the v9 lock of %s as pnpm does', name => {
    const converted = toV13('pnpm-v9', lockOf(name, 'pnpm-v9'))

    expect(converted).toBe(lockOf(name, 'pnpm-v13').replace(DECLARED, UNDECLARED))
  })

  it.each(PNPM_CASES)('passes frozen and write-enabled installs with the converted lock of %s', name => {
    const converted = toV13('pnpm-v9', lockOf(name, 'pnpm-v9'))
    const frozen = install(name, converted, 'frozen')
    const written = install(name, converted, 'write')

    expect(frozen.status, frozen.output).toBe(0)
    expect(frozen.lockfile).toBe(converted)
    expect(written.status, written.output).toBe(0)
    expect(written.lockfile).toBe(converted)
  })

  it.each([
    ['simple', 'npm-3'], ['simple', 'bun-text'], ['simple', 'pnpm-v5'], ['simple', 'pnpm-v6'],
    ['deps-with-scopes', 'npm-3'], ['deps-with-scopes', 'bun-text'], ['peers-basic', 'npm-3'],
  ] as const)('passes frozen and write-enabled installs of %s converted from %s', (name, source) => {
    const converted = toV13(source, lockOf(name, source))
    const frozen = install(name, converted, 'frozen')
    const written = install(name, converted, 'write')

    expect(frozen.status, frozen.output).toBe(0)
    expect(frozen.lockfile).toBe(converted)
    expect(written.status, written.output).toBe(0)
    expect(written.lockfile).toBe(converted)
  })

  it('refuses a lock that does not match the manifest', () => {
    const stale = lockOf('simple', 'pnpm-v13').replace('"ms": "2.1.3"', '"ms": "2.1.2"')

    expect(stale).not.toBe(lockOf('simple', 'pnpm-v13'))
    expect(install('simple', stale, 'frozen').status).not.toBe(0)
  })
})
