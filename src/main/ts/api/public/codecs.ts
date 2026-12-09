import type { Graph as InternalGraph, Manifest as InternalManifest } from '../../graph.ts'
import { targetRequestOf } from '../../completeness/targets.ts'
import type { TargetInput } from './assessment.ts'
import { internalObserver } from './diagnostics.ts'
import {
  internalGraph,
  publicGraph,
  type Graph,
} from './graph.ts'
import { normalizeProjectManifest } from '../../convert/input.ts'
import type { ObserveOptions, OperationSources } from './operation.ts'
import { internalPmConfig } from './assessment.ts'
import { rethrowPublic } from './errors.ts'
import type {
  FormatId,
  ParseOptions as InternalParseOptions,
  StringifyOptions as InternalStringifyOptions,
} from '../format-contract.ts'
import {
  check as checkInternal,
  detect as detectInternal,
  isFormatId,
  parse as parseInternal,
  stringify as stringifyInternal,
} from '../format-api.ts'

/** Public parse policy; adapter-only context stays internal. */
export interface ParseOptions extends ObserveOptions {
  readonly cwd?: string
  readonly registry?: string
  readonly sources?: Pick<OperationSources, 'policy'>
  /** package.json objects keyed by exact graph workspace path (`''` for root). */
  readonly manifests?: Readonly<Record<string, object>>
}

/** Public stringify policy; target-specific spelling lives on TargetInput. */
export interface StringifyOptions extends ObserveOptions {
  readonly strict?: boolean
  readonly lineEnding?: 'lf' | 'crlf'
  readonly sources?: Pick<OperationSources, 'policy'>
}

/**
 * Identifies a lockfile's format from its text.
 * Returns `undefined` when no format matches; never throws.
 *
 * @see https://github.com/lockgraph/lockgraph/blob/master/docs/arch/API.md#detect
 */
export function detect(input: string): FormatId | undefined {
  return detectInternal(input)
}

/**
 * Tests whether a lockfile's text is the given format.
 *
 * @throws `LockfileError`: `FORMAT_MISMATCH` when `format` is not a known format id.
 * @see https://github.com/lockgraph/lockgraph/blob/master/docs/arch/API.md#check
 */
export function check(input: string, format: FormatId): boolean
/** @internal Pre-0.6 source compatibility; stripped from the declaration. */
export function check(format: FormatId, input: string): boolean
export function check(a: string, b: string): boolean {
  return (checkInternal as (...args: string[]) => boolean)(a, b)
}

interface InternalParseOptionsWithFormat extends InternalParseOptions {
  readonly format?: FormatId
}

/**
 * Reads a lockfile into a `Graph`. Synchronous; no network access.
 * The format is detected when omitted. `options.cwd` points discovery at the
 * project for workspace, override and registry material; `options.manifests`
 * supplies the `package.json` objects a yarn-classic lock needs to tell a root
 * request from a stale one. Non-fatal findings go to `options.onDiagnostic`.
 *
 * @example
 * ```ts
 * const graph = parse(await readFile('pnpm-lock.yaml', 'utf8'))
 * graph.byName('lodash') // every lodash node id
 * ```
 *
 * @throws `LockfileError`: `PARSE_FAILED`; `FORMAT_DETECT_FAILED` when no format
 *   matches; `FORMAT_MISMATCH` when the text is not the given format;
 *   `INVALID_INPUT` for an invalid `options.registry`.
 * @throws `TypeError` for a `manifests` key that is not a POSIX workspace path.
 * @see https://github.com/lockgraph/lockgraph/blob/master/docs/arch/API.md#parse
 */
export function parse(
  input: string,
  format?: FormatId,
  options?: ParseOptions,
): Graph
/** @internal Pre-0.6 source compatibility; stripped from the declaration. */
export function parse(input: string, options: InternalParseOptionsWithFormat): InternalGraph
/** @internal Pre-0.6 source compatibility; stripped from the declaration. */
export function parse(format: FormatId, input: string, options?: InternalParseOptions): InternalGraph
export function parse(
  a: string,
  b?: unknown,
  c?: unknown,
): Graph | InternalGraph {
  if (typeof b === 'string' && isFormatId(a) && !isFormatId(b)) {
    return (parseInternal as (...args: unknown[]) => InternalGraph)(a, b, c)
  }
  if (b !== null && typeof b === 'object') {
    return parseInternal(a, b as InternalParseOptionsWithFormat)
  }
  const options = c as ParseOptions | undefined
  try {
    const format = (b as FormatId | undefined) ?? detectInternal(a)
    const manifests = options?.manifests === undefined
      ? undefined
      : internalParseManifests(options.manifests, format)
    const parsed = parseInternal(a, format, {
      ...(options?.cwd === undefined ? {} : { cwd: options.cwd }),
      ...(options?.registry === undefined ? {} : { registry: options.registry }),
      ...(options?.sources?.policy === undefined
        ? {}
        : { sources: { policy: internalPmConfig(options.sources.policy) } }),
      ...(manifests === undefined ? {} : { manifests }),
      ...(options?.onDiagnostic === undefined
        ? {}
        : { onDiagnostic: internalObserver(options.onDiagnostic) }),
    })
    return publicGraph(parsed)
  } catch (error) {
    return rethrowPublic(error)
  }
}

