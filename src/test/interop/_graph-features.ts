import { isDeepStrictEqual } from 'node:util'
import type { Graph, TarballPayload } from '../../main/ts/graph.ts'
import { rawConditionsScalarOfNode } from '../../main/ts/formats/_yarn-berry-core.ts'
import { integrityEquivalent } from '../../main/ts/recipe/integrity.ts'
import type { ConversionContract, PreservedFeature } from './_matrix.ts'
import { rootPlaceholderProjection } from './_root-placeholders.ts'

function stripVolatile(payload: TarballPayload | undefined): TarballPayload | undefined {
  if (payload === undefined) return undefined
  // resolution is host-attribution (diverges by adapter), and
  // integrity is origin-scoped (compared by the dedicated origin-aware
  // `integrity` feature). Exclude BOTH from the structural payload deep-equal so
  // `tarballs` keeps verifying engines/os/cpu/license/bin/bundledDeps fidelity
  // even across a cross-origin-class conversion that legitimately drops integrity.
  // `berryChecksumCacheKey` is the yarn-berry `checksum:` cacheKey prefix — a
  // format-scoped companion of the berry-zip integrity, so it legitimately
  // diverges (v4 `2` ↔ v8 `10c0`) or vanishes (berry → npm) across conversions;
  // exclude it for the same reason as integrity. `nativeResolution` is the
  // PM-native verbatim sidecar — host-attribution that diverges by
  // adapter (berry locator vs yarn-classic URL vs pnpm tarball URL), so exclude
  // it for the same reason as `resolution`. `berryChecksumBareCacheKey` is the
  // same companion for a bare checksum (the source lock's `__metadata.cacheKey`).
  const {
    resolution: _resolution,
    integrity: _integrity,
    berryChecksumCacheKey: _ck,
    berryChecksumBareCacheKey: _bareCk,
    nativeResolution: _native,
    ...rest
  } = payload
  return rest
}

// Features observed on a graph for contract diagnostics. Includes PreservedFeature
// (returnable by graphSubset) plus the runtime-only flags the observation lens uses
// (`patch`, `virtual`, `workspace-metadata`, `sentinel`, `sentinel-collapsed`,
// `multi-spec-collapsed`).
export type GraphFeature =
  | PreservedFeature
  | 'patch'
  | 'virtual'
  | 'workspace-metadata'
  | 'sentinel'
  | 'sentinel-collapsed'
  | 'multi-spec-collapsed'

export function featurePresence(graph: Graph, feature: GraphFeature): boolean {
  switch (feature) {
    case 'nodes':
      return Array.from(graph.nodes()).length > 0
    case 'edges':
    case 'edge-kinds':
      return Array.from(graph.nodes(), node => graph.out(node.id).length).some(count => count > 0)
    case 'integrity':
      return Array.from(graph.nodes()).some(node => graph.tarballOf(node.id)?.integrity !== undefined)
    case 'resolved-url':
      return Array.from(graph.nodes()).some(node => graph.tarballOf(node.id)?.nativeResolution !== undefined)
    case 'tarballs':
      return Array.from(graph.tarballs()).length > 0
    case 'workspace-membership':
      return Array.from(graph.nodes()).some(node => node.workspacePath !== undefined)
    case 'patch-slots':
    case 'patch':
      return Array.from(graph.nodes()).some(node => node.patch !== undefined)
    case 'peer-virt':
      return Array.from(graph.nodes()).some(node => node.peerContext.length > 0)
    case 'conditions':
      return Array.from(graph.nodes()).some(node => rawConditionsScalarOfNode(graph, node.id) !== undefined)
    case 'virtual':
      return Array.from(graph.nodes()).some(node => node.id.includes('('))
    case 'workspace-metadata':
      return Array.from(graph.nodes()).some(node => node.workspacePath !== undefined)
        || Array.from(graph.nodes()).some(node =>
          graph.out(node.id).some(edge => edge.attrs?.workspace === true),
        )
    case 'sentinel':
    case 'sentinel-collapsed':
      return Array.from(graph.nodes()).some(node => node.patch?.startsWith('unresolved-') === true)
    case 'multi-spec-collapsed':
      // Graph-side signal: a node with multiple incoming edges carrying
      // distinct ranges. Classic multi-spec entry keys ("foo@^1, foo@^2") with
      // no parent references are not observable on the graph; lockfile-text
      // detection in `_observe.ts` covers the source-text route.
      return Array.from(graph.nodes()).some(node => {
        const ranges = new Set<string>()
        for (const edge of graph.in(node.id)) {
          if (edge.kind !== 'dep' && edge.kind !== 'optional') continue
          const range = edge.attrs?.range
          if (typeof range === 'string') ranges.add(range)
        }
        return ranges.size > 1
      })
    default:
      throw new Error(`featurePresence: unknown feature '${feature satisfies never}'`)
  }
}

