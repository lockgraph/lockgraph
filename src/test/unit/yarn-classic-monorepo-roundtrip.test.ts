import { readFileSync, readdirSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { convert, parse, stringify, type Diagnostic } from '../../main/ts/index.ts'
import type { Manifest } from '../../main/ts/api/public/graph.ts'

// Real yarn-classic monorepos. `yarn.lock` and every `package.json` here are
// byte-identical to the recorded upstream commit (see fixtures/real-world/README.md).
const REAL_WORLD = resolve(dirname(fileURLToPath(import.meta.url)), '../resources/fixtures/real-world')
const EXCALIDRAW = join(REAL_WORLD, 'excalidraw-excalidraw-master-3372149')
const CYPRESS = join(REAL_WORLD, 'cypress-io-cypress-develop-1152c0d')

const lockOf = (dir: string): string => readFileSync(join(dir, 'yarn.lock'), 'utf8')

/** Entry header lines (`<descriptor>[, <descriptor>]:`) of a yarn-classic lock. */
function entryHeaders(lock: string): string[] {
  return lock.split('\n').filter(line => /^[^ #].*:$/.test(line))
}

/** Descriptors that key more than one entry: yarn cannot resolve such a lock unambiguously. */
function duplicateDescriptors(lock: string): string[] {
  const seen = new Set<string>()
  const duplicates = new Set<string>()
  for (const header of entryHeaders(lock)) {
    for (const raw of header.slice(0, -1).split(',')) {
      const descriptor = raw.trim().replace(/^"|"$/g, '')
      if (seen.has(descriptor)) duplicates.add(descriptor)
      seen.add(descriptor)
    }
  }
  return [...duplicates].sort()
}

/** Every package.json under a fixture, keyed by its directory as `manifests` expects. */
function manifestTree(dir: string): Record<string, Manifest> {
  const manifests: Record<string, Manifest> = {}
  const walk = (current: string): void => {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const path = join(current, entry.name)
      if (entry.isDirectory()) walk(path)
      else if (entry.name === 'package.json') {
        manifests[relative(dir, current)] = JSON.parse(readFileSync(path, 'utf8'))
      }
    }
  }
  walk(dir)
  return manifests
}

describe('yarn-classic monorepo round trip with a discovered root manifest', () => {
  it.each([
    ['excalidraw', EXCALIDRAW],
    ['cypress', CYPRESS],
  ])('%s: parse with cwd keeps every entry and keys each descriptor once', (_name, dir) => {
    const input = lockOf(dir)
    const diagnostics: Diagnostic[] = []

    const output = stringify(parse(input, 'yarn-classic', { cwd: dir, onDiagnostic: d => diagnostics.push(d) }), 'yarn-classic')

    expect(entryHeaders(output)).toHaveLength(entryHeaders(input).length)
    expect(duplicateDescriptors(output)).toEqual([])
    // The discovered root is not liveness authority: parse reports what it
    // reports without manifests, and prunes nothing.
    expect(diagnostics.map(d => d.code)).toContain('YARN_CLASSIC_ROOT_DESCRIPTORS_UNANCHORED')
    expect(diagnostics.map(d => d.code)).not.toContain('YARN_CLASSIC_ROOT_DESCRIPTOR_UNREQUESTED')
  })

  it('excalidraw: parse with cwd replays the lock byte-identically', () => {
    const input = lockOf(EXCALIDRAW)

    expect(stringify(parse(input, 'yarn-classic', { cwd: EXCALIDRAW }), 'yarn-classic')).toBe(input)
  })

  it('excalidraw: parse with cwd emits what a parse without cwd emits', () => {
    const input = lockOf(EXCALIDRAW)

    expect(stringify(parse(input, 'yarn-classic', { cwd: EXCALIDRAW }), 'yarn-classic'))
      .toBe(stringify(parse(input, 'yarn-classic'), 'yarn-classic'))
  })

  it('excalidraw: convert with cwd keeps every entry', async () => {
    const input = lockOf(EXCALIDRAW)

    const output = await convert(input, { from: 'yarn-classic', to: 'yarn-classic', cwd: EXCALIDRAW, strict: false })

    expect(entryHeaders(output)).toHaveLength(entryHeaders(input).length)
  })
})

describe('yarn-classic monorepo round trip with the full manifest tree', () => {
  it('excalidraw: every declared entry survives and no descriptor is duplicated', () => {
    const input = lockOf(EXCALIDRAW)
    const manifests = manifestTree(EXCALIDRAW)

    const output = stringify(parse(input, 'yarn-classic', { manifests }), 'yarn-classic', { strict: false })

    expect(Object.keys(manifests)).toHaveLength(11)
    expect(entryHeaders(output)).toHaveLength(entryHeaders(input).length)
    expect(duplicateDescriptors(output)).toEqual([])
  })
})

describe('yarn-classic monorepo round trip on yarn 1 spellings', () => {
  // cypress depends on `7zip-bin`. yarn 1 quotes a dependency name that begins with a
  // digit (`"7zip-bin" "~5.2.0"`); left bare, its tokenizer reads the number 7 and
  // refuses the whole lock, while lockgraph's own parser accepts either spelling.
  it('cypress: parse without manifests replays the lock byte-identically', () => {
    const input = lockOf(CYPRESS)

    const output = stringify(parse(input, 'yarn-classic'), 'yarn-classic')

    expect(output).toContain('\n    "7zip-bin" "~5.2.0"\n')
    expect(output).toBe(input)
  })

  // `/` and `cli/` are both `cypress@0.0.0-development`. yarn 1 never resolves a name
  // to the root, so `cypress@…` binds the member and the root is anchored nameless.
  it('cypress: the root and the cli member that share a name@version both anchor', () => {
    const input = lockOf(CYPRESS)
    const manifests = {
      '': JSON.parse(readFileSync(join(CYPRESS, 'package.json'), 'utf8')) as Manifest,
      cli: JSON.parse(readFileSync(join(CYPRESS, 'cli/package.json'), 'utf8')) as Manifest,
    }

    const graph = parse(input, 'yarn-classic', { manifests })

    expect(graph.getNode('cypress@0.0.0-development')?.workspacePath).toBe('cli')
    expect(graph.getNode('.@0.0.0-development')?.workspacePath).toBe('')
    expect(duplicateDescriptors(stringify(graph, 'yarn-classic', { strict: false }))).toEqual([])
  })
})
