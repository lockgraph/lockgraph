import { describe, expect, it } from 'vitest'
import type { Graph, NodeId } from '../../main/ts/graph.ts'
import { movedToVersion, moveNodes, peersDropped } from '../../main/ts/modify/peer-instances.ts'
import { addEdge, addPackage, graphOf } from './_modify-test-utils.ts'

const NONE_DROPPED = new Map<NodeId, ReadonlySet<NodeId>>()

function move(graph: Graph, id: NodeId, version: string): Graph {
  const moved = movedToVersion(graph, graph.getNode(id)!, version, NONE_DROPPED)
  return graph.mutate(mutator => { moveNodes(mutator, graph, moved) }).graph
}

const idsOf = (graph: Graph): string[] => [...graph.nodes()].map(node => node.id).sort()

describe('movedToVersion', () => {
  it('renames what binds the package, at any depth', () => {
    const graph = graphOf(builder => {
      const react = addPackage(builder, { name: 'react', version: '18.0.0' })
      const dom = addPackage(builder, { name: 'react-dom', version: '18.0.0', peerContext: [react] })
      const kit = addPackage(builder, { name: 'kit', version: '1.0.0', peerContext: [dom, react] })
      addEdge(builder, dom, react, 'peer')
      addEdge(builder, kit, dom, 'peer')
      addEdge(builder, kit, react, 'peer')
    })
    expect(idsOf(move(graph, 'react@18.0.0', '18.1.0'))).toEqual([
      'kit@1.0.0(react-dom@18.0.0(react@18.1.0))(react@18.1.0)',
      'react-dom@18.0.0(react@18.1.0)',
      'react@18.1.0',
    ])
  })

  it('ends for packages that bind each other', () => {
    const graph = graphOf(builder => {
      const left = addPackage(builder, { name: 'left', version: '1.0.0', peerContext: ['right@1.0.0'] })
      const right = addPackage(builder, { name: 'right', version: '1.0.0', peerContext: ['left@1.0.0'] })
      addEdge(builder, left, right, 'peer')
      addEdge(builder, right, left, 'peer')
    })
    expect(idsOf(move(graph, 'left@1.0.0(right@1.0.0)', '1.1.0')))
      .toEqual(['left@1.1.0(right@1.0.0)', 'right@1.0.0(left@1.1.0)'])
  })
})

describe('moveNodes', () => {
  it('joins a node to the one that has its new id, and its dependents with it', () => {
    const graph = graphOf(builder => {
      const root = addPackage(builder, { name: 'app', version: '0.0.0', workspacePath: '' })
      const old = addPackage(builder, { name: 'host', version: '1.0.0' })
      const next = addPackage(builder, { name: 'host', version: '1.1.0' })
      const kitOld = addPackage(builder, { name: 'kit', version: '1.0.0', peerContext: [old] })
      const kitNext = addPackage(builder, { name: 'kit', version: '1.0.0', peerContext: [next] })
      addEdge(builder, kitOld, old, 'peer')
      addEdge(builder, kitNext, next, 'peer')
      addEdge(builder, root, kitOld, 'dep', '^1.0.0')
      addEdge(builder, root, kitNext, 'dev', '^1.0.0')
    })
    const result = move(graph, 'host@1.0.0', '1.1.0')
    expect(idsOf(result)).toEqual(['app@0.0.0', 'host@1.1.0', 'kit@1.0.0(host@1.1.0)'])
    expect(result.out('app@0.0.0').map(edge => `${edge.kind} ${edge.dst}`).sort())
      .toEqual(['dep kit@1.0.0(host@1.1.0)', 'dev kit@1.0.0(host@1.1.0)'])
  })
})

describe('peersDropped', () => {
  // kit declares host; wrap has it in its id only for kit's sake.
  const graph = graphOf(builder => {
    const host = addPackage(builder, { name: 'host', version: '1.0.0' })
    const member = addPackage(builder, { name: 'packages/member', version: '0.0.0', workspacePath: 'packages/member' })
    const kit = addPackage(builder, { name: 'kit', version: '1.0.0', peerContext: [host, member] })
    const wrap = addPackage(builder, { name: 'wrap', version: '1.0.0', peerContext: [host] })
    addEdge(builder, kit, host, 'dep')
    addEdge(builder, kit, host, 'peer')
    addEdge(builder, kit, member, 'peer')
    addEdge(builder, wrap, kit, 'dep')
    addEdge(builder, wrap, host, 'peer')
  })
  const kit = [...graph.nodes()].find(node => node.name === 'kit')!
  const none = (): boolean => false

  it('finds nothing while the new version declares the peer', () => {
    expect(peersDropped(graph, kit, name => name === 'host', none)).toEqual(new Map())
  })

  it('drops the peer from the package and from what had it for its sake', () => {
    expect(peersDropped(graph, kit, none, none)).toEqual(new Map([
      [kit.id, new Set(['host@1.0.0'])],
      ['wrap@1.0.0(host@1.0.0)', new Set(['host@1.0.0'])],
    ]))
  })
})
