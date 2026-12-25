import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import type { Graph } from '../../main/ts/graph.ts'
import { parse, rebindAdapterState, stringify } from '../../main/ts/formats/bun-text.ts'
import { parse as parseLockgraph, stringify as stringifyLockgraph } from '../../main/ts/formats/lockgraph.ts'
import { replaceVersion } from '../../main/ts/modify/replace-version.ts'
import { workspaceSourceDiscriminator } from '../../main/ts/recipe/resolution.ts'
import type { RegistryAdapter } from '../../main/ts/registry/types.ts'
import { sri } from '../_integrity-fixtures.ts'

const sriOf = (s: string): string => 'sha512-' + createHash('sha512').update(s).digest('base64')
const MS_SRI = sriOf('ms-2.1.3')
const BACKEND_000_SRI = sriOf('registry-backend-0.0.0')
const BACKEND_001_SRI = sriOf('registry-backend-0.0.1')
const WORKSPACE_ID = `backend@0.0.0+src=${workspaceSourceDiscriminator('apps/backend')}`

// A member `backend` with no version (so `backend@0.0.0`), and `frontend`,
// which installs a registry package `backend` of its own.
function lockWith(registryBackend: string, integrity: string): string {
  return JSON.stringify({
    lockfileVersion: 1,
    workspaces: {
      '': { name: 'root' },
      'apps/backend': { name: 'backend', dependencies: { ms: '^2.1.0' } },
      'apps/frontend': { name: 'frontend', version: '0.1.0', dependencies: { backend: '<0.1.0' } },
    },
    packages: {
      backend: ['backend@workspace:apps/backend'],
      frontend: ['frontend@workspace:apps/frontend'],
      'frontend/backend': [`backend@${registryBackend}`, '', {}, integrity],
      ms: ['ms@2.1.3', '', {}, MS_SRI],
    },
  }, null, 2)
}

const versions = {
  '0.0.0': { name: 'backend', version: '0.0.0', integrity: sri(BACKEND_000_SRI) },
  '0.0.1': { name: 'backend', version: '0.0.1', integrity: sri(BACKEND_001_SRI) },
}
const registry: RegistryAdapter = {
  async packument() { return { name: 'backend', distTags: { latest: '0.0.1' }, versions } },
  async resolve(_name, range) { return versions[range as keyof typeof versions] },
}

// Bump the registry `backend`, then carry bun-text's adapter state to the result.
async function bump(input: string, from: string, to: string) {
  const parsed = parse(input)
  const result = await replaceVersion(parsed, { name: 'backend', fromRange: from }, to, { registry })
  return rebindAdapterState(parsed, result.graph)
}

const lockObject = (text: string) => JSON.parse(text.replace(/,(\s*[}\]])/g, '$1'))
const edgesOf = (graph: Graph) => Array.from(graph.nodes())
  .flatMap(node => graph.out(node.id).map(edge => `${node.id} ${edge.kind} ${edge.dst}`))
  .sort()

describe('yieldWorkspaceId', () => {
  it('gives the workspace its +src= id when replaceVersion moves an installed copy onto its id', async () => {
    const input = lockWith('0.0.1', BACKEND_001_SRI)
    const before = parse(input)
    expect(before.getNode('backend@0.0.0')?.workspacePath).toBe('apps/backend')

    const { graph, invalidated } = await bump(input, '0.0.1', '0.0.0')

    // Only the bumped copy's state is gone; the workspace's moved with it.
    expect(invalidated).toEqual(['backend@0.0.1'])
    expect(graph.getNode(WORKSPACE_ID)?.workspacePath).toBe('apps/backend')
    expect(graph.out(WORKSPACE_ID).map(edge => `${edge.kind} ${edge.dst}`)).toEqual(['dep ms@2.1.3'])
    expect(graph.getNode('backend@0.0.0')?.workspacePath).toBeUndefined()
    expect(graph.tarballOf('backend@0.0.0')?.integrity).toEqual(sri(BACKEND_000_SRI))
    expect(graph.out('frontend@0.1.0').map(edge => edge.dst)).toEqual(['backend@0.0.0'])

    // Only the bumped package changes in the lock, and it stays under its consumer.
    const output = stringify(graph)
    const expected = lockObject(input)
    expected.packages['frontend/backend'] = ['backend@0.0.0', '', {}, BACKEND_000_SRI]
    expect(lockObject(output)).toEqual(expected)

    const reparsed = parse(output)
    expect(Array.from(reparsed.nodes(), node => node.id).sort())
      .toEqual(Array.from(graph.nodes(), node => node.id).sort())
    expect(edgesOf(reparsed)).toEqual(edgesOf(graph))
  })
})

