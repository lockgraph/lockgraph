import { describe, expectTypeOf, it } from 'vitest'

import type { ManifestCoverage, PackageManager, PackageManifestEvidence, PinnedTargetRequest, RequirementStatus, TargetInput, TargetRequest } from '../../main/ts/api/public/assessment.ts'
import type { Condition, ConditionContext, ConditionVerdict, RejectedCandidate, SelectConstrainedOptions, SelectConstrainedResult } from '../../main/ts/api/public/complete.ts'
import type { CompanionFile, ConvertGlobOptions, ProjectOutput } from '../../main/ts/api/public/convert.ts'
import type { DiagnosticCode, DiagnosticSeverity } from '../../main/ts/api/public/diagnostics.ts'
import type { LockfileErrorCode, ProjectionLossClass } from '../../main/ts/api/public/errors.ts'
import type { FrozenVerificationSubject } from '../../main/ts/api/public/frozen.ts'
import type { HashOrigin, HostingProvider, Integrity, IntegrityHash, NodeId, TarballKey } from '../../main/ts/api/public/graph.ts'
import type { GraphFrontier } from '../../main/ts/api/public/modify.ts'
import type { ArtifactCacheSpecifier, ArtifactSource, ArtifactSourceList, ByteSize, FileSource, GuardProfile, Resolution } from '../../main/ts/api/public/operation.ts'
import type { RefurbishSources, TarballSource } from '../../main/ts/api/public/refurbish.ts'
import type { ArtifactRoute, AuditOptions, Fetch, Limiter, LiveRegistryAdapter, LiveRegistryDirectOptions, Packument, PackumentVersion, RawAdvisory, RegistryAdapter, RemoteArtifactRegistry } from '../../main/ts/api/public/registry.ts'
import type { LockfileErrorCode as CoreLockfileErrorCode, ProjectionLossClass as CoreProjectionLossClass } from '../../main/ts/api/errors.ts'
import type { ArtifactSource as CoreArtifactSource, ByteSize as CoreByteSize, DiagnosticCode as CoreDiagnosticCode, DiagnosticSeverity as CoreDiagnosticSeverity, FileSource as CoreFileSource, GuardProfile as CoreGuardProfile, PackageManager as CorePackageManager, Resolution as CoreResolution } from '../../main/ts/api/operation.ts'
import type { Condition as CoreCondition, ConditionContext as CoreConditionContext, ConditionVerdict as CoreConditionVerdict, RejectedCandidate as CoreRejectedCandidate, SelectConstrainedOptions as CoreSelectConstrainedOptions, SelectConstrainedResult as CoreSelectConstrainedResult } from '../../main/ts/complete/operation.ts'
import type { FrozenVerificationSubject as CoreFrozenVerificationSubject, ManifestCoverage as CoreManifestCoverage, PackageManifestEvidence as CorePackageManifestEvidence, PinnedTargetRequest as CorePinnedTargetRequest, RequirementStatus as CoreRequirementStatus, TargetInput as CoreTargetInput, TargetRequest as CoreTargetRequest } from '../../main/ts/completeness/types.ts'
import type { CompanionFile as CoreCompanionFile, ConvertGlobOptions as CoreConvertGlobOptions, ProjectOutput as CoreProjectOutput } from '../../main/ts/convert/types.ts'
import type { ArtifactCacheSpecifier as CoreArtifactCacheSpecifier, ArtifactSourceList as CoreArtifactSourceList } from '../../main/ts/enrich/artifact-sources.ts'
import type { RefurbishSources as CoreRefurbishSources, TarballSource as CoreTarballSource } from '../../main/ts/enrich/refurbish.ts'
import type { IntegrityHash as CoreIntegrityHash, NodeId as CoreNodeId, TarballKey as CoreTarballKey } from '../../main/ts/graph.ts'
import type { GraphFrontier as CoreGraphFrontier } from '../../main/ts/modify/operation.ts'
import type { HashOrigin as CoreHashOrigin, Integrity as CoreIntegrity } from '../../main/ts/recipe/integrity.ts'
import type { HostingProvider as CoreHostingProvider } from '../../main/ts/recipe/resolution.ts'
import type { AuditOptions as CoreAuditOptions, LiveRegistryAdapter as CoreLiveRegistryAdapter, LiveRegistryDirectOptions as CoreLiveRegistryDirectOptions, RawAdvisory as CoreRawAdvisory } from '../../main/ts/registry/live.ts'
import type { ArtifactRoute as CoreArtifactRoute, Fetch as CoreFetch, Limiter as CoreLimiter, Packument as CorePackument, PackumentVersion as CorePackumentVersion, RegistryAdapter as CoreRegistryAdapter, RemoteArtifactRegistry as CoreRemoteArtifactRegistry } from '../../main/ts/registry/types.ts'

