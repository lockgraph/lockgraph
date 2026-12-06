import { isDeepStrictEqual } from 'node:util'
import type { Graph } from '../../main/ts/graph.ts'
import { rootManifestIdentity } from '../../main/ts/formats/_root-authority.ts'
import type { ConversionContract } from './_matrix.ts'

/** Only an explicitly declared native root boundary may rename placeholder fields. */
export function rootPlaceholderProjection(
  source: Graph,
  destination: Graph,
  rule: ConversionContract['rootIdentity'],
): { valid: boolean; ids: ReadonlyMap<string, string> } {
  const ids = new Map<string, string>()
  if (rule === undefined) return { valid: true, ids }
  const roots = [...source.nodes()].filter(node => node.workspacePath === '')
  if (roots.length === 0) return { valid: true, ids }
  const targets = [...destination.nodes()].filter(node => node.workspacePath === '')
  if (roots.length !== 1 || targets.length !== 1) return { valid: false, ids }
  const root = roots[0]!
  const target = targets[0]!
  const expected = rootManifestIdentity(source, root)
  const actual = rootManifestIdentity(destination, target)
  if ((expected.name !== undefined && expected.name !== actual.name)
    || (expected.version !== undefined && expected.version !== actual.version)) {
    return { valid: false, ids }
  }
  const { id: _sourceId, name: _sourceName, version: _sourceVersion, ...sourceFields } = root
  const { id: _targetId, name: _targetName, version: _targetVersion, ...targetFields } = target
  if (!isDeepStrictEqual(sourceFields, targetFields)) return { valid: false, ids }
  // A real identity is never an alias: arbitrary rekeys with unchanged real
  // name/version still fail the ordinary id-based comparison.
  if (expected.name === undefined || expected.version === undefined
    || expected.name !== root.name || expected.version !== root.version) {
    ids.set(root.id, target.id)
  }
  return { valid: true, ids }
}