describe('reclaimWorkspaceId', () => {
  it('gives the workspace its bare id back when replaceVersion moves the installed copy away', async () => {
    const input = lockWith('0.0.0', BACKEND_000_SRI)
    const before = parse(input)
    expect(before.getNode(WORKSPACE_ID)?.workspacePath).toBe('apps/backend')

    const { graph, invalidated } = await bump(input, '0.0.0', '0.0.1')

    // The copy that left `backend@0.0.0` loses its state; the workspace keeps its own.
    expect(invalidated).toEqual(['backend@0.0.0'])
    expect(graph.getNode(WORKSPACE_ID)).toBeUndefined()
    expect(graph.getNode('backend@0.0.0')?.workspacePath).toBe('apps/backend')
    expect(graph.out('backend@0.0.0').map(edge => `${edge.kind} ${edge.dst}`)).toEqual(['dep ms@2.1.3'])
    expect(graph.tarballOf('backend@0.0.1')?.integrity).toEqual(sri(BACKEND_001_SRI))
    expect(graph.out('frontend@0.1.0').map(edge => edge.dst)).toEqual(['backend@0.0.1'])

    const output = stringify(graph)
    const expected = lockObject(input)
    expected.packages['frontend/backend'] = ['backend@0.0.1', '', {}, BACKEND_001_SRI]
    expect(lockObject(output)).toEqual(expected)

    const reparsed = parse(output)
    expect(Array.from(reparsed.nodes(), node => node.id).sort())
      .toEqual(Array.from(graph.nodes(), node => node.id).sort())
    expect(edgesOf(reparsed)).toEqual(edgesOf(graph))
  })

  it('leaves the +src= id while another installed copy still holds the bare id', async () => {
    // Two registry copies, one under each consumer: moving one keeps the collision.
    const input = JSON.stringify({
      lockfileVersion: 1,
      workspaces: {
        '': { name: 'root' },
        'apps/backend': { name: 'backend' },
        'apps/frontend': { name: 'frontend', version: '0.1.0', dependencies: { backend: '<0.1.0' } },
        'apps/admin': { name: 'admin', version: '0.1.0', dependencies: { backend: '<0.1.0' } },
      },
      packages: {
        admin: ['admin@workspace:apps/admin'],
        'admin/backend': ['backend@0.0.0', '', {}, BACKEND_000_SRI],
        backend: ['backend@workspace:apps/backend'],
        frontend: ['frontend@workspace:apps/frontend'],
        'frontend/backend': ['backend@0.0.1', '', {}, BACKEND_001_SRI],
      },
    }, null, 2)
    expect(parse(input).getNode(WORKSPACE_ID)?.workspacePath).toBe('apps/backend')

    const { graph } = await bump(input, '0.0.1', '0.0.0')

    expect(graph.getNode(WORKSPACE_ID)?.workspacePath).toBe('apps/backend')
    expect(graph.getNode('backend@0.0.0')?.workspacePath).toBeUndefined()
    expect(graph.getNode('backend@0.0.1')).toBeUndefined()
  })
})

describe('lockgraph round trip', () => {
  it('keeps the +src= workspace and its installed copy through lockgraph', () => {
    const graph = parse(lockWith('0.0.0', BACKEND_000_SRI))
    const text = stringifyLockgraph(graph)
    expect(text).toContain(`src=${workspaceSourceDiscriminator('apps/backend')}`)

    const back = parseLockgraph(text)
    expect(Array.from(back.nodes(), node => node.id).sort())
      .toEqual(Array.from(graph.nodes(), node => node.id).sort())
    expect(edgesOf(back)).toEqual(edgesOf(graph))
    expect(back.getNode(WORKSPACE_ID)?.workspacePath).toBe('apps/backend')
    expect(back.tarballOf('backend@0.0.0')?.integrity).toEqual(sri(BACKEND_000_SRI))

    // Written back as bun-text, the workspace and the copy under its consumer
    // both return, and the reparse gives the same NodeIds.
    const bun = stringify(back)
    expect(lockObject(bun).packages['frontend/backend']).toEqual(['backend@0.0.0', '', {}, BACKEND_000_SRI])
    expect(lockObject(bun).packages.backend).toEqual(['backend@workspace:apps/backend'])
    expect(edgesOf(parse(bun))).toEqual(edgesOf(graph))
  })
})
