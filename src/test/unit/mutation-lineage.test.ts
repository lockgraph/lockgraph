import { describe, expect, it, vi } from 'vitest'
import {
  attachParsedMutationLineage,
  hasParsedNodeIdentity,
} from '../../main/ts/api/mutation-lineage.ts'
import { newBuilder, serializeNodeId, toTarballKey, type Graph, type Node, type TarballPayload } from '../../main/ts/graph.ts'

function seed(siblings = false): Graph {
  const builder = newBuilder()
  for (const version of ['1.0.0', '10.0.0']) {
    builder.addNode({ id: `shared@${version}`, name: 'shared', version, peerContext: [] })
    builder.setTarball({ name: 'shared', version }, {
      nativeResolution: `shared@npm:${version}`, resolution: { type: 'registry' },
    })
  }
  builder.addNode({ id: 'peer@1.0.0', name: 'peer', version: '1.0.0', peerContext: [] })
  if (siblings) {
    const id = serializeNodeId('shared', '1.0.0', ['peer@1.0.0'])
    builder.addNode({ id, name: 'shared', version: '1.0.0', peerContext: ['peer@1.0.0'] })
    builder.addEdge(id, 'peer@1.0.0', 'peer')
  }
  const graph = builder.seal()
  attachParsedMutationLineage(graph, 'yarn-berry-v4', undefined, false, [], toTarballKey)
  return graph
}

const inputs = { name: 'shared', version: '1.0.0' }
const carried = (graph: Graph, id = 'shared@1.0.0'): boolean =>
  hasParsedNodeIdentity(graph, graph.getNode(id)!)

describe('incremental parsed-identity lineage', () => {
  it('does not enumerate nodes for diagnostic-only or edge-only mutations', () => {
    let graph = seed()
    for (let i = 0; i < 20; i++) {
      vi.spyOn(graph, 'nodes').mockImplementation(() => { throw new Error('unexpected full graph scan') })
      graph = graph.mutate(m => m.addDiagnostic({ code: 'TEST', severity: 'info', message: String(i) })).graph
    }
    vi.spyOn(graph, 'nodes').mockImplementation(() => { throw new Error('unexpected full graph scan') })
    graph = graph.mutate(m => m.addEdge('peer@1.0.0', 'shared@1.0.0', 'dep')).graph
    expect(carried(graph)).toBe(true)
  })

  it('serializes changed identities lazily and preserves metadata-only edits', () => {
    const source = seed()
    let reads = 0
    const payload: TarballPayload = {
      ...source.tarball(inputs), license: 'MIT',
      get resolution() { reads++; return { type: 'registry' as const } },
    }
    const changed = source.mutate(m => m.setTarball(inputs, payload)).graph
    expect(reads).toBe(0)
    expect(carried(changed)).toBe(true)
    expect(reads).toBeGreaterThan(0)
  })

  it('cannot restore a changed resolution even if the intermediate graph was never queried', () => {
    const source = seed()
    const changed = source.mutate(m => m.setTarball(inputs, {
      ...source.tarball(inputs), nativeResolution: 'shared@npm:other',
    })).graph
    const restored = changed.mutate(m => m.setTarball(inputs, source.tarball(inputs)!)).graph
    expect(carried(restored)).toBe(false)
    expect(carried(source)).toBe(true)
    expect(carried(restored, 'shared@10.0.0')).toBe(true)
  })

  it('cannot restore a removed tarball even without an intermediate query', () => {
    const source = seed()
    const removed = source.mutate(m => m.removeTarball(inputs)).graph
    const restored = removed.mutate(m => m.setTarball(inputs, source.tarball(inputs)!)).graph
    expect(carried(restored)).toBe(false)
    expect(carried(source)).toBe(true)
  })

  it('keeps sibling observations until the last member disappears', () => {
    const source = seed(true)
    const original = source.getNode('shared@1.0.0')!
    const sibling = serializeNodeId('shared', '1.0.0', ['peer@1.0.0'])
    const oneLeft = source.mutate(m => m.removeNode(original.id)).graph
    expect(carried(oneLeft, sibling)).toBe(true)
    const readded = oneLeft.mutate(m => m.addNode(original)).graph
    expect(carried(readded)).toBe(true)
    const noneLeft = oneLeft.mutate(m => m.removeNode(sibling)).graph
    const restored = noneLeft.mutate(m => m.addNode(original)).graph
    expect(carried(restored)).toBe(false)
    expect(carried(source)).toBe(true)
  })

  it('handles several peer re-keyings within a transaction by net membership', () => {
    const source = seed()
    const sibling = serializeNodeId('shared', '1.0.0', ['peer@1.0.0'])
    const changed = source.mutate(m => {
      m.replacePeerContext('shared@1.0.0', ['peer@1.0.0'])
      m.replacePeerContext(sibling, [])
    }).graph
    expect(carried(changed)).toBe(true)
  })

  it('does not resurrect a re-versioned identity and keeps independent forks intact', () => {
    const source = seed()
    const original = source.getNode('shared@1.0.0')!
    const bumped: Node = { ...original, id: 'shared@2.0.0', version: '2.0.0' }
    const changed = source.mutate(m => m.replaceNode(original.id, bumped)).graph
    expect(carried(changed, bumped.id)).toBe(false)
    const restored = changed.mutate(m => m.replaceNode(bumped.id, original)).graph
    expect(carried(restored)).toBe(false)
    const fork = source.mutate(m => m.setTarball(inputs, { ...source.tarball(inputs), license: 'MIT' })).graph
    expect(carried(fork)).toBe(true)
    expect(carried(source)).toBe(true)
  })

  it('keeps trie prefix keys independent under updates and membership loss', () => {
    const source = seed()
    const first = source.mutate(m => m.removeNode('shared@1.0.0')).graph
    const second = first.mutate(m => m.setTarball({ name: 'shared', version: '10.0.0' }, {
      ...source.tarball({ name: 'shared', version: '10.0.0' }), license: 'MIT',
    })).graph
    expect(carried(second, 'shared@10.0.0')).toBe(true)
    const restored = second.mutate(m => m.addNode(source.getNode('shared@1.0.0')!)).graph
    expect(carried(restored)).toBe(false)
    expect(carried(restored, 'shared@10.0.0')).toBe(true)
  })
})
