import { PACKAGE_METADATA_FIELDS } from '../registry/payload.ts'
import type {
  Diagnostic,
  EdgeKind,
  Graph,
  Manifest,
  OverrideConstraint,
  PackageMetadataField,
  TarballPayload,
} from '../graph.ts'
import { toTarballKey } from '../graph.ts'
import { isBunTextFormat } from './format-contract.ts'
import { LockfileError, type ProjectionLoss } from './errors.ts'
import type {
  FormatId,
  ParseOptions,
  StringifyOptions,
} from './format-contract.ts'
import {
  FORMAT_REGISTRY,
  checkFormat,
  detectFormat,
  formatAdapterStateCompatible,
  formatAdapterStateSubjects,
  formatIncidentalStateSubjects,
  hasFormatAdapterState,
  parseFormat,
  stringifyFormat,
  type StringifyDispatchContext,
} from './format-registry.ts'
import {
  adapterMutationLineageOf,
  attachParsedMutationLineage,
} from './mutation-lineage.ts'
import { getFlatSidecar, projectPeerSubjects } from '../formats/_npm-core.ts'
import { npmTopLevelRootName, rootManifestIdentity } from '../formats/_root-authority.ts'
import { npm4ManifestExtensionFeatureOf } from '../formats/npm-4.ts'
import {
  getPnpmOverridesCanonical,
  pnpmManifestExtensionFeatureOf,
  projectedPnpmFlatResolutions,
} from '../formats/_pnpm-flat-core.ts'
import { composeConditionsFromPayload } from '../formats/_yarn-berry-core.ts'
import { keysDependenciesByName, nameCollisionDiagnostics } from '../formats/_one-edge-per-name.ts'
import { denoDeclarationRangeProjections } from '../formats/_deno-core.ts'
import { resolveRegistry, type RegistryConfigDialect } from '../registry/config.ts'
import { discoverRootManifest } from '../convert/input.ts'
import * as bunText from '../formats/bun-text.ts'
import * as pnpmV5 from '../formats/pnpm-v5.ts'
import * as yarnClassic from '../formats/yarn-classic.ts'
import {
  attachParsedEvidence,
  type InternalEvidenceState,
} from '../completeness/evidence.ts'
import { detectGraphFeatures } from '../completeness/features.ts'
import { targetProfileOf } from '../completeness/targets.ts'
import type { ConversionContract } from '../completeness/types.ts'
import {
  dedupeProjectionLosses,
  blockingProjectionLosses,
  genericProjectionLoss,
  isPnpmEdit,
  pnpmEditMetadataDrops,
  projectedStructuralMetadataDrops,
  projectionDiagnosticLosses,
  projectionError,
  projectionPreflightLosses,
  projectionWarning,
  type ProjectionResult,
} from '../completeness/projection.ts'
import { captureOverrides, reportYarnOverridesNotProjected, type OverridePM } from '../recipe/overrides.ts'
import { governingOverrideFor } from '../recipe/descriptor-resolve.ts'
import {
  emitBerryChecksum,
  emitSri,
  emitSriForBun,
  parseBerryChecksum,
  parseSri,
  type Integrity,
} from '../recipe/integrity.ts'
import {
  DEFAULT_NPM_REGISTRY,
  parse as parseResolution,
  registryTarballUrl,
  stringifyForYarnBerry,
  type ResolutionCanonical,
} from '../recipe/resolution.ts'
import {
  UNRESOLVED_DEPENDENCY_FEATURE,
  unresolvedDependencyDeclarationsOf,
  unresolvedDependencyProjectionKey,
} from '../recipe/unresolved-dependency.ts'
import {
  yarnBerryPluginCompatGapDiagnostics,
} from '../enrich/yarn-berry-plugin-compat.ts'
import {
  getManifestOverrides,
  mergeOverrides,
  rememberManifestOverrides,
} from '../recipe/override-carrier.ts'
import { trimTrailing } from '../recipe/trim-trailing.ts'

// === PROJECTION-AWARE STRINGIFY =============================================

export type StringifyDispatchOptions = StringifyDispatchContext & {
  /** Evidenced producer of the parsed source, not the requested target. */
  readonly sourceVersion?: string
  /**
   * Return the diagnostics without calling `onDiagnostic`: the caller decides
   * the outcome (strict refusal or output) and settles them itself.
   */
  readonly deferDelivery?: boolean
}

function observedPolicyCarrier(
  format: FormatId,
  graph: Graph,
): readonly OverrideConstraint[] | null | undefined {
  const carrier = format === 'pnpm-v5'
    ? pnpmV5.getPnpmV5OverridesCanonical(graph)
    : format === 'pnpm-v6' || format === 'pnpm-v9' || format === 'pnpm-v13'
      ? getPnpmOverridesCanonical(graph)
      : isBunTextFormat(format)
        ? bunText.getBunOverridesCanonical(graph)
        : undefined
  return format.startsWith('pnpm-') || isBunTextFormat(format)
    ? carrier ?? null
    : undefined
}

function observedManifestKnowledge(
  format: FormatId,
  graph: Graph,
): InternalEvidenceState['observedManifestKnowledge'] {
  if (format !== 'pnpm-v6' && format !== 'pnpm-v9' && format !== 'pnpm-v13' && format !== 'npm-4') return undefined
  const observed = format === 'npm-4'
    ? npm4ManifestExtensionFeatureOf(graph)
    : pnpmManifestExtensionFeatureOf(graph)
  if (!observed.available || observed.fingerprints.length === 0) return undefined
  return Object.freeze({
    knowledge: 'extended-fingerprinted',
    fingerprints: observed.fingerprints,
  })
}

export function diagnosticKey(diagnostic: Diagnostic): string {
  return JSON.stringify([
    diagnostic.code,
    diagnostic.severity,
    diagnostic.subject ?? null,
    diagnostic.message,
  ])
}

function uniqueDiagnostics(diagnostics: readonly Diagnostic[]): readonly Diagnostic[] {
  const output = new Map<string, Diagnostic>()
  for (const diagnostic of diagnostics) {
    const key = diagnosticKey(diagnostic)
    if (!output.has(key)) output.set(key, Object.freeze({ ...diagnostic }))
  }
  return Object.freeze([...output.values()])
}

/**
 * The same refusal, carrying `diagnostics` too. `LockfileError.diagnostics` is
 * documented as everything the operation had emitted when it failed; a refusal
 * raised deep in an emitter or by the strict gate knows only its own cause.
 */
export function refusalWithDiagnostics(
  error: LockfileError,
  diagnostics: readonly Diagnostic[],
): LockfileError {
  if (diagnostics.length === 0) return error
  const merged = uniqueDiagnostics([...error.diagnostics, ...diagnostics])
  const refusal = new LockfileError({
    code: error.code,
    message: error.message,
    ...(error.cause === undefined ? {} : { cause: error.cause }),
    diagnostics: merged,
    ...(error.losses === undefined ? {} : { losses: error.losses }),
  })
  refusal.stack = error.stack
  return refusal
}

/**
 * Settles an operation's diagnostics once its outcome is known.
 *
 * On success every diagnostic reaches the observer. On a refusal, what caused it
 * rides the throw and nothing else changes: each blocking loss's diagnostic is
 * carried with severity `error`, the "accepted … projection loss" echo of a
 * blocking loss is dropped (it was not accepted), any `error` diagnostic stays on
 * the error, and every other finding reaches the observer and is carried too.
 * `delivered` names diagnostics the observer already received earlier in the
 * operation; they are carried but not delivered twice.
 */
