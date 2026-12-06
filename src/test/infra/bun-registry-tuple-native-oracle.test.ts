import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import * as sourceApi from '../../main/ts/api/format-api.ts'
import {
  startFrozenRegistry, stopFrozenRegistry, type FrozenRegistryProcess,
} from '../helpers/frozen-registry-process.ts'

const tarball = resolve('src/test/resources/fixtures/tarballs/ms-2.1.3.tgz')
const bytes = readFileSync(tarball)
const integrity = `sha512-${createHash('sha512').update(bytes).digest('base64')}`
const sha1 = createHash('sha1').update(bytes).digest('hex')
const manifest = { name: 'root', version: '1.0.0', dependencies: { ms: '2.1.3' } }
const targets = [['bun', 'bun-text', '1.3.14'], ['pm-bun-v2', 'bun-text-v2', '1.4.5']] as const
// The artifact lane resolves the actual public exports after a fresh build.
// The specifier is a `string`, not a literal, so `tsc` does not resolve the
// package and the typecheck does not depend on a built `dist`.
const publicPackage: string = 'lockgraph'
const publicApi = process.env.LOCKGRAPH_B7_PUBLIC_ARTIFACT === '1'
  ? await import(publicPackage) as typeof import('../../main/ts/index.ts') : undefined
let registry: FrozenRegistryProcess

beforeAll(async () => {
  registry = await startFrozenRegistry(resolve('src/test/helpers/bun-registry-oracle.mjs'), [tarball])
})
afterAll(async () => { await stopFrozenRegistry(registry?.child) })

function converted(input: string, source: 'npm-3' | 'yarn-classic' | 'pnpm-v9', target: typeof targets[number][1]): string {
  const options = { manifests: { '': manifest } }
  // Each graph remains within the API instance that created it; public and
  // source Graph brands are intentionally not cast across artifact boundaries.
  return publicApi === undefined
    ? sourceApi.stringify(sourceApi.parse(input, source, options), target)
    : publicApi.stringify(publicApi.parse(input, source, options), target)
}

function sourceLock(source: 'npm-3' | 'yarn-classic' | 'pnpm-v9', url: string, hash = integrity): string {
  if (source === 'npm-3') return JSON.stringify({ name: 'root', version: '1.0.0', lockfileVersion: 3, packages: {
    '': manifest, 'node_modules/ms': { version: '2.1.3', resolved: url, integrity: hash },
  } })
  if (source === 'yarn-classic') return `# yarn lockfile v1\n\nms@2.1.3:\n  version "2.1.3"\n  resolved "${url}#${sha1}"\n  integrity ${hash}\n`
  return `lockfileVersion: '9.0'\nimporters:\n  .:\n    dependencies:\n      ms:\n        specifier: 2.1.3\n        version: 2.1.3\npackages:\n  ms@2.1.3:\n    resolution: {integrity: ${hash}, tarball: ${url}}\nsnapshots:\n  ms@2.1.3: {}\n`
}

async function requests(): Promise<string[]> {
  return await (await fetch(`${registry.registry}_requests`)).json() as string[]
}

function install(alias: string, version: string, output: string, frozen: boolean, defaultRegistry: string) {
  const base = mkdtempSync(join(tmpdir(), 'lockgraph-bun-registry-'))
  const cwd = join(base, 'project'), home = join(base, 'home'), cache = join(base, 'cache')
  for (const dir of [cwd, home, cache]) mkdirSync(dir)
  try {
    writeFileSync(join(cwd, 'package.json'), `${JSON.stringify(manifest, null, 2)}\n`)
    writeFileSync(join(cwd, 'bunfig.toml'), `[install]\nregistry = ${JSON.stringify(defaultRegistry)}\n`)
    writeFileSync(join(cwd, 'bun.lock'), output)
    const pkgRoot = resolve('node_modules', alias)
    const pkg = JSON.parse(readFileSync(join(pkgRoot, 'package.json'), 'utf8')) as { bin: Record<string, string> }
    const binary = resolve(pkgRoot, pkg.bin.bun!)
    const env = { HOME: home, PATH: process.env.PATH, CI: '1', NO_COLOR: '1', BUN_INSTALL_CACHE_DIR: cache }
    expect(spawnSync(binary, ['--version'], { env, encoding: 'utf8' }).stdout.trim()).toBe(version)
    const result = spawnSync(binary, ['install', '--ignore-scripts', '--no-progress', ...(frozen ? ['--frozen-lockfile'] : [])], {
      cwd, env, encoding: 'utf8', timeout: 30_000,
    })
    expect(result.error).toBeUndefined()
    expect(result.signal).toBeNull()
    return { status: result.status, output: readFileSync(join(cwd, 'bun.lock'), 'utf8'), installed: result.status === 0
      ? JSON.parse(readFileSync(join(cwd, 'node_modules/ms/package.json'), 'utf8')) as { name: string; version: string }
      : undefined }
  } finally { rmSync(base, { recursive: true, force: true }) }
}

