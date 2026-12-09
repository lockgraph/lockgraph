import { describe, expect, it } from 'vitest'
import { newBuilder, serializeNodeId, type Graph } from '../../main/ts/graph.ts'
import {
  keysDependenciesByName,
  nameCollisionDiagnostics,
  oneEdgePerName,
} from '../../main/ts/formats/_one-edge-per-name.ts'
import { LockfileError, parse, stringify } from '../../main/ts/index.ts'
import { publicGraph } from '../../main/ts/api/public/graph.ts'

// root -> minimist@1.2.0 (dep), minimist@0.0.8 (dev), left-pad@1.3.0 (dep and optional)
function collidingGraph(): Graph {
  const b = newBuilder()
  const root = serializeNodeId('app', '1.0.0', [])
  b.addNode({ id: root, name: 'app', version: '1.0.0', peerContext: [], workspacePath: '' })
  for (const [name, version] of [['minimist', '1.2.0'], ['minimist', '0.0.8'], ['left-pad', '1.3.0']] as const) {
    b.addNode({ id: serializeNodeId(name, version, []), name, version, peerContext: [] })
  }
  b.addEdge(root, 'minimist@1.2.0', 'dep', { range: '^1.2.0' })
  b.addEdge(root, 'minimist@0.0.8', 'dev', { range: '0.0.8' })
  b.addEdge(root, 'left-pad@1.3.0', 'dep', { range: '^1.3.0' })
  b.addEdge(root, 'left-pad@1.3.0', 'optional', { range: '^1.3.0' })
  return b.seal()
}

describe('oneEdgePerName', () => {
  it('keeps the edge whose kind ranks first and drops the other package under that name', () => {
    const graph = collidingGraph()
    const kept = oneEdgePerName(graph, graph.out('app@1.0.0'))
    expect(kept.map(edge => `${edge.kind} ${edge.dst}`).sort()).toEqual([
      'dep left-pad@1.3.0',
      'dep minimist@1.2.0',
      'optional left-pad@1.3.0',
    ])
  })

  it('breaks a tie within one kind by destination id', () => {
    const b = newBuilder()
    b.addNode({ id: 'app@1.0.0', name: 'app', version: '1.0.0', peerContext: [], workspacePath: '' })
    b.addNode({ id: 'minimist@1.2.0', name: 'minimist', version: '1.2.0', peerContext: [] })
    b.addNode({ id: 'minimist@0.0.8', name: 'minimist', version: '0.0.8', peerContext: [] })
    b.addEdge('app@1.0.0', 'minimist@1.2.0', 'dep', { range: '^1.2.0' })
    b.addEdge('app@1.0.0', 'minimist@0.0.8', 'dep', { range: '0.0.8' })
    const graph = b.seal()
    expect(oneEdgePerName(graph, graph.out('app@1.0.0')).map(edge => edge.dst)).toEqual(['minimist@0.0.8'])
  })

  it('leaves an edge to a workspace member out of the rule', () => {
    // pnpm names a member node by its directory: a member in `lodash/` is node
    // `lodash@0.0.0`, while the importer writes it under its own slot `my-lodash`.
    const b = newBuilder()
    b.addNode({ id: 'app@1.0.0', name: 'app', version: '1.0.0', peerContext: [], workspacePath: '' })
    b.addNode({ id: 'lodash@0.0.0', name: 'lodash', version: '0.0.0', peerContext: [], workspacePath: 'lodash' })
    b.addNode({ id: 'lodash@4.17.21', name: 'lodash', version: '4.17.21', peerContext: [] })
    b.addEdge('app@1.0.0', 'lodash@4.17.21', 'dep', { range: '^4.17.21' })
    b.addEdge('app@1.0.0', 'lodash@0.0.0', 'dep', { range: 'workspace:*' })
    const graph = b.seal()
    expect(oneEdgePerName(graph, graph.out('app@1.0.0'))).toHaveLength(2)
    expect(nameCollisionDiagnostics(graph, 'pnpm-v9')).toEqual([])
  })

  it('returns a graph without collisions unchanged', () => {
    const b = newBuilder()
    b.addNode({ id: 'app@1.0.0', name: 'app', version: '1.0.0', peerContext: [], workspacePath: '' })
    b.addNode({ id: 'react@18.0.0', name: 'react', version: '18.0.0', peerContext: [] })
    b.addEdge('app@1.0.0', 'react@18.0.0', 'dev', { range: '^18.0.0' })
    b.addEdge('app@1.0.0', 'react@18.0.0', 'peer', { range: '^18.0.0' })
    const graph = b.seal()
    expect(oneEdgePerName(graph, graph.out('app@1.0.0'))).toEqual(graph.out('app@1.0.0'))
  })
})