export function settleDiagnostics(
  diagnostics: readonly Diagnostic[],
  onDiagnostic: ((diagnostic: Diagnostic) => void) | undefined,
  refusal?: LockfileError,
  blocking: readonly ProjectionLoss[] = [],
  delivered: readonly Diagnostic[] = [],
): void {
  if (refusal === undefined) {
    for (const diagnostic of diagnostics) onDiagnostic?.(diagnostic)
    return
  }
  const fatal = new Set(blocking.map(loss => diagnosticKey(loss.diagnostic)))
  const echoes = new Set(blocking.map(loss => diagnosticKey(projectionWarning(loss))))
  const seen = new Set(delivered.map(diagnosticKey))
  const carried: Diagnostic[] = []
  for (const diagnostic of [...delivered, ...diagnostics]) {
    const key = diagnosticKey(diagnostic)
    if (echoes.has(key)) continue
    if (fatal.has(key) || diagnostic.severity === 'error') {
      carried.push(diagnostic.severity === 'error' ? diagnostic : { ...diagnostic, severity: 'error' })
      continue
    }
    if (!seen.has(key)) {
      seen.add(key)
      onDiagnostic?.(diagnostic)
    }
    carried.push(diagnostic)
  }
  for (const loss of blocking) {
    if (!fatal.has(diagnosticKey(loss.diagnostic))) continue
    carried.push({ ...loss.diagnostic, severity: 'error' })
  }
  throw refusalWithDiagnostics(refusal, carried)
}

export function stringifyProjected(
  format: FormatId,
  graph: Graph,
  options: StringifyDispatchOptions = {},
): ProjectionResult {
  const emittedDiagnostics: Diagnostic[] = []
  const lineage = adapterMutationLineageOf(graph)
  if (lineage !== undefined
    && !formatAdapterStateCompatible(lineage.sourceFormat, format)) {
    const dropped = isBunTextFormat(format)
      ? [...lineage.adapterStateSubjects, ...projectPeerSubjects(graph)]
      : lineage.adapterStateSubjects
    for (const subject of dropped) {
      emittedDiagnostics.push(assessedDiagnostic(
        'COMPLETENESS_ADAPTER_STATE_LOST',
        `${lineage.sourceFormat} native carrier ${JSON.stringify(subject)} is same-format only and is dropped by ${format}`,
        {
          feature: subject,
          sourceFormat: lineage.sourceFormat,
          target: format,
        },
      ))
    }
    for (const subject of formatIncidentalStateSubjects(lineage.sourceFormat, graph, format)) {
      emittedDiagnostics.push({
        code: 'PNPM_ONLY_STATE_DROPPED',
        severity: 'warning',
        message: `${JSON.stringify(subject)} is for pnpm alone and is left out of ${format}`,
        data: { feature: subject, sourceFormat: lineage.sourceFormat, target: format },
      })
    }
  }
  if (lineage?.mutated === true
    && lineage.adapterStateRequired
    && !hasFormatAdapterState(lineage.sourceFormat, graph)) {
    const subjects = lineage.adapterStateSubjects.length > 0
      ? lineage.adapterStateSubjects
      : ['adapter-state']
    for (const subject of subjects) {
      emittedDiagnostics.push(assessedDiagnostic(
        'COMPLETENESS_ADAPTER_STATE_LOST',
        `public mutation detached load-bearing ${lineage.sourceFormat} adapter state carrier ${JSON.stringify(subject)}; strict output cannot prove frozen fidelity`,
        {
          feature: subject,
          sourceFormat: lineage.sourceFormat,
          target: format,
        },
      ))
    }
  }
  if (options.overrides !== undefined
    && options.overrides.length > 0
    && format.startsWith('yarn')) {
    reportYarnOverridesNotProjected(options.overrides.length, diagnostic => {
      emittedDiagnostics.push(diagnostic)
    })
  }
  if (keysDependenciesByName(format)) emittedDiagnostics.push(...nameCollisionDiagnostics(graph, format))
  let output: string
  try {
    output = stringifyFormat(format, graph, {
      ...options,
      sourceFormat: lineage?.sourceFormat,
      onDiagnostic: diagnostic => emittedDiagnostics.push(diagnostic),
    })
  } catch (error) {
    if (!(error instanceof LockfileError)) throw error
    if (options.deferDelivery === true) throw refusalWithDiagnostics(error, emittedDiagnostics)
    return settleDiagnostics(uniqueDiagnostics(emittedDiagnostics), options.onDiagnostic, error) as never
  }
  const preflight = projectionPreflightLosses(graph, {
    format,
    ...(options.targetVersion === undefined ? {} : { managerVersion: options.targetVersion }),
  })
  const emittedLosses = projectionDiagnosticLosses(emittedDiagnostics, format)
  let losses = dedupeProjectionLosses([...preflight, ...emittedLosses])
  const probeDiagnostics = projectionOutputDiagnostics(
    graph,
    output,
    format,
    options.overrides,
    options.pnpmWorkspaceNames,
    options.targetVersion,
    options.cacheKey,
    options.sourceVersion,
  )
  if (blockingProjectionLosses(losses).length === 0 && probeDiagnostics.length > 0) {
    const classified = projectionDiagnosticLosses(probeDiagnostics, format)
    losses = dedupeProjectionLosses([
      ...losses,
      ...(classified.length > 0
        ? classified
        : [genericProjectionLoss(format, probeDiagnostics[0]!)]),
    ])
  }
  const diagnostics = uniqueDiagnostics([
    ...emittedDiagnostics,
    ...preflight.map(item => item.diagnostic),
    ...probeDiagnostics,
    ...losses.map(projectionWarning),
  ].map(diagnostic => options.strict === false
    && diagnostic.code === 'COMPLETENESS_TARGET_COMPATIBILITY_OVERLAY_REQUIRED'
    ? { ...diagnostic, severity: 'warning' as const }
    : diagnostic))
  if (options.deferDelivery !== true) settleDiagnostics(diagnostics, options.onDiagnostic)
  return Object.freeze({ output, diagnostics, losses })
}

// === FORMAT DETECTION AND PARSING ===========================================

/**
 * Runtime membership test over the shipped format ids. Argument-order dispatch
 * below relies on it: a lockfile body is never a bare format id, and a `Graph`
 * is never a string, so the two orders are always distinguishable.
 */
export function isFormatId(value: unknown): value is FormatId {
  return typeof value === 'string'
    && Object.prototype.hasOwnProperty.call(FORMAT_REGISTRY, value)
}

/** Options bag carrying the format inline, mirroring `convert(input, { to })`. */
export type ParseOptionsWithFormat = ParseOptions & { format?: FormatId }
export type StringifyOptionsWithFormat = StringifyOptions & { format?: FormatId }

function isUnknownRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function hasKeyDeep(value: unknown, key: string): boolean {
  const pending: unknown[] = [value]
  while (pending.length > 0) {
    const candidate = pending.pop()
    if (Array.isArray(candidate)) {
      for (const item of candidate) pending.push(item)
      continue
    }
    if (!isUnknownRecord(candidate)) continue
    if (Object.prototype.hasOwnProperty.call(candidate, key)) return true
    for (const item of Object.values(candidate)) pending.push(item)
  }
  return false
}

function undetectedNpmDiagnostic(input: string): Diagnostic | undefined {
  let value: unknown
  try { value = JSON.parse(input) } catch { return undefined }
  if (!isUnknownRecord(value)) return undefined

  const hasLockfileVersion = Object.prototype.hasOwnProperty.call(value, 'lockfileVersion')
  const dependencies = value.dependencies
  if (!hasLockfileVersion
    && isUnknownRecord(dependencies)
    && Object.keys(dependencies).length > 0
    && !hasKeyDeep(value, 'integrity')) {
    return Object.freeze({
      code: 'NPM_SHRINKWRAP_PRE_LOCKFILE_VERSION',
      severity: 'error',
      message: 'parse: pre-npm-5 shrinkwrap has no lockfileVersion or integrity digests; conversion is refused',
    })
  }

  const version = value.lockfileVersion
  const packages = value.packages
  const hasPackagesRoot = isUnknownRecord(packages)
    && Object.prototype.hasOwnProperty.call(packages, '')
  if ((version === 2 || version === 3) && !hasPackagesRoot) {
    return Object.freeze({
      code: 'NPM_LOCKFILE_STRUCTURE_MISSING',
      severity: 'error',
      message: `parse: npm lockfileVersion ${version} is missing the required packages root entry packages[""]; npm writes it even for dependency-free projects`,
    })
  }
  return undefined
}