function internalParseManifests(
  values: Readonly<Record<string, object>>,
  format: FormatId | undefined,
): Record<string, InternalManifest> {
  if (format === undefined) {
    throw new TypeError('parse: format is required when manifests are supplied')
  }
  const manifests: Record<string, InternalManifest> = {}
  for (const [workspacePath, value] of Object.entries(values)) {
    if (workspacePath !== '' && (
      workspacePath.startsWith('/')
      || workspacePath.includes('\\')
      || workspacePath.split('/').some(part => part === '' || part === '.' || part === '..')
    )) {
      throw new TypeError(`parse: manifest key ${JSON.stringify(workspacePath)} must be a POSIX relative workspace path`)
    }
    const label = workspacePath === '' ? 'package.json' : `${workspacePath}/package.json`
    manifests[workspacePath] = normalizeProjectManifest(value, label, format)
  }
  return manifests
}

interface InternalStringifyOptionsWithFormat extends InternalStringifyOptions {
  readonly format?: FormatId
}

/**
 * Emits a graph as a lockfile of the target format. Performs no I/O.
 * Strict by default: a graph the target cannot represent without loss is refused;
 * `strict: false` emits it and reports each loss as a diagnostic.
 *
 * @throws `LockfileError`: `ENRICH_REQUIRED` when the target needs material the
 *   graph does not carry (see `enrich`); `IRREDUCIBLE_LOSS` under `strict`;
 *   `FORMAT_MISMATCH` for an unknown target; `MISSING_REQUIRED_FIELD` or
 *   `INVARIANT_VIOLATION` when a graph lacks what its target needs to be written.
 * @see https://github.com/lockgraph/lockgraph/blob/master/docs/arch/API.md#stringify
 */
export function stringify(
  graph: Graph,
  target: TargetInput,
  options?: StringifyOptions,
): string
/** @internal Pre-0.6 core-graph compatibility; stripped from the declaration. */
export function stringify(
  graph: InternalGraph,
  target: TargetInput,
  options?: StringifyOptions,
): string
/** @internal Pre-0.6 source compatibility; stripped from the declaration. */
export function stringify(graph: InternalGraph, options: InternalStringifyOptionsWithFormat): string
/** @internal Pre-0.6 source compatibility; stripped from the declaration. */
export function stringify(format: FormatId, graph: InternalGraph, options?: InternalStringifyOptions): string
export function stringify(
  a: FormatId | Graph | InternalGraph,
  b: unknown,
  c?: unknown,
): string {
  if (typeof a === 'string') {
    return (stringifyInternal as (...args: unknown[]) => string)(a, b, c)
  }
  if (b !== null && typeof b === 'object' && !Array.isArray(b)
    && 'format' in b && !('nodes' in b)) {
    const { format, ...options } = b as InternalStringifyOptionsWithFormat & { format: FormatId }
    return stringifyInternal(a as InternalGraph, format, options)
  }
  const normalized = targetRequestOf(b as TargetInput)
  const options = c as StringifyOptions | undefined
  try {
    return stringifyInternal(internalGraph(a as Graph), normalized.format, {
      ...(options?.strict === undefined ? {} : { strict: options.strict }),
      ...(options?.lineEnding === undefined ? {} : { lineEnding: options.lineEnding }),
      ...(options?.sources?.policy === undefined
        ? {}
        : { sources: { policy: internalPmConfig(options.sources.policy) } }),
      ...(options?.onDiagnostic === undefined
        ? {}
        : { onDiagnostic: internalObserver(options.onDiagnostic) }),
      ...('cacheKey' in normalized && normalized.cacheKey !== undefined
        ? { cacheKey: normalized.cacheKey }
        : {}),
    })
  } catch (error) {
    return rethrowPublic(error)
  }
}
