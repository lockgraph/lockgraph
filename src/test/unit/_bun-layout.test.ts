import { describe, expect, it } from 'vitest'

import { newBuilder, type EdgeKind, type Graph } from '../../main/ts/graph.ts'
import {
  comparePackagesKeys,
  findUp,
  hoistPackages,
  layoutPackages,
  packagesKeySegments,
  type BunLayoutInput,
} from '../../main/ts/formats/_bun-layout.ts'

type Declared = Partial<Record<EdgeKind, readonly string[]>>

const ROOT = 'root@0.0.0'

function nameOf(id: string): string {
  return id.slice(0, id.indexOf('@', 1))
}

/** A graph from `{ consumer: { dep: ['a@1.0.0', 'alias=b@2.0.0'] } }`. Members are listed by path. */
function graphOf(packages: Record<string, Declared>, members: Record<string, string> = {}): Graph {
  const builder = newBuilder()
  for (const id of Object.keys(packages)) {
    const workspacePath = id === ROOT ? '' : members[id]
    builder.addNode({
      id,
      name: nameOf(id),
      version: id.slice(id.indexOf('@', 1) + 1),
      peerContext: [],
      ...(workspacePath === undefined ? {} : { workspacePath }),
    })
  }
  for (const [src, declared] of Object.entries(packages)) {
    for (const [kind, targets] of Object.entries(declared)) {
      for (const spec of targets) {
        const [alias, dst] = spec.includes('=') ? spec.split('=') as [string, string] : [undefined, spec]
        builder.addEdge(src, dst, kind as EdgeKind, { range: '*', ...(alias === undefined ? {} : { alias }) })
      }
    }
  }
  return builder.seal()
}

function inputOf(graph: Graph, overrides: Partial<BunLayoutInput> = {}): BunLayoutInput {
  return {
    graph,
    rootId: ROOT,
    memberKey: member => member.name,
    declaredPeers: () => new Map(),
    lockedPeer: () => undefined,
    isBundled: () => false,
    ...overrides,
  }
}

const treeOf = (graph: Graph, overrides?: Partial<BunLayoutInput>): Record<string, string> =>
  Object.fromEntries(hoistPackages(inputOf(graph, overrides)))

describe('packagesKeySegments', () => {
  it('keeps a scoped name in one segment', () => {
    expect(packagesKeySegments('@a/b/c/@d/e')).toEqual(['@a/b', 'c', '@d/e'])
    expect(packagesKeySegments('')).toEqual([])
  })
})

describe('comparePackagesKeys', () => {
  it('orders by depth, then by parent key, then by name', () => {
    expect(['b/a', 'z', 'a/b/c', '@s/a/z', 'a/z', 'a'].sort(comparePackagesKeys))
      .toEqual(['a', 'z', '@s/a/z', 'a/z', 'b/a', 'a/b/c'])
  })
})

describe('findUp', () => {
  it('returns the nearest entry above the consumer', () => {
    const entries = new Map([['x', 1], ['a/x', 2], ['a/b/y', 3]])
    expect(findUp(entries, 'a/b', 'x')).toBe(2)
    expect(findUp(entries, 'c', 'x')).toBe(1)
    expect(findUp(entries, '', 'y')).toBeUndefined()
  })
})