function requireFormat(
  format: FormatId | undefined,
  subject: 'parse' | 'stringify',
  input?: string,
): FormatId {
  if (format !== undefined) return format
  const diagnostic = subject === 'parse' && input !== undefined
    ? undetectedNpmDiagnostic(input)
    : undefined
  throw new LockfileError({
    code: subject === 'parse' ? 'FORMAT_DETECT_FAILED' : 'INVALID_INPUT',
    message: subject === 'parse'
      ? 'parse: format could not be detected from the input; pass it explicitly'
      : 'stringify: target format is required; pass it as an argument or as options.format',
    ...(diagnostic === undefined ? {} : { diagnostics: [diagnostic] }),
  })
}

export function check(input: string, format: FormatId): boolean
export function check(format: FormatId, input: string): boolean
export function check(a: string, b: string): boolean {
  const legacy = isFormatId(a) && !isFormatId(b)
  return checkFormat((legacy ? a : b) as FormatId, legacy ? b : a)
}

export function detect(input: string): FormatId | undefined {
  return detectFormat(input)
}

export function parse(input: string, format?: FormatId, options?: ParseOptions): Graph
export function parse(input: string, options: ParseOptionsWithFormat): Graph
export function parse(format: FormatId, input: string, options?: ParseOptions): Graph
export function parse(
  a: string,
  b?: FormatId | string | ParseOptionsWithFormat,
  c?: ParseOptions,
): Graph {
  // Legacy format-first order stays callable; everything else reads input-first.
  if (isFormatId(a) && typeof b === 'string' && !isFormatId(b))
    return parseResolved(a, b, c ?? {})

  if (typeof b === 'string')
    return parseResolved(b as FormatId, a, c ?? {})

  const { format, ...rest } = (b ?? {}) as ParseOptionsWithFormat
  return parseResolved(format ?? detectFormat(a), a, rest)
}

function parseResolved(
  requested: FormatId | undefined,
  input: string,
  options: ParseOptions = {},
): Graph {
  const format = requireFormat(requested, 'parse', input)
  const root = options.cwd ?? options.workspaceRoot
  if (root !== undefined && options.manifests === undefined && options.discoverRootManifest !== false) {
    const manifest = discoverRootManifest(root, format)
    if (manifest !== undefined) options = { ...options, manifests: { '': manifest }, manifestsDiscovered: true }
  }
  // A yarn-classic lock has no root or workspace entry, so a manifest set decides
  // which entries are live and prunes the rest. Only a caller-supplied set carries
  // that authority. A discovered root is one file out of the project: in a
  // monorepo it omits every member, and treating it as the whole project dropped
  // most of the lock (0.9.1). Without that authority parse behaves as it does
  // without manifests.
  const livenessManifests = options.manifestsDiscovered === true ? undefined : options.manifests
  if (options.sources?.policy !== undefined && options.overrides !== undefined) {
    throw new LockfileError({
      code: 'INVALID_INPUT',
      message: 'parse: sources.policy cannot be combined with legacy overrides',
    })
  }
  const declaredOverrides = options.sources?.policy === undefined
    ? options.overrides
    : [...options.sources.policy.overrides]
  // Capture manifest override authority before parse because yarn edge binding
  // needs the canonical override map while resolving descriptors.
  const manifestOverrides = options.manifests !== undefined
    ? captureManifestOverrides(format, options.manifests, options.onDiagnostic)
    : undefined
  const overrides = manifestOverrides === undefined
    ? declaredOverrides
    : mergeOverrides(declaredOverrides ?? [], manifestOverrides)
  const registryFor = registryAuthorityFor(format, options)
  let graph = parseFormat(format, input, {
    workspaceRoot: options.cwd ?? options.workspaceRoot,
    overrides,
    manifests: options.manifests,
    registryFor,
  })
  if (format === 'yarn-classic' && livenessManifests === undefined) {
    graph = graph.mutate(m => {
      m.diagnostic({
        code: 'YARN_CLASSIC_ROOT_DESCRIPTORS_UNANCHORED',
        severity: 'warning',
        message: 'yarn-classic entry keys may include root/workspace requests that cannot be attributed without parse manifests',
      })
    }).graph
  }
  if (format === 'yarn-classic' && livenessManifests !== undefined) {
    const enriched = yarnClassic.enrich(graph, undefined, {
      manifests: livenessManifests,
      overrides,
    })
    graph = enriched.diagnostics.length === 0
      ? enriched.graph
      : enriched.graph.mutate(mutation => {
          for (const diagnostic of enriched.diagnostics) mutation.diagnostic(diagnostic)
        }).graph
  }
  if (overrides !== undefined && overrides.length > 0) {
    rememberManifestOverrides(graph, overrides)
  }
  if (options.onDiagnostic !== undefined) {
    for (const diagnostic of graph.diagnostics()) options.onDiagnostic(diagnostic)
  }
  attachParsedEvidence(
    graph,
    format,
    options.manifests,
    observedPolicyCarrier(format, graph),
    observedManifestKnowledge(format, graph),
  )
  attachParsedMutationLineage(
    graph,
    format,
    options.cwd ?? options.workspaceRoot,
    hasFormatAdapterState(format, graph),
    formatAdapterStateSubjects(format, graph),
    toTarballKey,
  )
  return graph
}

function registryDialectOf(format: FormatId): RegistryConfigDialect | undefined {
  if (format.startsWith('npm-')) return 'npm'
  if (format.startsWith('pnpm-')) return 'pnpm'
  if (format === 'yarn-classic') return 'yarn-classic'
  if (format.startsWith('yarn-berry-')) return 'yarn-berry'
  if (isBunTextFormat(format)) return 'bun'
  if (format.startsWith('deno-')) return 'npm'
  return undefined
}

function normalizedRegistryAuthority(value: string): string | undefined {
  try {
    const url = new URL(value)
    if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new Error('unsupported protocol')
    if (url.search !== '' || url.hash !== '') throw new Error('registry authority has query or fragment')
    // Userinfo is authentication input, never part of a canonical source URL.
    url.username = ''
    url.password = ''
    return trimTrailing(url.toString(), '/')
  } catch {
    return undefined
  }
}

function explicitRegistry(value: string): string {
  const registry = normalizedRegistryAuthority(value)
  if (registry !== undefined) return registry
  throw new LockfileError({
    code: 'INVALID_INPUT',
    message: 'parse: registry must be an absolute http(s) URL without a query or fragment',
  })
}

function registryAuthorityFor(
  format: FormatId,
  options: ParseOptions,
): ((packageName: string) => string | undefined) | undefined {
  if (options.registry !== undefined) {
    const registry = explicitRegistry(options.registry)
    return () => registry
  }
  const dialect = registryDialectOf(format)
  if (options.cwd === undefined || dialect === undefined) return undefined
  const config = resolveRegistry(options.cwd, { config: dialect })
  return packageName => {
    const registry = config.declaredRegistryFor(packageName)
    return registry === undefined ? undefined : normalizedRegistryAuthority(registry)
  }
}

// === OVERRIDES AND STRINGIFY DISPATCH =======================================

/** Map a FormatId to its override grammar family (capture). */
export function packageManagerFamilyOf(format: FormatId): OverridePM {
  if (format.startsWith('yarn')) return 'yarn'
  if (format.startsWith('pnpm')) return 'pnpm'
  return 'npm'
}

