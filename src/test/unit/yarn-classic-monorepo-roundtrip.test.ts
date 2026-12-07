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

const AMPLIFY = join(REAL_WORLD, 'aws-amplify-amplify-js-main-00713e1')
const AWS_CDK = join(REAL_WORLD, 'aws-aws-cdk-main-5b19ac5')
const FLUENTUI = join(REAL_WORLD, 'microsoft-fluentui-master-2fa748f')

const manifestOf = (dir: string, path = ''): Manifest =>
  JSON.parse(readFileSync(join(dir, path, 'package.json'), 'utf8')) as Manifest

/** An anchored parse: the caller supplies the manifests, which decide liveness. */
function anchoredRoundTrip(dir: string, manifests: Record<string, Manifest>): { output: string; diagnostics: Diagnostic[] } {
  const diagnostics: Diagnostic[] = []
  const graph = parse(lockOf(dir), 'yarn-classic', { manifests, onDiagnostic: d => diagnostics.push(d) })
  return { output: stringify(graph, 'yarn-classic', { strict: false }), diagnostics }
}

const unrequested = (diagnostics: Diagnostic[]): unknown[] =>
  diagnostics.filter(d => d.code === 'YARN_CLASSIC_ROOT_DESCRIPTOR_UNREQUESTED').map(d => d.subject)

describe('yarn-classic anchored parse keeps root resolutions pins', () => {
  // yarn 1 resolves every root `resolutions` rule as a request of the root's own,
  // whether or not anything depends on the package, and keys the entry by it.
  it.each([
    ['cypress', '**/@types/cheerio', CYPRESS, '"@types/cheerio@0.22.35":'],
    ['amplify', 'xml2js', AMPLIFY, 'xml2js@0.5.0:'],
    ['aws-cdk', 'colors', AWS_CDK, 'colors@1.4.0:'],
    ['fluentui', 'swc-loader', FLUENTUI, 'swc-loader@0.2.6, swc-loader@^0.2.6:'],
  ])('%s: the entry pinned by `%s` survives with its key', (_name, rule, dir, header) => {
    const root = manifestOf(dir)
    expect((root as { resolutions?: Record<string, string> }).resolutions?.[rule]).toBeDefined()
    expect(lockOf(dir)).toContain(`\n${header}\n`)

    const { output, diagnostics } = anchoredRoundTrip(dir, { '': root })

    expect(output).toContain(`\n${header}\n`)
    const descriptors = header.slice(0, -1).split(', ').map(descriptor => descriptor.replace(/^"|"$/g, ''))
    expect(unrequested(diagnostics).filter(subject => descriptors.includes(String(subject)))).toEqual([])
    expect(duplicateDescriptors(output)).toEqual([])
  })

  it('amplify: the closure under a pinned entry survives with it', () => {
    const { output } = anchoredRoundTrip(AMPLIFY, { '': manifestOf(AMPLIFY) })

    expect(output).toMatch(/\nsax@>=0\.6\.0:\n/)
    expect(output).toMatch(/\nxmlbuilder@~11\.0\.0:\n/)
  })
})

describe('yarn-classic anchored parse binds workspace members', () => {
  // `packages/dom-utilities` is `@fluentui/dom-utilities@2.3.10`; `utilities` and
  // `react-examples` declare it as `^2.3.10`. yarn 1 links the member and writes no
  // entry for that range; the lock's registry `@fluentui/dom-utilities@1.1.1` serves
  // only `^1.1.1`.
  it('fluentui: a range the member admits binds the member, never the registry entry', () => {
    const manifests = {
      '': manifestOf(FLUENTUI),
      'packages/dom-utilities': manifestOf(FLUENTUI, 'packages/dom-utilities'),
      'packages/utilities': manifestOf(FLUENTUI, 'packages/utilities'),
      'packages/react-examples': manifestOf(FLUENTUI, 'packages/react-examples'),
    }
    const graph = parse(lockOf(FLUENTUI), 'yarn-classic', { manifests })
    const utilities = [...graph.nodes()].find(node => node.workspacePath === 'packages/utilities')!

    const bound = graph.out(utilities.id).filter(edge => edge.target.startsWith('@fluentui/dom-utilities@'))

    expect(bound.map(edge => [edge.target, edge.attributes?.range])).toEqual([['@fluentui/dom-utilities@2.3.10', '^2.3.10']])
    const output = stringify(graph, 'yarn-classic', { strict: false })
    expect(output).toContain('\n"@fluentui/dom-utilities@^1.1.1":\n  version "1.1.1"\n')
    expect(output).not.toContain('@fluentui/dom-utilities@^2.3.10')
  })
})

const REACT = join(REAL_WORLD, 'facebook-react-main-557e28f')
const GATSBY = join(REAL_WORLD, 'gatsbyjs-gatsby-master-1f38c85')

describe('yarn-classic anchored parse with every raw workspace manifest', () => {
  // `packages/gatsby` declares its own `"resolutions": { "graphql": "^16.8.1" }`.
  // yarn 1 reads `resolutions` from the root only, so the lock keys no
  // `graphql@^16.8.1`.
  it('gatsby: a member `resolutions` keys nothing; the lock replays byte-identically', () => {
    const manifests = manifestTree(GATSBY)
    expect((manifests['packages/gatsby'] as { resolutions?: Record<string, string> }).resolutions?.graphql).toBe('^16.8.1')

    const output = stringify(parse(lockOf(GATSBY), 'yarn-classic', { manifests }), 'yarn-classic')

    expect(output).not.toContain('graphql@^16.8.1')
    expect(output).toBe(lockOf(GATSBY))
  })

  // The root pins `"react-is": "npm:react-is"`; `packages/react-test-renderer`
  // declares `react-is: ^19.3.0`, which the `packages/react-is` member (19.3.0)
  // admits. yarn 1 links the member ahead of the root rule and keys no
  // `react-is@^19.3.0`.
  it('react: a range the member admits stays off the pinned entry; the lock replays byte-identically', () => {
    const manifests = manifestTree(REACT)
    expect((manifests[''] as { resolutions?: Record<string, string> }).resolutions?.['react-is']).toBe('npm:react-is')

    const output = stringify(parse(lockOf(REACT), 'yarn-classic', { manifests }), 'yarn-classic')

    expect(output).not.toContain('react-is@^19.3.0')
    expect(output).toBe(lockOf(REACT))
  })
})