describe('hoistPackages', () => {
  it('gives the top level to the version visited first and nests the other', () => {
    expect(treeOf(graphOf({
      [ROOT]: { dep: ['a@1.0.0', 'b@1.0.0'] },
      'a@1.0.0': { dep: ['x@1.0.0'] },
      'b@1.0.0': { dep: ['x@2.0.0'] },
      'x@1.0.0': {},
      'x@2.0.0': {},
    }))).toEqual({ a: 'a@1.0.0', b: 'b@1.0.0', x: 'x@1.0.0', 'b/x': 'x@2.0.0' })
  })

  it.each([
    ['dev', 'optional'],
    ['optional', 'dep'],
    ['dep', 'peer'],
  ] as const)('visits a %s dependency before a %s one', (first, second) => {
    expect(treeOf(graphOf({
      [ROOT]: { [first]: ['z@1.0.0'], [second]: ['a@1.0.0'] },
      'z@1.0.0': { dep: ['x@1.0.0'] },
      'a@1.0.0': { dep: ['x@2.0.0'] },
      'x@1.0.0': {},
      'x@2.0.0': {},
    }))).toMatchObject({ x: 'x@1.0.0', 'a/x': 'x@2.0.0' })
  })

  it('visits workspace members before the dependencies of the root', () => {
    expect(treeOf(graphOf({
      [ROOT]: { dev: ['a@1.0.0'] },
      'member@0.0.0': { dep: ['x@1.0.0'] },
      'a@1.0.0': { dep: ['x@2.0.0'] },
      'x@1.0.0': {},
      'x@2.0.0': {},
    }, { 'member@0.0.0': 'packages/member' }))).toMatchObject({
      member: 'member@0.0.0', x: 'x@1.0.0', 'a/x': 'x@2.0.0',
    })
  })

  it('never places a package between its consumer and the top level', () => {
    expect(treeOf(graphOf({
      [ROOT]: { dep: ['a@1.0.0', 'b@1.0.0', 'x@1.0.0'] },
      'a@1.0.0': { dep: ['b@2.0.0'] },
      'b@1.0.0': {},
      'b@2.0.0': { dep: ['x@2.0.0'] },
      'x@1.0.0': {},
      'x@2.0.0': {},
    }))).toMatchObject({ 'a/b': 'b@2.0.0', 'a/b/x': 'x@2.0.0' })
  })

  it('keys an aliased dependency by its alias', () => {
    expect(treeOf(graphOf({ [ROOT]: { dep: ['alias=x@1.0.0'] }, 'x@1.0.0': {} }))).toEqual({ alias: 'x@1.0.0' })
  })

  it('keeps a file: directory under each consumer and hoists a file: archive', () => {
    expect(treeOf(graphOf({
      [ROOT]: { dep: ['a@1.0.0'] },
      'a@1.0.0': { dep: ['dir@file:lib/dir', 'archive@file:lib/archive.tgz'] },
      'dir@file:lib/dir': {},
      'archive@file:lib/archive.tgz': {},
    }))).toEqual({ a: 'a@1.0.0', 'a/dir': 'dir@file:lib/dir', archive: 'archive@file:lib/archive.tgz' })
  })

  it('ends when two file: directories depend on each other', () => {
    expect(treeOf(graphOf({
      [ROOT]: { dep: ['a@file:a'] },
      'a@file:a': { dep: ['b@file:b'] },
      'b@file:b': { dep: ['a@file:a'] },
    }))).toEqual({ a: 'a@file:a', 'a/b': 'b@file:b' })
  })

  it('keeps a bundled package, and what it needs, inside its consumer', () => {
    expect(treeOf(graphOf({
      [ROOT]: { dep: ['a@1.0.0'] },
      'a@1.0.0': { dep: ['b@1.0.0'] },
      'b@1.0.0': { dep: ['c@1.0.0'] },
      'c@1.0.0': {},
    }), { isBundled: (id, name) => id === 'a@1.0.0' && name === 'b' }))
      .toEqual({ a: 'a@1.0.0', 'a/b': 'b@1.0.0', 'a/c': 'c@1.0.0' })
  })

  describe('peers', () => {
    const graph = graphOf({
      [ROOT]: { dep: ['a@1.0.0', 'p@1.0.0', 'plugin@1.0.0'] },
      'a@1.0.0': { dep: ['q@1.0.0'] },
      'p@1.0.0': {},
      'p@2.0.0': {},
      'plugin@1.0.0': {},
      'q@1.0.0': {},
      'q@2.0.0': {},
    })
    const withPeer = (name: string, range: string, locked: string): Record<string, string> => treeOf(graph, {
      declaredPeers: id => new Map(id === 'plugin@1.0.0' ? [[name, range]] : []),
      lockedPeer: () => locked,
    })

    it('accepts any version the root declares', () => {
      expect(withPeer('p', '^2.0.0', 'p@2.0.0')).not.toHaveProperty('plugin/p')
    })

    it('accepts another version in range and nests a target when none is', () => {
      expect(withPeer('q', '>=1', 'q@2.0.0')).not.toHaveProperty('plugin/q')
      expect(withPeer('q', '^2.0.0', 'q@2.0.0')).toHaveProperty('plugin/q', 'q@2.0.0')
    })

    it('picks the newest version in range for a peer the lock does not resolve', () => {
      const added = graphOf({
        [ROOT]: { dep: ['plugin@1.0.0'] },
        'plugin@1.0.0': {},
        'q@1.0.0': {},
        'q@1.5.0': {},
        'q@2.0.0': {},
      })
      expect(treeOf(added, { declaredPeers: id => new Map(id === 'plugin@1.0.0' ? [['q', '^1.0.0']] : []) }))
        .toEqual({ plugin: 'plugin@1.0.0', q: 'q@1.5.0' })
    })
  })
})

describe('layoutPackages', () => {
  const before = graphOf({
    [ROOT]: { dep: ['a@1.0.0', 'b@1.0.0'] },
    'a@1.0.0': { dep: ['x@1.0.0'] },
    'b@1.0.0': { dep: ['x@1.0.0'] },
    'x@1.0.0': {},
  })
  const after = graphOf({
    [ROOT]: { dep: ['a@1.1.0', 'b@1.0.0'] },
    'a@1.1.0': { dep: ['x@2.0.0'] },
    'b@1.0.0': { dep: ['x@1.0.0'] },
    'x@1.0.0': {},
    'x@2.0.0': {},
  })
  const hoisted = hoistPackages(inputOf(before))

  it('moves an entry the edit pushed off the top level', () => {
    expect(Object.fromEntries(layoutPackages(hoisted, hoisted, inputOf(after)))).toEqual({
      a: 'a@1.1.0', b: 'b@1.0.0', x: 'x@2.0.0', 'b/x': 'x@1.0.0',
    })
  })

  it('leaves a key bun would have placed elsewhere when the edit changes nothing', () => {
    const locked = new Map([['a', 'a@1.0.0'], ['a/x', 'x@1.0.0'], ['b', 'b@1.0.0'], ['b/x', 'x@1.0.0']])
    expect(layoutPackages(locked, hoisted, inputOf(before))).toEqual(locked)
  })

  it('lays the lock out anew when a leftover key would change what a dependency resolves to', () => {
    const locked = new Map([['a', 'a@1.0.0'], ['a/x', 'x@1.0.0'], ['b', 'b@1.0.0'], ['x', 'x@1.0.0']])
    expect(layoutPackages(locked, hoisted, inputOf(after))).toEqual(hoistPackages(inputOf(after)))
  })
})