function captureManifestOverrides(
  format: FormatId,
  manifests: Record<string, Manifest>,
  onDiagnostic?: (diagnostic: Diagnostic) => void,
): OverrideConstraint[] {
  const pm = packageManagerFamilyOf(format)
  let captured: OverrideConstraint[] = []
  // Yarn 1 reads `resolutions` from the project root only: a member's own rules
  // never apply (yarn 1.22.22 keeps both majors when member `b` pins
  // `semver: ^7.0.0`; gatsby's `packages/gatsby` pins `graphql: ^16.8.1` and the
  // lock keys no such descriptor).
  const keys = format === 'yarn-classic'
    ? Object.keys(manifests).filter(key => key === '')
    : Object.keys(manifests).sort()
  for (const key of keys) {
    const manifest = manifests[key]!
    if (manifest.overrides !== undefined && manifest.overrides.length > 0) {
      captured = mergeOverrides(captured, manifest.overrides)
      continue
    }
    const block =
      pm === 'npm' ? manifest.native?.npmOverrides
        : pm === 'yarn' ? manifest.native?.yarnResolutions
          : manifest.native?.pnpmOverrides
    if (block === undefined) continue
    captured = mergeOverrides(
      captured,
      captureOverrides(block, pm, onDiagnostic).canonical,
    )
  }
  return captured
}

export function overridesOf(graph: Graph): OverrideConstraint[] {
  const manifest = getManifestOverrides(graph) ?? []
  const lockBorne =
    getFlatSidecar(graph)?.rootMeta?.overrides
      ?? getPnpmOverridesCanonical(graph)
      ?? pnpmV5.getPnpmV5OverridesCanonical(graph)
      ?? bunText.getBunOverridesCanonical(graph)
      ?? []
  return mergeOverrides(mergeOverrides(lockBorne, manifest), pinnedOverrides(graph))
}

/** Recreate the declared policy context needed to reparse an emitted yarn lock.
 *
 * A yarn lock does not encode whether an otherwise-identical descriptor binding
 * was selected normally, by `--force`, or by a project resolution. The source
 * graph does: every governed edge carries `overrideRange`. Turn those stamps
 * into exact, parent-scoped constraints and merge them over any caller/carrier
 * authority so the output probe resolves and re-attributes exactly those edges
 * without inventing governance for an ordinary out-of-range binding.
 */
export function reparseOverrideContext(
  graph: Graph,
  declared: readonly OverrideConstraint[] = [],
): OverrideConstraint[] {
  const governed: OverrideConstraint[] = []
  for (const source of graph.nodes()) {
    for (const edge of graph.out(source.id)) {
      const range = edge.attrs?.range
      const to = edge.attrs?.overrideRange
      const target = graph.getNode(edge.dst)
      if (range === undefined || to === undefined || target === undefined) continue
      governed.push({
        package: edge.attrs?.alias ?? target.name,
        parentPath: [source.name],
        versionCondition: range,
        to,
        origin: 'yarn',
      })
    }
  }
  return mergeOverrides(
    mergeOverrides(getManifestOverrides(graph) ?? [], declared),
    governed,
  )
}

function pinnedOverrides(graph: Graph): OverrideConstraint[] {
  const output: OverrideConstraint[] = []
  for (const diagnostic of graph.diagnostics()) {
    if (diagnostic.code !== 'MODIFY_OVERRIDE_PINNED') continue
    const packageName = diagnostic.data?.package
    const to = diagnostic.data?.to
    if (typeof packageName === 'string' && typeof to === 'string') {
      output.push({ package: packageName, to })
    }
  }
  return output
}

/** A pnpm lock records the overrides of the project, so its output has those that
 * `pinOverride` made. What the caller passes goes first. */
function withPinnedOverrides(
  graph: Graph,
  format: FormatId,
  declared: readonly OverrideConstraint[] | undefined,
): OverrideConstraint[] | undefined {
  const pinned = format.startsWith('pnpm-') ? pinnedOverrides(graph) : []
  if (pinned.length === 0) return declared === undefined ? undefined : [...declared]
  return mergeOverrides(pinned, [...declared ?? []])
}

export function stringify(graph: Graph, format?: FormatId, options?: StringifyOptions): string
export function stringify(graph: Graph, options: StringifyOptionsWithFormat): string
export function stringify(format: FormatId, graph: Graph, options?: StringifyOptions): string
export function stringify(
  a: FormatId | Graph,
  b?: FormatId | Graph | StringifyOptionsWithFormat,
  c?: StringifyOptions,
): string {
  if (isFormatId(a)) return stringifyResolved(a, b as Graph, c ?? {})
  const graph = a as Graph
  if (typeof b === 'string') return stringifyResolved(b as FormatId, graph, c ?? {})
  const { format, ...rest } = (b ?? {}) as StringifyOptionsWithFormat
  return stringifyResolved(format, graph, rest)
}

function stringifyResolved(
  requested: FormatId | undefined,
  graph: Graph,
  options: StringifyOptions = {},
): string {
  const format = requireFormat(requested, 'stringify')
  if (options.sources?.policy !== undefined && options.overrides !== undefined) {
    throw new LockfileError({
      code: 'INVALID_INPUT',
      message: 'stringify: sources.policy cannot be combined with legacy overrides',
    })
  }
  let projected: ProjectionResult
  try {
    projected = stringifyProjected(format, graph, {
      ...options,
      overrides: withPinnedOverrides(graph, format, options.sources?.policy?.overrides ?? options.overrides),
      deferDelivery: true,
    })
  } catch (error) {
    if (!(error instanceof LockfileError)) throw error
    return settleDiagnostics(error.diagnostics, options.onDiagnostic, error) as never
  }
  const blocking = blockingProjectionLosses(projected.losses)
  const refusing = (options.strict ?? true) && blocking.length > 0
  settleDiagnostics(
    projected.diagnostics,
    options.onDiagnostic,
    refusing ? new LockfileError(projectionError(blocking)) : undefined,
    refusing ? blocking : [],
  )
  return projected.output
}

// === CANONICAL GRAPH SNAPSHOTS ==============================================

export function assessedDiagnostic(
  code: string,
  message: string,
  data?: Record<string, unknown>,
): Diagnostic {
  return {
    code,
    severity: 'error',
    message,
    ...(data === undefined ? {} : { data }),
  }
}

export function stableValue(
  value: unknown,
  stack: WeakSet<object> = new WeakSet(),
): unknown {
  if (value === null || typeof value !== 'object') return value
  if (stack.has(value)) throw new TypeError('cyclic value in canonical graph projection')
  stack.add(value)
  try {
    if (Array.isArray(value)) return value.map(item => stableValue(item, stack))
    return Object.fromEntries(Object.entries(value)
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([key, item]) => [key, stableValue(item, stack)]))
  } finally {
    stack.delete(value)
  }
}

function sortByStableJson<T>(values: T[]): T[] {
  // The index is deliberately per call: each value is serialized once without
  // letting same-identity graph mutations stale a shared summary.
  return values
    .map(value => ({ key: JSON.stringify(value), value }))
    .sort((left, right) => left.key.localeCompare(right.key))
    .map(entry => entry.value)
}

/**
 * What a conversion TARGET contributes to a comparison beyond the graph itself.
 *
 * Every field here answers the same question — how does this target see a value
 * the graph stores generically? A Berry target renames the workspace root and
 * may or may not prefix its checksums; a Deno target rewrites declaration
 * ranges; a lossy target drops metadata fields the graph still holds. None of
 * it is a property of the graph, and none of it is meaningful without a target.
 *
 * These arrived one at a time as positional parameters and reached eleven. They
 * are one concept, so they travel as one value.
 */