describe('nameCollisionDiagnostics', () => {
  it('names each dropped edge once, with the kept package', () => {
    expect(nameCollisionDiagnostics(collidingGraph(), 'pnpm-v9')).toEqual([
      expect.objectContaining({
        code: 'RECIPE_FEATURE_DROPPED',
        subject: { src: 'app@1.0.0', dst: 'minimist@0.0.8', kind: 'dev' },
        data: { feature: 'dependency-name-collision', name: 'minimist', kept: 'minimist@1.2.0', dropped: 'minimist@0.0.8' },
      }),
    ])
  })
})

describe('keysDependenciesByName', () => {
  it('holds for every name-keyed family and not for npm, Deno or lockgraph', () => {
    expect(['yarn-classic', 'yarn-berry-v4', 'yarn-berry-v10', 'pnpm-v5', 'pnpm-v9', 'bun-text', 'bun-text-v2']
      .every(format => keysDependenciesByName(format as never))).toBe(true)
    expect(['npm-1', 'npm-3', 'deno-v5', 'lockgraph'].some(format => keysDependenciesByName(format as never))).toBe(false)
  })
})

describe('emitters', () => {
  it('replays a pnpm lock whose workspace directory shares a dependency name byte-identically', () => {
    const lock = `lockfileVersion: '9.0'

settings:
  autoInstallPeers: true
  excludeLinksFromLockfile: false

importers:

  .:
    dependencies:
      lodash:
        specifier: ^4.17.21
        version: 4.17.21
      my-lodash:
        specifier: workspace:*
        version: link:lodash

  lodash: {}

packages:

  lodash@4.17.21:
    resolution: {integrity: sha512-v2kDEe57lecTulaDIuNTPy3Ry4gLGJ6Z1O3vE1krgXZNrsQ+LFTGHVxVjcXPs17LhbZVGedAJv8XZ1tvj5FvSg==}

snapshots:

  lodash@4.17.21: {}
`
    expect(stringify(parse(lock, 'pnpm-v9'), 'pnpm-v9')).toBe(lock)
  })

  it('does not flag a kept yarn-berry dependency optional because a dropped edge was', () => {
    const b = newBuilder()
    b.addNode({ id: 'app@1.0.0', name: 'app', version: '1.0.0', peerContext: [], workspacePath: '' })
    for (const [name, version] of [['mkdirp', '0.5.1'], ['minimist', '1.2.0'], ['minimist', '2.0.0']] as const) {
      b.addNode({ id: `${name}@${version}`, name, version, peerContext: [] })
    }
    b.addEdge('app@1.0.0', 'mkdirp@0.5.1', 'dep', { range: '^0.5.1' })
    b.addEdge('mkdirp@0.5.1', 'minimist@2.0.0', 'dep', { range: '^2.0.0' })
    b.addEdge('mkdirp@0.5.1', 'minimist@1.2.0', 'optional', { range: '^1.2.0' })
    const output = stringify(publicGraph(b.seal()), 'yarn-berry-v8', { strict: false })
    const mkdirp = output.slice(output.indexOf('"mkdirp@npm:'), output.indexOf('\n\n', output.indexOf('"mkdirp@npm:')))
    expect(mkdirp).toContain('minimist: "npm:^2.0.0"')
    expect(mkdirp).not.toContain('dependenciesMeta')
  })

  // A deno root importing two majors of one package, the corpus shape.
  const sri = (fill: string) => `sha512-${Buffer.alloc(64, fill).toString('base64')}`
  const lock = `${JSON.stringify({
    version: '5',
    specifiers: { 'npm:@types/node@18': '18.16.19', 'npm:@types/node@22': '22.14.0' },
    npm: {
      '@types/node@18.16.19': { integrity: sri('a') },
      '@types/node@22.14.0': { integrity: sri('b') },
    },
    workspace: { dependencies: ['npm:@types/node@18', 'npm:@types/node@22'] },
  }, null, 2)}\n`
  const graph = () => parse(lock, 'deno-v5', { registry: 'https://registry.npmjs.org/' })

  it.each(['yarn-classic', 'yarn-berry-v10', 'pnpm-v5', 'pnpm-v6', 'pnpm-v9', 'bun-text', 'bun-text-v2'] as const)(
    '%s keeps @types/node@18, names the dropped edge, and refuses in strict mode',
    target => {
      const dropped: unknown[] = []
      const output = stringify(graph(), target, {
        strict: false,
        onDiagnostic: diagnostic => {
          if (diagnostic.code === 'RECIPE_FEATURE_DROPPED') dropped.push(diagnostic.subject)
        },
      })
      expect(output).not.toMatch(/npm:@types\/node@22"?\s*$/m)
      expect(dropped).toEqual([{ source: '@0.0.0', target: '@types/node@22.14.0', kind: 'dep' }])

      let error: unknown
      try { stringify(graph(), target) } catch (caught) { error = caught }
      expect(error).toBeInstanceOf(LockfileError)
      expect((error as LockfileError).losses?.map(loss => loss.feature)).toContain('dependency-name-collision')
    },
  )
})