// The public API redeclares these types instead of importing them from the core, so
// the shipped declarations do not pull in core modules. Each pair is identical today;
// this file fails the typecheck (`npm run test:types`) the moment one copy changes
// without the other. Public types that deliberately differ from their core
// counterpart are not listed.
describe('public types redeclared from the core', () => {
  it('ArtifactCacheSpecifier matches enrich/artifact-sources.ts', () => {
    expectTypeOf<ArtifactCacheSpecifier>().toEqualTypeOf<CoreArtifactCacheSpecifier>()
  })
  it('ArtifactRoute matches registry/types.ts', () => {
    expectTypeOf<ArtifactRoute>().toEqualTypeOf<CoreArtifactRoute>()
  })
  it('ArtifactSource matches api/operation.ts', () => {
    expectTypeOf<ArtifactSource>().toEqualTypeOf<CoreArtifactSource>()
  })
  it('ArtifactSourceList matches enrich/artifact-sources.ts', () => {
    expectTypeOf<ArtifactSourceList>().toEqualTypeOf<CoreArtifactSourceList>()
  })
  it('AuditOptions matches registry/live.ts', () => {
    expectTypeOf<AuditOptions>().toEqualTypeOf<CoreAuditOptions>()
  })
  it('ByteSize matches api/operation.ts', () => {
    expectTypeOf<ByteSize>().toEqualTypeOf<CoreByteSize>()
  })
  it('CompanionFile matches convert/types.ts', () => {
    expectTypeOf<CompanionFile>().toEqualTypeOf<CoreCompanionFile>()
  })
  it('Condition matches complete/operation.ts', () => {
    expectTypeOf<Condition>().toEqualTypeOf<CoreCondition>()
  })
  it('ConditionContext matches complete/operation.ts', () => {
    expectTypeOf<ConditionContext>().toEqualTypeOf<CoreConditionContext>()
  })
  it('ConditionVerdict matches complete/operation.ts', () => {
    expectTypeOf<ConditionVerdict>().toEqualTypeOf<CoreConditionVerdict>()
  })
  it('ConvertGlobOptions matches convert/types.ts', () => {
    expectTypeOf<ConvertGlobOptions>().toEqualTypeOf<CoreConvertGlobOptions>()
  })
  it('DiagnosticCode matches api/operation.ts', () => {
    expectTypeOf<DiagnosticCode>().toEqualTypeOf<CoreDiagnosticCode>()
  })
  it('DiagnosticSeverity matches api/operation.ts', () => {
    expectTypeOf<DiagnosticSeverity>().toEqualTypeOf<CoreDiagnosticSeverity>()
  })
  it('Fetch matches registry/types.ts', () => {
    expectTypeOf<Fetch>().toEqualTypeOf<CoreFetch>()
  })
  it('FileSource matches api/operation.ts', () => {
    expectTypeOf<FileSource>().toEqualTypeOf<CoreFileSource>()
  })
  it('FrozenVerificationSubject matches completeness/types.ts', () => {
    expectTypeOf<FrozenVerificationSubject>().toEqualTypeOf<CoreFrozenVerificationSubject>()
  })
  it('GraphFrontier matches modify/operation.ts', () => {
    expectTypeOf<GraphFrontier>().toEqualTypeOf<CoreGraphFrontier>()
  })
  it('GuardProfile matches api/operation.ts', () => {
    expectTypeOf<GuardProfile>().toEqualTypeOf<CoreGuardProfile>()
  })
  it('HashOrigin matches recipe/integrity.ts', () => {
    expectTypeOf<HashOrigin>().toEqualTypeOf<CoreHashOrigin>()
  })
  it('HostingProvider matches recipe/resolution.ts', () => {
    expectTypeOf<HostingProvider>().toEqualTypeOf<CoreHostingProvider>()
  })
  it('Integrity matches recipe/integrity.ts', () => {
    expectTypeOf<Integrity>().toEqualTypeOf<CoreIntegrity>()
  })
  it('IntegrityHash matches graph.ts', () => {
    expectTypeOf<IntegrityHash>().toEqualTypeOf<CoreIntegrityHash>()
  })
  it('Limiter matches registry/types.ts', () => {
    expectTypeOf<Limiter>().toEqualTypeOf<CoreLimiter>()
  })
  it('LiveRegistryAdapter matches registry/live.ts', () => {
    expectTypeOf<LiveRegistryAdapter>().toEqualTypeOf<CoreLiveRegistryAdapter>()
  })
  it('LiveRegistryDirectOptions matches registry/live.ts', () => {
    expectTypeOf<LiveRegistryDirectOptions>().toEqualTypeOf<CoreLiveRegistryDirectOptions>()
  })
  it('LockfileErrorCode matches api/errors.ts', () => {
    expectTypeOf<LockfileErrorCode>().toEqualTypeOf<CoreLockfileErrorCode>()
  })
  it('ManifestCoverage matches completeness/types.ts', () => {
    expectTypeOf<ManifestCoverage>().toEqualTypeOf<CoreManifestCoverage>()
  })
  it('NodeId matches graph.ts', () => {
    expectTypeOf<NodeId>().toEqualTypeOf<CoreNodeId>()
  })
  it('PackageManager matches api/operation.ts', () => {
    expectTypeOf<PackageManager>().toEqualTypeOf<CorePackageManager>()
  })
  it('PackageManifestEvidence matches completeness/types.ts', () => {
    expectTypeOf<PackageManifestEvidence>().toEqualTypeOf<CorePackageManifestEvidence>()
  })
  it('Packument matches registry/types.ts', () => {
    expectTypeOf<Packument>().toEqualTypeOf<CorePackument>()
  })
  it('PackumentVersion matches registry/types.ts', () => {
    expectTypeOf<PackumentVersion>().toEqualTypeOf<CorePackumentVersion>()
  })
  it('PinnedTargetRequest matches completeness/types.ts', () => {
    expectTypeOf<PinnedTargetRequest>().toEqualTypeOf<CorePinnedTargetRequest>()
  })
  it('ProjectOutput matches convert/types.ts', () => {
    expectTypeOf<ProjectOutput>().toEqualTypeOf<CoreProjectOutput>()
  })
  it('ProjectionLossClass matches api/errors.ts', () => {
    expectTypeOf<ProjectionLossClass>().toEqualTypeOf<CoreProjectionLossClass>()
  })
  it('RawAdvisory matches registry/live.ts', () => {
    expectTypeOf<RawAdvisory>().toEqualTypeOf<CoreRawAdvisory>()
  })
  it('RefurbishSources matches enrich/refurbish.ts', () => {
    expectTypeOf<RefurbishSources>().toEqualTypeOf<CoreRefurbishSources>()
  })
  it('RegistryAdapter matches registry/types.ts', () => {
    expectTypeOf<RegistryAdapter>().toEqualTypeOf<CoreRegistryAdapter>()
  })
  it('RejectedCandidate matches complete/operation.ts', () => {
    expectTypeOf<RejectedCandidate>().toEqualTypeOf<CoreRejectedCandidate>()
  })
  it('RemoteArtifactRegistry matches registry/types.ts', () => {
    expectTypeOf<RemoteArtifactRegistry>().toEqualTypeOf<CoreRemoteArtifactRegistry>()
  })
  it('RequirementStatus matches completeness/types.ts', () => {
    expectTypeOf<RequirementStatus>().toEqualTypeOf<CoreRequirementStatus>()
  })
  it('Resolution matches api/operation.ts', () => {
    expectTypeOf<Resolution>().toEqualTypeOf<CoreResolution>()
  })
  it('SelectConstrainedOptions matches complete/operation.ts', () => {
    expectTypeOf<SelectConstrainedOptions>().toEqualTypeOf<CoreSelectConstrainedOptions>()
  })
  it('SelectConstrainedResult matches complete/operation.ts', () => {
    expectTypeOf<SelectConstrainedResult>().toEqualTypeOf<CoreSelectConstrainedResult>()
  })
  it('TarballKey matches graph.ts', () => {
    expectTypeOf<TarballKey>().toEqualTypeOf<CoreTarballKey>()
  })
  it('TarballSource matches enrich/refurbish.ts', () => {
    expectTypeOf<TarballSource>().toEqualTypeOf<CoreTarballSource>()
  })
  it('TargetInput matches completeness/types.ts', () => {
    expectTypeOf<TargetInput>().toEqualTypeOf<CoreTargetInput>()
  })
  it('TargetRequest matches completeness/types.ts', () => {
    expectTypeOf<TargetRequest>().toEqualTypeOf<CoreTargetRequest>()
  })
})