export interface TargetProjection {
  readonly overrides?: readonly OverrideConstraint[]
  readonly workspaceNames?: ReadonlyMap<string, string>
  readonly resolutions?: ReadonlyMap<string, ResolutionCanonical | undefined>
  readonly integrities?: ReadonlyMap<string, Integrity | undefined>
  readonly metadataDrops?: ReadonlyMap<string, ReadonlySet<PackageMetadataField>>
  readonly peerDependencies?: ReadonlyMap<string, Readonly<Record<string, string>>>
  readonly edgeRanges?: ReadonlyMap<string, string>
  /** The target records the range only of what the project itself depends on. */
  readonly projectRangesOnly?: boolean
  /** Berry's native no-version root reparses to the canonical neutral version. */
  readonly nativeBerryWorkspaceRoot?: boolean
  /** Native root spelling without changing the graph's internal importer identity. */
  readonly nativeRootFormat?: FormatId
  /** Berry-zip and canonical targets carry a checksum's `<cacheKey>/` prefix. */
  readonly berryChecksumCacheKey?: boolean
  /** Only the canonical target stores a bare checksum's generation per tarball; a
   * Berry lock states it once, as `__metadata.cacheKey`, and a reparse re-derives it
   * from there, so a checksum minted after parse would read as a false mismatch. */
  readonly berryChecksumBareCacheKey?: boolean
}

/**
 * Preserve evidenced manifest/directory projections at native boundaries.
 * Canonical nameless roots no longer use format-specific identity aliases.
 */
type RootIdProjection = ReadonlyMap<string, {
  id: string; name: string; version: string; source?: string; tarballKey?: string
}>

function nativeRootIds(graph: Graph, enabled: boolean, format?: FormatId): RootIdProjection {
  const ids = new Map<string, { id: string; name: string; version: string; source?: string; tarballKey?: string }>()
  if (!enabled && format === undefined) return ids
  for (const node of graph.nodes()) {
    if (node.workspacePath !== '') continue
    const identity = rootManifestIdentity(graph, node)
    const bun = format !== undefined && isBunTextFormat(format)
    const name = enabled || bun || format === 'npm-1'
      ? identity.name ?? '.' : npmTopLevelRootName(graph, node) ?? '.'
    const version = enabled ? '0.0.0'
      : format !== undefined && isBunTextFormat(format) ? '0.0.0' : identity.version ?? '0.0.0'
    ids.set(node.id, { id: `${name}@${version}`, name, version,
      ...(node.source === undefined ? {} : { source: node.source }),
    })
  }
  return ids
}

const rootIdOf = (ids: RootIdProjection, id: string): string => ids.get(id)?.id ?? id

function snapshotNodes(graph: Graph, rootIds: RootIdProjection): readonly unknown[] {
  return sortByStableJson([...graph.nodes()].map(node => {
    const source = rootIds.has(node.id) ? rootIds.get(node.id)!.source : node.source
    return stableValue({
      id: rootIdOf(rootIds, node.id),
      name: rootIds.get(node.id)?.name ?? node.name,
      version: rootIds.get(node.id)?.version ?? node.version,
      peerContext: node.peerContext,
      ...(node.patch === undefined ? {} : { patch: node.patch }),
      ...(source === undefined ? {} : { source }),
      ...(node.workspacePath === undefined ? {} : { workspacePath: node.workspacePath }),
    })
  }))
}

function snapshotEdges(
  graph: Graph,
  rootIds: RootIdProjection,
  projection: TargetProjection,
  contract: ConversionContract,
): readonly unknown[] {
  return sortByStableJson([...graph.nodes()].flatMap(node => [...graph.out(node.id)])
    .map(edge => {
      const source = graph.getNode(edge.src)
      const target = graph.getNode(edge.dst)
      const recordsRange = projection.projectRangesOnly !== true || source?.workspacePath !== undefined
      const declaredRange = recordsRange ? edge.attrs?.range : undefined
      const targetProjectedRange = projection.edgeRanges?.get(projectionEdgeKey(
        edge.src,
        edge.kind,
        edge.dst,
        edge.attrs?.alias,
      ))
      const descriptor = edge.attrs?.alias ?? target?.name
      const projectedRange = source?.workspacePath !== undefined
        && descriptor !== undefined
        && declaredRange !== undefined
        && projection.overrides !== undefined
        ? governingOverrideFor(
            descriptor,
            [projection.workspaceNames?.get(source.id) ?? source.name],
            projection.overrides,
            declaredRange,
          )?.to
        : undefined
      return stableValue({
        src: rootIdOf(rootIds, edge.src),
        dst: rootIdOf(rootIds, edge.dst),
        kind: edge.kind,
        ...(edge.attrs === undefined ? {} : {
          attrs: {
            ...(declaredRange === undefined
              ? {}
              : { range: projectedRange ?? targetProjectedRange ?? declaredRange }),
            ...(contract === 'snapshot' || !recordsRange || edge.attrs.overrideRange === undefined
              ? {}
              : { overrideRange: edge.attrs.overrideRange }),
            ...(edge.attrs.optional === undefined ? {} : { optional: edge.attrs.optional }),
            ...(edge.attrs.workspace === undefined ? {} : { workspace: edge.attrs.workspace }),
            ...(edge.attrs.alias === undefined ? {} : { alias: edge.attrs.alias }),
            ...(edge.attrs.workspaceRange === undefined ? {} : {
              workspaceRange: edge.attrs.workspaceRange,
            }),
          },
        }),
      })
    }))
}

function snapshotTarballs(graph: Graph, projection: TargetProjection, nodeIds: RootIdProjection): readonly unknown[] {
  const keys = new Map<string, string>()
  for (const node of graph.nodes()) {
    const targetKey = nodeIds.get(node.id)?.tarballKey
    if (targetKey !== undefined) keys.set(toTarballKey(node), targetKey)
  }
  return [...graph.tarballs()].flatMap(([key, payload]) => {
    const resolution = projection.resolutions?.has(key)
      ? projection.resolutions.get(key)
      : payload.resolution
    const integrity = projection.integrities?.has(key)
      ? projection.integrities.get(key)
      : payload.integrity
    const metadataDrops = projection.metadataDrops?.get(key)
    const peerDependencies = payload.peerDependencies && (projection.peerDependencies?.get(key) ?? payload.peerDependencies)
    const projected = {
      ...(integrity === undefined ? {} : { integrity }),
      ...(payload.berryChecksumCacheKey === undefined || (projection.berryChecksumCacheKey ?? true) === false ? {} : {
        berryChecksumCacheKey: payload.berryChecksumCacheKey,
      }),
      ...(payload.berryChecksumBareCacheKey === undefined || (projection.berryChecksumBareCacheKey ?? true) === false ? {} : {
        berryChecksumBareCacheKey: payload.berryChecksumBareCacheKey,
      }),
      ...Object.fromEntries(PACKAGE_METADATA_FIELDS
        .filter(field => payload[field] !== undefined && !metadataDrops?.has(field))
        .map(field => [field, payload[field]])),
      ...(resolution === undefined ? {} : { resolution }),
      ...(peerDependencies === undefined || metadataDrops?.has('peerDependencies') ? {} : { peerDependencies }),
    }
    // A payload whose only content was a target-dropped structural-expected metadata
    // field (a completed node carrying only `engines`) projects to `{}`; the target
    // reparse emits no tarball entry for such a node, so omit it for a symmetric
    // snapshot — an empty payload carries no canonical fact (CASE-A).
    return Object.keys(projected).length === 0 ? [] : [[keys.get(key) ?? key, stableValue(projected)] as const]
  })
    .sort(([left], [right]) => left.localeCompare(right))
}

/**
 * A canonical snapshot is four independently projected sections over one graph.
 * The sections were inline and the projection arrived as eleven positional
 * parameters; both are now named, so a reader can check one section against one
 * format contract without holding the other three.
 */
export function canonicalGraphSnapshot(
  graph: Graph,
  contract: ConversionContract,
  projection: TargetProjection = {},
): string {
  const rootIds = nativeRootIds(graph, projection.nativeBerryWorkspaceRoot ?? false, projection.nativeRootFormat)
  return JSON.stringify({
    nodes: snapshotNodes(graph, rootIds),
    edges: snapshotEdges(graph, rootIds, projection, contract),
    roots: [...graph.roots()].map(id => rootIdOf(rootIds, id)).sort(),
    tarballs: snapshotTarballs(graph, projection, rootIds),
  })
}

