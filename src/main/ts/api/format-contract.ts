import type {
  Diagnostic,
  Graph,
  Manifest,
  OverrideConstraint,
} from '../graph.ts'
import type { ObserveOptions, OperationSources } from './operation.ts'
import { LockfileError } from './errors.ts'

export type FormatId =
  | 'yarn-berry-v4'
  | 'yarn-berry-v5'
  | 'yarn-berry-v6'
  | 'yarn-berry-v7'
  | 'yarn-berry-v8'
  | 'yarn-berry-v9'
  | 'yarn-berry-v10'
  | 'yarn-classic'
  | 'npm-1'
  | 'npm-2'
  | 'npm-3'
  | 'npm-4'
  | 'pnpm-v5'
  | 'pnpm-v6'
  | 'pnpm-v9'
  | 'pnpm-v13'
  | 'bun-text'
  | 'bun-text-v2'
  | 'deno-v2'
  | 'deno-v3'
  | 'deno-v4'
  | 'deno-v5'
  | 'lockgraph'

export type DenoFormatId = Extract<FormatId, `deno-v${string}`>
export type YarnBerryFormatId = Extract<FormatId, `yarn-berry-v${string}`>
/** Both bun lockfile generations. `bun-text` is generation 1 — it keeps its
 *  published name rather than being renamed to `bun-text-v1`. */
export type BunTextFormatId = Extract<FormatId, 'bun-text' | 'bun-text-v2'>

// A caller that swaps two string arguments passes lockfile text where a format id
// belongs. The message quotes the value only when it could be an id, so the text
// of a lock, which may carry registry credentials, never lands in an error.
export function unknownFormatError(value: unknown): LockfileError {
  const shown = typeof value === 'string'
    ? /^[\w.-]{1,64}$/.test(value) ? JSON.stringify(value) : `(a string of ${value.length} characters, not a format id)`
    : `(${value === null ? 'null' : typeof value})`
  return new LockfileError({ code: 'FORMAT_MISMATCH', message: `unknown format id ${shown}` })
}

export function isBunTextFormat(format: string): format is BunTextFormatId {
  return format === 'bun-text' || format === 'bun-text-v2'
}

export function isDenoFormat(format: string): format is DenoFormatId {
  return format === 'deno-v2'
    || format === 'deno-v3'
    || format === 'deno-v4'
    || format === 'deno-v5'
}

export interface ParseOptions extends ObserveOptions {
  /** Discovery start for project-relative lock semantics. */
  cwd?: string
  /** Explicit registry authority for npm-class entries with no lock-borne URL. */
  registry?: string
  /** Structured policy authority; manifests belong to graph operations. */
  sources?: Pick<OperationSources, 'policy'>
  /**
   * Filesystem root for adapter parse hooks that read out-of-lockfile
   * sources (yarn-berry / pnpm v6 / pnpm v9 / npm-4 patch byte hashing per
   * ). Adapters without out-of-lockfile reads ignore it.
   */
  workspaceRoot?: string
  /**
   * Declared manifests keyed by workspace path. Supplies override
   * declarations + workspace context the lockfile alone cannot carry.
   */
  manifests?: Record<string, Manifest>
  /** @internal Discovery is already resolved for conversion and output probes. */
  discoverRootManifest?: boolean
  /**
   * @internal `manifests` came from root discovery under `cwd`, not from the caller.
   * Discovery reads only the root package.json: it supplies the root's identity and
   * its own override declarations, never liveness authority over the lock.
   */
  manifestsDiscovered?: boolean
  /**
   * Canonical declared-override context for descriptor binding. This is the
   * direct counterpart to manifest capture and is also used by internal output
   * probes, where the emitted lock must be reparsed under the same policy that
   * governed the source graph.
   */
  overrides?: OverrideConstraint[]
  onDiagnostic?: (diagnostic: Diagnostic) => void
}

export interface StringifyOptions extends ObserveOptions {
  strict?: boolean
  lineEnding?: 'lf' | 'crlf'
  sources?: Pick<OperationSources, 'policy'>
  cacheKey?: string
  /**
   * Caller-supplied canonical override constraints. Each adapter
   * projects them to its native form (pnpm `overrides:` / npm
   * `packages[""].overrides`); yarn-berry emits a loss diagnostic.
   */
  overrides?: OverrideConstraint[]
  onDiagnostic?: (diagnostic: Diagnostic) => void
}

export interface FormatAdapterContract<ParseContext, StringifyContext> {
  readonly check: (input: string) => boolean
  readonly parse: (input: string, context: ParseContext) => Graph
  readonly stringify: (graph: Graph, context: StringifyContext) => string
}
