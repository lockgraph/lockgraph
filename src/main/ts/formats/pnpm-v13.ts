// pnpm-v13 adapter — pnpm `pnpm-lock.yaml` lockfileVersion 13.0.
//
// The file is JSON with trailing commas and holds the same lock as v9 in fewer words.
// `_pnpm-v13-document.ts` maps it to the v9 document, and the shared pnpm core does the
// rest under the `v13-projects` profile.

import type { Diagnostic, Graph } from '../graph.ts'
import {
  checkFamily,
  enrichFamily,
  optimizeFamily,
  parseFamily,
  stringifyFamily,
  type PnpmFamilyEnrichOptions,
  type PnpmFamilyOptimizeOptions,
  type PnpmFamilyParseOptions,
  type PnpmFamilyStringifyOptions,
  type PnpmLayoutProfile,
  type PnpmManifest,
  type PnpmSettings,
} from './_pnpm-flat-core.ts'

const CONFIG: PnpmLayoutProfile = { profile: 'v13-projects' }

export type PnpmV13ParseOptions = PnpmFamilyParseOptions
export type PnpmV13StringifyOptions = PnpmFamilyStringifyOptions
export type PnpmV13EnrichOptions = PnpmFamilyEnrichOptions
export type PnpmV13OptimizeOptions = PnpmFamilyOptimizeOptions

export type PnpmV13Manifest = PnpmManifest
export type PnpmV13Settings = PnpmSettings

export function check(input: string): boolean {
  return checkFamily(input, CONFIG)
}

export function parse(input: string, options: PnpmV13ParseOptions = {}): Graph {
  return parseFamily(input, options, CONFIG)
}

export function stringify(graph: Graph, options: PnpmV13StringifyOptions = {}): string {
  return stringifyFamily(graph, CONFIG, options)
}

export function enrich(
  graph: Graph,
  options: PnpmV13EnrichOptions = {},
): { graph: Graph; diagnostics: Diagnostic[] } {
  return enrichFamily(graph, CONFIG, options)
}

export function optimize(
  graph: Graph,
  options: PnpmV13OptimizeOptions = {},
): { graph: Graph; diagnostics: Diagnostic[] } {
  return optimizeFamily(graph, CONFIG, options)
}