// === PROJECTION SNAPSHOTS ===================================================

/** Integrity after serialization through the target's actual carrier. The
 * canonical graph retains every origin; this projection exists only for the
 * output/reparse comparator. */
function projectedTargetIntegrities(
  graph: Graph,
  target: FormatId,
): ReadonlyMap<string, Integrity | undefined> | undefined {
  if (target === 'yarn-classic') return yarnClassic.projectedCanonicalIntegrities(graph)
  const family = targetProfileOf({ format: target }).capabilities.integrity
  if (family !== 'berry-zip' && family !== 'tarball-sri') return undefined

  const projected = new Map<string, Integrity | undefined>()
  for (const [key, payload] of graph.tarballs()) {
    if (payload.integrity === undefined && !isBunTextFormat(target)) continue
    if (family === 'berry-zip') {
      const checksum = emitBerryChecksum(payload.integrity!)
      projected.set(key, checksum === undefined
        ? undefined
        : parseBerryChecksum(checksum).integrity)
      continue
    }
    const sri = isBunTextFormat(target)
      ? emitSriForBun(payload.integrity, payload.nativeResolution)
      : emitSri(payload.integrity!)
    projected.set(key, sri === undefined ? undefined : parseSri(sri))
  }
  return projected.size === 0 ? undefined : projected
}

/** Resolution after serialization through the target's actual carrier. Berry
 * registry locators do not carry the source tarball URL (including a classic
 * `#shasum` fragment), so compare against the URL Berry reconstructs on parse
 * while leaving the canonical Graph untouched. */
function projectedTargetResolutions(
  graph: Graph,
  target: FormatId,
): ReadonlyMap<string, ResolutionCanonical | undefined> | undefined {
  if (target === 'yarn-classic') return yarnClassic.projectedCanonicalResolutions(graph)
  if (isBunTextFormat(target)) return bunText.projectedCanonicalResolutions(
    graph, adapterMutationLineageOf(graph)?.sourceFormat,
  )

  // npm's absent `resolved` carrier is precisely the on-disk spelling of an
  // undetermined registry source. Its parser makes that implicit fact
  // explicit, so normalize it away on both sides of the output comparator.
  // This also prevents a hand-built graph with no payload from appearing to
  // gain information merely by passing through npm.
  if (target.startsWith('npm-')) {
    const projected = new Map<string, ResolutionCanonical | undefined>()
    for (const [key, payload] of graph.tarballs()) {
      if (payload.resolution?.type === 'registry') projected.set(key, undefined)
    }
    return projected.size === 0 ? undefined : projected
  }

  // Deno v5 omits the public-registry tarball convention from `npm` entries.
  // Reparse therefore recovers the honest weaker fact `registry` (host
  // unrecorded), even when a just-fetched mutation carried the absolute public
  // URL in memory. Project that carrier loss before strict output comparison.
  if (target === 'deno-v5') {
    const projected = new Map<string, ResolutionCanonical | undefined>()
    for (const node of graph.nodes()) {
      if (node.workspacePath !== undefined) continue
      const key = toTarballKey(node)
      const resolution = graph.tarballOf(node.id)?.resolution
      if (resolution?.type === 'registry') projected.set(key, { type: 'registry' })
      else if (
        resolution?.type === 'tarball'
        && resolution.url === registryTarballUrl(node.name, node.version, DEFAULT_NPM_REGISTRY)
      ) projected.set(key, { type: 'registry' })
    }
    return projected.size === 0 ? undefined : projected
  }

  if (target === 'pnpm-v5') return pnpmV5.projectedCanonicalResolutions(graph)
  if (target.startsWith('pnpm-')) return projectedPnpmFlatResolutions(graph)
  if (!target.startsWith('yarn-berry-')) return undefined

  const projected = new Map<string, ResolutionCanonical | undefined>()
  for (const node of graph.nodes()) {
    if (node.workspacePath !== undefined) continue
    const resolution = graph.tarballOf(node.id)?.resolution
    if (resolution === undefined) continue
    const locator = stringifyForYarnBerry(resolution, {
      name: node.name,
      version: node.version,
    })
    projected.set(toTarballKey(node), parseResolution(locator, {
      sourceKind: 'yarn-berry-locator',
      name: node.name,
    }))
  }
  return projected.size === 0 ? undefined : projected
}


/**
 * Print WHICH graph facts a strict emit failed to preserve, to stderr, when
 * `LOCKGRAPH_DEBUG_SNAPSHOT=1` is set.
 *
 * `COMPLETENESS_OUTPUT_GRAPH_MISMATCH` says only "target output does not preserve the
 * canonical graph" — no node, no field, no side. It is the one diagnostic in this library
 * a consumer cannot act on, and the cost is measurable: a downstream project spent a day
 * mis-attributing a stale registry fixture to a converter bug, because the only way to see
 * the delta was to patch a debug build. Reading a raw payload off `graph.tarballs()` is
 * NOT a substitute — the comparator projects both sides first (registry rehosting, integrity
 * slotting, workspace-root renaming), so raw payloads show differences the check never sees
 * and hide the one it does.
 *
 * Off by default and free when off: nothing is parsed unless the snapshots already differ
 * AND the flag is set. Diagnostic only — it never changes what is emitted or diagnosed.
 */
export function debugSnapshotDelta(source: string, target: string): void {
  if (process.env.LOCKGRAPH_DEBUG_SNAPSHOT !== '1') return
  let left: Record<string, unknown[]>
  let right: Record<string, unknown[]>
  try {
    left = JSON.parse(source) as Record<string, unknown[]>
    right = JSON.parse(target) as Record<string, unknown[]>
  } catch { return }
  for (const section of ['nodes', 'edges', 'roots', 'tarballs']) {
    const canon = (left[section] ?? []).map(value => JSON.stringify(value))
    const round = (right[section] ?? []).map(value => JSON.stringify(value))
    const canonOnly = canon.filter(value => !round.includes(value))
    const roundOnly = round.filter(value => !canon.includes(value))
    if (canonOnly.length === 0 && roundOnly.length === 0) continue
    process.stderr.write(
      `lockgraph: ${section} differ — ${canonOnly.length} only in the canonical graph, `
      + `${roundOnly.length} only in the reparsed output\n`,
    )
    for (const value of canonOnly.slice(0, 5)) process.stderr.write(`  canonical ${value}\n`)
    for (const value of roundOnly.slice(0, 5)) process.stderr.write(`  reparsed  ${value}\n`)
  }
}

/**
 * Why a strict emit's output differs from its graph, itemized where it can be.
 *
 * The common cause is a node that no root or workspace reaches: a public `modify`
 * strands the old target of a rewired declaration and reports it in
 * `frontier.orphaned`, and only `complete({ seed, pruneOrphans: true })` retires it.
 * No target can hold an unreferenced package (a yarn 1 lock keys each entry by the
 * descriptors that request it, and yarn itself drops an entry nothing requests), so
 * the output omits the node. When those nodes account for the whole difference, each
 * is named instead of the generic mismatch; otherwise the generic mismatch stays and
 * the named nodes ride beside it. Either way the loss still blocks a strict emit.
 */
