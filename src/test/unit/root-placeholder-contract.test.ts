import { describe, expect, it } from 'vitest'
import { parse, stringify } from '../../main/ts/api/format-api.ts'
import { assertConversionContract } from '../interop/_assert.ts'
import { convert, parseFormat } from '../interop/_dispatch.ts'
import { fixtureLockfile } from '../interop/_fixtures.ts'
import { graphSubset } from '../interop/_graph-features.ts'
import { CONTRACTS, type ConversionContract } from '../interop/_matrix.ts'
import { rootPlaceholderProjection } from '../interop/_root-placeholders.ts'

// Keep the former Berry contract/fixture coverage, now as direct comparisons
// with NO alias rule. Retiring a projection must not retire its assertions.
const affected = CONTRACTS.filter(contract => contract.rootIdentity !== undefined || (
  contract.unsupportedReason === undefined && contract.from.startsWith('yarn-berry-')
  && (contract.to.startsWith('npm-') || contract.to.startsWith('bun-text'))
))
const cases = affected.flatMap(contract => (contract.fixtureSubset ?? []).map(fixture => ({ contract, fixture })))
const sourceFormat = 'yarn-berry-v9'
const targetFormat = 'npm-3'
const contract: ConversionContract = {
  ...CONTRACTS.find(item => item.from === sourceFormat && item.to === targetFormat)!,
  // Exercise the remaining placeholder validator's negatives explicitly,
  // without reintroducing it into converged Berry matrix contracts.
  rootIdentity: 'format-native-placeholders',
  preserved: ['nodes', 'edges', 'edge-kinds', 'tarballs', 'workspace-membership'],
  lost: [], added: [], passthrough: [], reentrancy: 'asymmetric',
}
const simple = () => convert({ from: sourceFormat, to: targetFormat, source: fixtureLockfile('simple', sourceFormat) })
const assertPair = (source: ReturnType<typeof parse>, destination: ReturnType<typeof parse>) => {
  assertConversionContract(contract, { graphSource: source, graphDestination: destination, diagnostics: [], mode: 'naive' })
}

describe('interop: explicit root placeholder contract', () => {
  // Covers every contract/fixture used by the fourteen formerly failing files,
  // plus the mirrored Bun generation and remaining declared fixtures.
  it.each(cases)('$contract.from -> $contract.to / $fixture compares roots under only the declared boundary', ({ contract, fixture }) => {
    const result = convert({ from: contract.from, to: contract.to, source: fixtureLockfile(fixture, contract.from) })
    const projection = rootPlaceholderProjection(result.sourceGraph, result.destinationGraph, contract.rootIdentity)
    expect(projection.valid).toBe(true)
    for (const [sourceId, destinationId] of projection.ids) {
      const source = result.sourceGraph.getNode(sourceId)!
      const destination = result.destinationGraph.getNode(destinationId)!
      expect(source.workspacePath).toBe('')
      expect(destination.workspacePath).toBe('')
      const { id: _sourceId, name, version, ...sourceFields } = source
      const { id: _destinationId, name: actualName, version: actualVersion, ...destinationFields } = destination
      expect(destinationFields).toEqual(sourceFields)
      if (name !== '.' && name !== '' && name !== 'root-workspace-0b6124') expect(actualName).toBe(name)
      if (version !== '0.0.0' && version !== '0.0.0-use.local') expect(actualVersion).toBe(version)
    }
    // All existing non-root feature comparisons still run. Converged Berry
    // roots use zero substitutions; only the declared pnpm boundary may rekey.
    expect(graphSubset(result.sourceGraph, result.destinationGraph, contract.preserved, contract.rootIdentity)).toBe(true)
  })

  it('Berry roots compare directly without a root exception', () => {
    const result = simple()
    expect(graphSubset(result.sourceGraph, result.destinationGraph, ['nodes'])).toBe(true)
    expect(CONTRACTS.filter(item => item.from.startsWith('yarn-berry-')).every(item => item.rootIdentity === undefined)).toBe(true)
    expect(() => assertPair(result.sourceGraph, result.destinationGraph)).not.toThrow()
  })

  it('still FAILS the matrix when a real recorded root name changes', () => {
    const result = simple()
    const wrong = parseFormat(targetFormat, result.lockfile.replaceAll('case-simple', 'wrong-real-root'))
    expect(() => assertPair(result.sourceGraph, wrong)).toThrow('real identity')
  })

  it('still FAILS when an explicitly supplied real 0.0.0 version changes', () => {
    const source = parse("lockfileVersion: '9.0'\nimporters:\n  .: {}\n", 'pnpm-v9', {
      manifests: { '': { name: 'real-root', version: '0.0.0' } },
    })
    const output = stringify(source, targetFormat)
    expect(() => assertPair(source, parse(output, targetFormat))).not.toThrow()
    const lock = JSON.parse(output)
    lock.version = '1.2.3'
    lock.packages[''].version = '1.2.3'
    expect(() => assertPair(source, parse(JSON.stringify(lock), targetFormat))).toThrow('real identity')
  })

  it('still FAILS on a non-root identity change', () => {
    const result = simple()
    const lock = JSON.parse(result.lockfile)
    lock.packages['node_modules/ms'].version = '3.0.0'
    expect(() => assertPair(result.sourceGraph, parseFormat(targetFormat, JSON.stringify(lock)))).toThrow('undeclared loss')
  })

  it('still FAILS on a missing root edge', () => {
    const result = simple()
    const lock = JSON.parse(result.lockfile)
    delete lock.packages[''].dependencies.ms
    expect(() => assertPair(result.sourceGraph, parseFormat(targetFormat, JSON.stringify(lock)))).toThrow('edges')
  })

  it('still FAILS on non-root payload damage', () => {
    const result = simple()
    const destination = result.destinationGraph.mutate(mutation => mutation.setTarball(
      { name: 'ms', version: '2.1.3' }, { ...result.destinationGraph.tarballOf('ms@2.1.3'), license: 'damaged' },
    )).graph
    expect(() => assertPair(result.sourceGraph, destination)).toThrow('tarballs')
  })

  it('still FAILS when the root workspace marker changes', () => {
    const result = simple()
    const root = [...result.destinationGraph.nodes()].find(node => node.workspacePath === '')!
    const destination = result.destinationGraph.mutate(mutation => mutation.replaceNode(root.id, { ...root, workspacePath: 'not-root' })).graph
    expect(() => assertPair(result.sourceGraph, destination)).toThrow('non-placeholder root field')
  })
})