describe('infra: Bun recorded registry tuple cold-cache routing and byte oracle', () => {
  for (const [alias, target, version] of targets) {
    for (const [source, host] of [
      ['npm-3', 'registry.npmjs.org'], ['pnpm-v9', 'registry.npmjs.org'],
      ['yarn-classic', 'registry.npmjs.org'], ['yarn-classic', 'registry.yarnpkg.com'],
    ] as const) {
      it(`${source} ${host} -> ${alias}: measured elision uses configured default, frozen and plain stable`, async context => {
        if (registry.unavailableReason !== undefined) context.skip(registry.unavailableReason)
        const output = converted(sourceLock(source, `https://${host}/ms/-/ms-2.1.3.tgz`), source, target)
        expect(output).toContain('"ms@2.1.3", "",')
        for (const frozen of [true, false]) {
          const before = await requests()
          const result = install(alias, version, output, frozen, registry.registry!)
          expect(result.status).toBe(0)
          expect(result.output).toBe(output)
          expect(result.installed).toMatchObject({ name: 'ms', version: '2.1.3' })
          expect((await requests()).slice(before.length)).toContain('/ms/-/ms-2.1.3.tgz')
        }
      }, 60_000)
    }
    for (const source of ['npm-3', 'yarn-classic', 'pnpm-v9'] as const) {
      for (const prefix of ['', 'mirror/']) {
        it(`${source} -> ${alias}: custom ${prefix || 'root'} URL fetches from its host, frozen and plain stable`, async context => {
          if (registry.unavailableReason !== undefined) context.skip(registry.unavailableReason)
          expect(registry.registry).toBeDefined()
          const url = `${registry.registry}${prefix}ms/-/ms-2.1.3.tgz`
          const output = converted(sourceLock(source, url), source, target)
          expect(output).toContain(source === 'yarn-classic' ? `${url}#${sha1}` : url)
          // No cache is shared, and the configured default cannot serve a
          // package. Each actual tarball GET must therefore use the slot URL.
          for (const frozen of [true, false]) {
            const before = await requests()
            const result = install(alias, version, output, frozen, `${registry.registry}not-the-recorded-registry/`)
            expect(result.status).toBe(0)
            expect(result.installed).toMatchObject({ name: 'ms', version: '2.1.3' })
            expect(result.output).toBe(output)
            const observed = (await requests()).slice(before.length)
            expect(observed).toContain(`/${prefix}ms/-/ms-2.1.3.tgz`)
            expect(observed.some(path => path.startsWith('/not-the-recorded-registry/'))).toBe(false)
          }
        }, 60_000)
      }
    }
    it(`${alias}: a bad integrity is rejected after fetching the recorded URL`, async context => {
      if (registry.unavailableReason !== undefined) context.skip(registry.unavailableReason)
      const url = `${registry.registry}ms/-/ms-2.1.3.tgz`
      const badIntegrity = `sha512-${createHash('sha512').update('not the fixture').digest('base64')}`
      const output = converted(sourceLock('npm-3', url, badIntegrity), 'npm-3', target)
      const before = await requests()
      expect(install(alias, version, output, true, `${registry.registry}not-the-recorded-registry/`).status).not.toBe(0)
      expect((await requests()).slice(before.length)).toContain('/ms/-/ms-2.1.3.tgz')
    }, 60_000)
    it(`${alias}: Classic fragment-only integrity remains verified and byte stable`, async context => {
      if (registry.unavailableReason !== undefined) context.skip(registry.unavailableReason)
      const url = `${registry.registry}ms/-/ms-2.1.3.tgz`
      const source = sourceLock('yarn-classic', url).replace(`  integrity ${integrity}\n`, '')
      const output = converted(source, 'yarn-classic', target)
      expect(output).toContain(`sha1-${Buffer.from(sha1, 'hex').toString('base64')}`)
      for (const frozen of [true, false]) {
        const before = await requests()
        const result = install(alias, version, output, frozen, `${registry.registry}not-the-recorded-registry/`)
        expect(result.status).toBe(0)
        expect(result.output).toBe(output)
        expect((await requests()).slice(before.length)).toContain('/ms/-/ms-2.1.3.tgz')
      }
    }, 60_000)
  }
})