function outputMismatchDiagnostics(
  graph: Graph,
  target: FormatId,
  sourceSnapshot: string,
  targetSnapshot: string,
): Diagnostic[] {
  const generic = assessedDiagnostic(
    'COMPLETENESS_OUTPUT_GRAPH_MISMATCH',
    'target output does not preserve the canonical graph',
    { target },
  )
  const unreachable = unreachableNodeIds(graph)
  if (unreachable.length === 0) return [generic]
  const named = unreachable.map(id => ({
    ...assessedDiagnostic(
      'COMPLETENESS_OUTPUT_UNREACHABLE_NODE_DROPPED',
      `${id} is reachable from no root or workspace, so ${target} output cannot carry it; `
      + 'retire it with complete({ seed: frontier, pruneOrphans: true }) or accept the loss with strict: false',
      { target, feature: 'unreachable-node' },
    ),
    subject: id,
  }))
  return snapshotWithout(sourceSnapshot, new Set(unreachable)) === targetSnapshot
    ? named
    : [generic, ...named]
}

/** Nodes no root or workspace reaches over any edge kind. A graph without a root
 * or workspace node (a bare yarn 1 parse) has no reachability authority: empty. */
function unreachableNodeIds(graph: Graph): string[] {
  const seeds = [...graph.nodes()]
    .filter(node => node.workspacePath !== undefined)
    .map(node => node.id)
  if (seeds.length === 0) return []
  const reached = new Set<string>(seeds)
  const queue = [...seeds]
  for (let id = queue.pop(); id !== undefined; id = queue.pop()) {
    for (const edge of graph.out(id)) {
      if (reached.has(edge.dst)) continue
      reached.add(edge.dst)
      queue.push(edge.dst)
    }
  }
  return [...graph.nodes()]
    .map(node => node.id)
    .filter(id => !reached.has(id))
    .sort((left, right) => (left < right ? -1 : left > right ? 1 : 0))
}

/** A canonical snapshot with the given nodes and everything keyed by them removed. */
function snapshotWithout(snapshot: string, ids: ReadonlySet<string>): string {
  const parsed = JSON.parse(snapshot) as {
    nodes: { id: string }[]
    edges: { src: string; dst: string }[]
    roots: string[]
    tarballs: [string, unknown][]
  }
  return JSON.stringify({
    ...parsed,
    nodes: parsed.nodes.filter(node => !ids.has(node.id)),
    edges: parsed.edges.filter(edge => !ids.has(edge.src) && !ids.has(edge.dst)),
    roots: parsed.roots.filter(id => !ids.has(id)),
    tarballs: parsed.tarballs.filter(([id]) => !ids.has(id)),
  })
}

/** Snapshot the graph as the target adapter will project it. Target-neutral
 * authorities stay on Graph while the comparator sees only representable
 * resolution, integrity, metadata, and workspace-root spellings. */
export function canonicalProjectionGraphSnapshot(
  graph: Graph,
  target: FormatId,
  contract: ConversionContract,
  overrides?: readonly OverrideConstraint[],
  workspaceNames?: ReadonlyMap<string, string>,
  /** The graph that was written, when `graph` is what its output reads back as. */
  source: Graph = graph,
): string {
  const pnpmEdit = isPnpmEdit(source, target)
  // `registryFor` intentionally isn't threaded through this strict comparator:
  // generic StringifyOptions cannot carry it, while the direct classic
  // stringify API that can has no projection comparator. This is therefore
  // safely over-strict today; exposing `registryFor` generically must also plumb
  // it through this projection boundary.
  const projectedResolutions = projectedTargetResolutions(graph, target)
  const targetProfile = targetProfileOf({ format: target })
  const projectedIntegrities = projectedTargetIntegrities(graph, target)
  const denoDeclarationRanges = denoDeclarationRangeProjections(graph, target)
  const projectedPeerDependencies = projectedDenoPeerDependencies(graph, denoDeclarationRanges)
  const projectedEdgeRanges = projectedDenoEdgeRanges(denoDeclarationRanges)
  const projectedMetadataDrops = pnpmEdit
    ? pnpmEditMetadataDrops(source, target)
    : projectedConditionsMetadataDrops(graph, target, projectedStructuralMetadataDrops(graph, target))
  const snapshot = canonicalGraphSnapshot(graph, contract, {
    overrides,
    workspaceNames,
    resolutions: projectedResolutions,
    integrities: projectedIntegrities,
    metadataDrops: projectedMetadataDrops,
    peerDependencies: projectedPeerDependencies,
    edgeRanges: projectedEdgeRanges,
    projectRangesOnly: pnpmEdit,
    nativeBerryWorkspaceRoot: target.startsWith('yarn-berry-'),
    ...(target.startsWith('npm-') || isBunTextFormat(target) ? { nativeRootFormat: target } : {}),
    berryChecksumCacheKey: targetProfile.capabilities.integrity === 'berry-zip'
      || targetProfile.capabilities.integrity === 'canonical',
    berryChecksumBareCacheKey: targetProfile.capabilities.integrity === 'canonical',
  })
  return pnpmEdit ? withoutSources(snapshot) : snapshot
}

const SOURCE_SUFFIX = /\+src=[0-9a-f]{16}/g

/**
 * A snapshot whose ids do not tell where a package comes from. An edit adds a package
 * without that suffix, and the parser derives it from a tarball URL in the lock. The URL
 * itself stays in the comparison. Where only the suffix keeps two packages apart, pnpm
 * has one key for both, so the snapshot stays as it is and differs from what is read back.
 */
function withoutSources(snapshot: string): string {
  const sections = JSON.parse(snapshot) as {
    nodes: { id: string; source?: string }[]; edges: unknown[]; roots: string[]; tarballs: [string, unknown][]
  }
  const ids = sections.nodes.map(node => node.id.replace(SOURCE_SUFFIX, ''))
  if (new Set(ids).size < ids.length) return snapshot
  const plain = <T>(value: T): T => JSON.parse(JSON.stringify(value).replace(SOURCE_SUFFIX, '')) as T
  return JSON.stringify({
    nodes: sortByStableJson(sections.nodes.map(({ source: _source, ...node }) => plain(node))),
    edges: sortByStableJson(sections.edges.map(plain)),
    roots: plain(sections.roots).sort(),
    tarballs: plain(sections.tarballs).sort(([left], [right]) => left.localeCompare(right)),
  })
}

function projectedDenoPeerDependencies(
  graph: Graph,
  projections: ReturnType<typeof denoDeclarationRangeProjections>,
): ReadonlyMap<string, Readonly<Record<string, string>>> | undefined {
  const output = new Map<string, Readonly<Record<string, string>>>()
  const payloads = new Map(graph.tarballs())
  for (const projection of projections) {
    if (projection.carrier !== 'peerDependencies') continue
    const current = output.get(projection.key)
      ?? payloads.get(projection.key)?.peerDependencies
    if (current === undefined) continue
    output.set(projection.key, Object.freeze({
      ...current,
      [projection.name]: projection.to,
    }))
  }
  return output.size === 0 ? undefined : output
}

function projectionEdgeKey(
  source: string,
  kind: EdgeKind,
  destination: string,
  alias?: string,
): string {
  return `${source}\0${kind}\0${destination}\0${alias ?? ''}`
}

function projectedDenoEdgeRanges(
  projections: ReturnType<typeof denoDeclarationRangeProjections>,
): ReadonlyMap<string, string> | undefined {
  const output = new Map<string, string>()
  for (const projection of projections) {
    if (projection.kind === 'peer') continue
    output.set(projectionEdgeKey(
      projection.subject,
      projection.kind,
      projection.destination,
      projection.alias,
    ), projection.to)
  }
  return output.size === 0 ? undefined : output
}

/** bun-text writes these into each package entry, and its parse keeps them as adapter
 * state rather than tarball metadata, so a reparse has none to compare. A new entry
 * always carries them, and an entry the lock had keeps bun's own spelling. */
const BUN_ENTRY_METADATA_FIELDS = [
  'bin', 'os', 'cpu', 'libc', 'hasInstallScript', 'bundledDependencies', 'peerDependencies', 'peerDependenciesMeta',
] as const satisfies readonly PackageMetadataField[]