export function graphSubset(
  needle: Graph,
  haystack: Graph,
  features: readonly PreservedFeature[],
  rootIdentity?: ConversionContract['rootIdentity'],
): boolean {
  const rootProjection = rootPlaceholderProjection(needle, haystack, rootIdentity)
  if (!rootProjection.valid) return false
  const targetId = (id: string): string => rootProjection.ids.get(id) ?? id
  const haystackTarballs = new Map(Array.from(haystack.tarballs()))

  for (const feature of features) {
    switch (feature) {
      case 'nodes':
        for (const node of needle.nodes()) {
          if (haystack.getNode(targetId(node.id)) === undefined) return false
        }
        break
      case 'edges':
        for (const node of needle.nodes()) {
          for (const edge of needle.out(node.id)) {
            const found = haystack.out(targetId(edge.src)).some(candidate =>
              candidate.dst === targetId(edge.dst) && candidate.kind === edge.kind,
            )
            if (!found) return false
          }
        }
        break
      case 'edge-kinds':
        for (const node of needle.nodes()) {
          for (const edge of needle.out(node.id)) {
            const found = haystack.out(targetId(edge.src)).some(candidate =>
              candidate.dst === targetId(edge.dst) && candidate.kind === edge.kind,
            )
            if (!found) return false
          }
        }
        break
      case 'integrity':
        // origin-aware multiset comparison. Within an origin class
        // (tarball-scoped vs berry-zip) the digests must match exactly; a
        // fabricated berry checksum (a tarball sha512 mislabelled berry-zip) is
        // NOT equivalent. Cross-origin-class conversions (SRI-family ↔ berry)
        // legitimately cannot carry the source's digest and are excluded from
        // the `integrity` feature by the matrix, not silently accepted here.
        for (const node of needle.nodes()) {
          const actual = needle.tarballOf(node.id)?.integrity
          if (actual === undefined) continue
          const found = haystack.tarballOf(targetId(node.id))?.integrity
          if (found === undefined || !integrityEquivalent(actual, found)) return false
        }
        break
      case 'resolved-url':
        // PM-native `nativeResolution` is sidecar attribution
        // (yarn-berry locator vs yarn-classic URL vs pnpm tarball URL, all
        // shape-different by design). Preservation across formats is at the
        // canonical level: both source and destination must carry resolution
        // information of the SAME canonical type (the URL host is attribution
        // and may diverge per stringify-table convention).
        for (const node of needle.nodes()) {
          const needleHasNative = needle.tarballOf(node.id)?.nativeResolution !== undefined
          const needleCanonical = needle.tarballOf(node.id)?.resolution
          if (!needleHasNative && needleCanonical === undefined) continue
          const haystackHasNative = haystack.tarballOf(targetId(node.id))?.nativeResolution !== undefined
          const haystackCanonical = haystack.tarballOf(targetId(node.id))?.resolution
          if (!haystackHasNative && haystackCanonical === undefined) return false
          if (needleCanonical !== undefined && haystackCanonical !== undefined
            && needleCanonical.type !== haystackCanonical.type) {
            return false
          }
        }
        break
      case 'tarballs':
        for (const [key, payload] of needle.tarballs()) {
          // canonical resolution URL is attribution per
          // hosting host (identity drops host for `(name, version)` tuple).
          // Different source/target adapters produce different canonical
          // URLs by convention (e.g. yarn-berry uses npmjs default, yarn-
          // classic emits yarnpkg.com); excluding `resolution` from the
          // tarball-preservation comparator avoids that attribution divergence.
          if (!isDeepStrictEqual(stripVolatile(haystackTarballs.get(key)), stripVolatile(payload))) return false
        }
        break
      case 'workspace-membership':
        for (const node of needle.nodes()) {
          if (node.workspacePath !== undefined && haystack.getNode(targetId(node.id))?.workspacePath !== node.workspacePath) {
            return false
          }
        }
        break
      case 'patch-slots':
        for (const node of needle.nodes()) {
          if (node.patch !== undefined && haystack.getNode(targetId(node.id))?.patch !== node.patch) return false
        }
        break
      case 'peer-virt':
        for (const node of needle.nodes()) {
          if (node.peerContext.length > 0 && !isDeepStrictEqual(haystack.getNode(targetId(node.id))?.peerContext ?? [], node.peerContext)) {
            return false
          }
        }
        break
      case 'conditions':
        for (const node of needle.nodes()) {
          const actual = rawConditionsScalarOfNode(needle, node.id)
          if (actual !== undefined && !isDeepStrictEqual(rawConditionsScalarOfNode(haystack, targetId(node.id)), actual)) {
            return false
          }
        }
        break
      default:
        throw new Error(`graphSubset: unknown PreservedFeature '${feature satisfies never}'`)
    }
  }

  return true
}
