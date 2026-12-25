import { relative } from 'node:path'
import { BaseSequencer, type TestSpecification } from 'vitest/node'

// Seconds each slow file took on a CI runner (2026-12-24, 4 cores, coverage on). The
// numbers only spread and order the work: every file runs in exactly one shard whether
// it is listed or not, so a stale entry costs time, never a test. To refresh them, copy
// the per-file durations from the CI log.
const SLOW_FILES: Readonly<Record<string, number>> = {
  'src/test/infra/frozen-conversion-oracle.test.ts': 93,
  'src/test/interop/real-world/cross-family-probe.1.test.ts': 65,
  'src/test/interop/real-world/cross-family-probe.2.test.ts': 65,
  'src/test/interop/real-world/cross-family-probe.3.test.ts': 65,
  'src/test/infra/native-parser-roundtrip.1.test.ts': 56,
  'src/test/infra/native-parser-roundtrip.2.test.ts': 56,
  'src/test/infra/unknown-format-extensions-native-oracle.test.ts': 47,
  'src/test/infra/yarn-berry-plugin-compat-oracle.test.ts': 45,
  'src/test/interop/same-format-roundtrip.test.ts': 36,
  'src/test/infra/nameless-root-native-oracle.test.ts': 18,
  'src/test/unit/yarn-classic-monorepo-roundtrip.test.ts': 13,
  'src/test/interop/real-world/overrides-canary.test.ts': 11,
  'src/test/infra/yarn-berry-declaration-protocol-native-oracle.test.ts': 10,
  'src/test/unit/unresolved-dependency-roundtrip.test.ts': 9,
  'src/test/interop/real-world/backstage-resolutions-ladder.test.ts': 9,
  'src/test/interop/real-world/yarn-classic-robustness.test.ts': 8,
}
const OTHER_FILE = 0.3

/**
 * Deals the longest files out first: across the shards of `--shard`, and within a run.
 * Vitest's own sharding splits files by path hash, which can put all the slow ones in
 * one shard, and without a results cache its order can leave a two-minute file for last.
 */
export default class LongestFirstSequencer extends BaseSequencer {
  override async shard(files: TestSpecification[]): Promise<TestSpecification[]> {
    const { index, count } = this.ctx.config.shard!
    const shards = Array.from({ length: count }, () => ({ seconds: 0, files: [] as TestSpecification[] }))
    for (const file of this.longestFirst(files)) {
      const lightest = shards.reduce((a, b) => (b.seconds < a.seconds ? b : a))
      lightest.files.push(file)
      lightest.seconds += this.seconds(file)
    }
    return shards[index - 1]!.files
  }

  override async sort(files: TestSpecification[]): Promise<TestSpecification[]> {
    return this.longestFirst(files)
  }

  // Ties break on the path, so every shard computes the same split.
  private longestFirst(files: readonly TestSpecification[]): TestSpecification[] {
    return [...files].sort((a, b) =>
      this.seconds(b) - this.seconds(a) || (this.path(a) < this.path(b) ? -1 : 1))
  }

  private seconds(file: TestSpecification): number {
    return SLOW_FILES[this.path(file)] ?? OTHER_FILE
  }

  private path(file: TestSpecification): string {
    return relative(this.ctx.config.root, file.moduleId).replaceAll('\\', '/')
  }
}