function withDroppedFields(
  graph: Graph,
  structural: ReadonlyMap<string, ReadonlySet<PackageMetadataField>> | undefined,
  fields: readonly PackageMetadataField[],
): ReadonlyMap<string, ReadonlySet<PackageMetadataField>> {
  return new Map([...graph.tarballs()].map(([key]) =>
    [key, new Set([...structural?.get(key) ?? [], ...fields])]))
}

const CONDITION_METADATA_FIELDS = ['os', 'cpu', 'libc'] as const

/** Berry serializes platform metadata through `conditions:` and reparses it as
 * a scalar sidecar fact. Avoid comparing the same fact again as structured
 * tarball metadata, but only for fields the current composer actually carries. */
function projectedConditionsMetadataDrops(
  graph: Graph,
  target: FormatId,
  structural: ReadonlyMap<string, ReadonlySet<PackageMetadataField>> | undefined,
): ReadonlyMap<string, ReadonlySet<PackageMetadataField>> | undefined {
  if (isBunTextFormat(target)) return withDroppedFields(graph, structural, BUN_ENTRY_METADATA_FIELDS)
  if (!target.startsWith('yarn-berry-')
    || !targetProfileOf({ format: target }).capabilities.conditions) return structural

  const projected = new Map<string, ReadonlySet<PackageMetadataField>>(structural)
  for (const [key, payload] of graph.tarballs()) {
    const represented = CONDITION_METADATA_FIELDS.filter(field => {
      const values = payload[field]
      if (values === undefined) return false
      return composeConditionsFromPayload({ [field]: values } as TarballPayload) !== undefined
    })
    if (represented.length === 0) continue
    projected.set(key, Object.freeze(new Set([
      ...(projected.get(key) ?? []),
      ...represented,
    ])))
  }
  return projected.size === 0 ? undefined : projected
}

function projectionOutputDiagnostics(
  graph: Graph,
  output: string,
  target: FormatId,
  overrides?: readonly OverrideConstraint[],
  workspaceNames?: ReadonlyMap<string, string>,
  targetVersion?: string,
  targetCacheKey?: string,
  sourceVersion?: string,
): readonly Diagnostic[] {
  const diagnostics: Diagnostic[] = []
  if (!checkFormat(target, output)) {
    return Object.freeze([assessedDiagnostic(
      'COMPLETENESS_OUTPUT_FORMAT_REJECTED',
      'target adapter rejected emitted output',
      { target },
    )])
  }

  let reparsed: Graph
  try {
    const reparseOverrides = reparseOverrideContext(graph, overrides)
    const workspaceRoot = adapterMutationLineageOf(graph)?.workspaceRoot
    const manifests = target === 'yarn-classic' && yarnClassic.hasRootDescriptorAnchors(graph)
      ? classicManifestsOfGraph(graph)
      : undefined
    reparsed = parse(target, output, {
      discoverRootManifest: false,
      ...(reparseOverrides.length === 0 ? {} : { overrides: reparseOverrides }),
      ...(workspaceRoot === undefined ? {} : { workspaceRoot }),
      ...(manifests === undefined ? {} : { manifests }),
    })
  } catch (error) {
    return Object.freeze([assessedDiagnostic(
      'COMPLETENESS_OUTPUT_PARSE_FAILED',
      error instanceof Error ? error.message : 'target output parse failed',
      { target },
    )])
  }

  const comparisonOverrides = target.startsWith('pnpm-') ? overrides : undefined
  const overlayGaps = yarnBerryPluginCompatGapDiagnostics(graph, {
    format: target,
    ...(targetVersion === undefined ? {} : { managerVersion: targetVersion }),
    ...(targetCacheKey === undefined ? {} : { cacheKey: targetCacheKey }),
  }, sourceVersion)
  diagnostics.push(...overlayGaps)
  const sourceSnapshot = canonicalProjectionGraphSnapshot(
    graph, target, 'project', comparisonOverrides, workspaceNames)
  const targetSnapshot = canonicalProjectionGraphSnapshot(
    reparsed, target, 'project', comparisonOverrides, workspaceNames, graph)
  if (sourceSnapshot !== targetSnapshot) {
    debugSnapshotDelta(sourceSnapshot, targetSnapshot)
    if (overlayGaps.length === 0) {
      diagnostics.push(...outputMismatchDiagnostics(graph, target, sourceSnapshot, targetSnapshot))
    }
  }
  const sourceFeatures = detectGraphFeatures(graph)
  const targetFeatures = detectGraphFeatures(reparsed)
  const targetUnresolved = new Set(
    unresolvedDependencyDeclarationsOf(reparsed)
      .map(declaration => unresolvedDependencyProjectionKey(reparsed, declaration)),
  )
  for (const declaration of unresolvedDependencyDeclarationsOf(graph)) {
    if (targetUnresolved.has(unresolvedDependencyProjectionKey(graph, declaration))) continue
    diagnostics.push(assessedDiagnostic(
      'COMPLETENESS_OUTPUT_UNRESOLVED_DECLARATION_DROPPED',
      `target output drops unresolved ${declaration.kind} declaration ${declaration.name}@${declaration.descriptor} from ${declaration.src}`,
      {
        feature: UNRESOLVED_DEPENDENCY_FEATURE,
        target,
        unresolvedDependency: declaration,
      },
    ))
  }
  const sidecarFacts = [
    ['conditions', sourceFeatures.attribution.berryConditions, targetFeatures.attribution.berryConditions],
    ['catalogs', sourceFeatures.attribution.pnpmCatalogs, targetFeatures.attribution.pnpmCatalogs],
  ] as const
  for (const [feature, sourceFact, targetFact] of sidecarFacts) {
    if (sourceFact.present !== targetFact.present
      || (sourceFact.present && targetFact.fingerprint !== sourceFact.fingerprint)) {
      diagnostics.push(assessedDiagnostic(
        'COMPLETENESS_OUTPUT_FEATURE_MISMATCH',
        'target output changes or drops a sidecar-owned graph feature',
        { target, feature },
      ))
    }
  }
  return Object.freeze(diagnostics)
}

function classicManifestsOfGraph(graph: Graph): Record<string, Manifest> {
  const manifests: Record<string, Manifest> = {}
  for (const node of graph.nodes()) {
    if (node.workspacePath === undefined) continue
    const dependencies: Record<string, string> = {}
    const devDependencies: Record<string, string> = {}
    const optionalDependencies: Record<string, string> = {}
    const peerDependencies: Record<string, string> = {}
    for (const edge of graph.out(node.id)) {
      if (edge.attrs?.range === undefined) continue
      const target = graph.getNode(edge.dst)
      if (target === undefined) continue
      const name = edge.attrs.alias ?? target.name
      if (edge.kind === 'dep') dependencies[name] = edge.attrs.range
      else if (edge.kind === 'dev') devDependencies[name] = edge.attrs.range
      else if (edge.kind === 'optional') optionalDependencies[name] = edge.attrs.range
      else if (edge.kind === 'peer') peerDependencies[name] = edge.attrs.range
    }
    manifests[node.workspacePath] = {
      name: node.name,
      version: node.version,
      ...(Object.keys(dependencies).length === 0 ? {} : { dependencies }),
      ...(Object.keys(devDependencies).length === 0 ? {} : { devDependencies }),
      ...(Object.keys(optionalDependencies).length === 0 ? {} : { optionalDependencies }),
      ...(Object.keys(peerDependencies).length === 0 ? {} : { peerDependencies }),
    }
  }
  // The root's `resolutions` pins are requests of its own that no edge records;
  // without them the reparse would prune an entry only a pin keeps (cypress
  // `@types/cheerio`). The rules are the ones the source parse read, so override
  // binding cannot diverge.
  const yarnResolutions = yarnClassic.rootResolutionsOf(graph)
  const root = manifests['']
  if (root !== undefined && yarnResolutions !== undefined) {
    manifests[''] = { ...root, native: { yarnResolutions } }
  }
  return manifests
}
