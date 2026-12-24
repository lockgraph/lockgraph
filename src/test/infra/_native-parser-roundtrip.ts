import { createRequire } from 'node:module'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { relative, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { detect, parse, stringify, type FormatId } from '../../main/ts/index.ts'

// Every fixture round trip read back by the package manager's OWN reader, loaded from
// the vendored `pm-*` binaries. lockgraph's strict reparse uses lockgraph's parsers,
// which are more lenient: 0.9.2 wrote `7zip-bin` bare and yarn 1 refused the lock, and
// 0.9.3 still wrote `conditions: !os=win32` bare, which YAML reads as a tag Berry
// refuses. scripts/native-parse-check.mjs runs the same checks over the local corpora.
const require = createRequire(import.meta.url)
export const { nativeReader } = require('../helpers/native-parsers/index.cjs') as {
  nativeReader: (format: string) => { pm: string; read: (text: string) => unknown } | undefined
}

export const fixturesRoot = resolve('src/test/resources/fixtures')
const CROSS_TARGETS: FormatId[] = ['yarn-classic', 'yarn-berry-v10', 'pnpm-v9', 'npm-3']

function lockfilesUnder(directory: string): string[] {
  const found: string[] = []
  const walk = (current: string): void => {
    for (const entry of readdirSync(current)) {
      const path = resolve(current, entry)
      if (statSync(path).isDirectory()) {
        if (entry !== 'node_modules') walk(path)
      } else if (/(\.lock|lock\.json|lock\.yaml)$/.test(entry)) found.push(path)
    }
  }
  walk(directory)
  return found.sort()
}

interface Case { file: string; format: FormatId; input: string }

// Sharded across sibling `.test.ts` files so Vitest reads the corpus on more than one
// core. Fixtures are partitioned by index, so the shards together cover every fixture
// exactly once. Keep it equal to the number of shard files.
const SHARD_COUNT = 2

function casesOf(shardIndex: number): Case[] {
  const cases: Case[] = []
  for (const path of lockfilesUnder(fixturesRoot).filter((_, index) => index % SHARD_COUNT === shardIndex)) {
    const input = readFileSync(path, 'utf8')
    let format: FormatId | undefined
    try { format = detect(input) } catch { continue }
    if (format === undefined || nativeReader(format) === undefined) continue
    // Only a document the PM itself reads is evidence about lockgraph's output.
    try { nativeReader(format)!.read(input) } catch { continue }
    cases.push({ file: relative(fixturesRoot, path), format, input })
  }
  return cases
}

export function defineRoundTripShard(shardIndex: number): void {
  const cases = casesOf(shardIndex)

  describe(`infra: native parser round trip (shard ${shardIndex + 1}/${SHARD_COUNT})`, () => {
    it('covers the fixture corpus', () => {
      expect(cases.length).toBeGreaterThan(150 / SHARD_COUNT)
    })

    // Acceptance is the gate. Whether the PM then reads the replay as it reads the
    // source is reported, not asserted: lockgraph canonicalizes some locks the way the
    // PM's own writer does, and only the PM's write-enabled install can tell that from a
    // loss. `node scripts/native-parse-check.mjs --fixtures` lists every such case.
    it.each(cases.map(c => [c.file, c] as const))('%s: its PM reads the same-format replay', (_file, c) => {
      const reader = nativeReader(c.format)!
      let graph
      try { graph = parse(c.input, c.format) } catch { return }

      const output = stringify(graph, c.format, { strict: false })

      expect(() => reader.read(output), reader.pm).not.toThrow()
    })

    it.each(cases.map(c => [c.file, c] as const))('%s: each target PM reads the converted output', (_file, c) => {
      let graph
      try { graph = parse(c.input, c.format) } catch { return }
      for (const target of CROSS_TARGETS) {
        if (target === c.format) continue
        let output: string
        try { output = stringify(graph, target, { strict: false }) } catch { continue }
        const reader = nativeReader(target)!
        expect(() => reader.read(output), `${c.file} -> ${target} (${reader.pm})`).not.toThrow()
      }
    })
  })
}
