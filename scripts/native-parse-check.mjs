#!/usr/bin/env node

// Native-parser check — every emitted lock read back by its package manager's OWN
// reader, not by lockgraph's.
//
// lockgraph's strict mode reparses its output with lockgraph's own parsers, which are
// more lenient than the package managers'. 0.9.2 wrote `7zip-bin` bare in yarn 1 locks:
// lockgraph read it back, every digest stayed green, and yarn refused the whole lock
// with `Unknown token`. This script closes that gap. For each corpus lock:
//
//   control      the PM's reader must accept the INPUT, else the file is not evidence
//   same-format  the PM must read the replay (`parse` -> `stringify` to the source
//                format) and see the same document it saw in the input, compared
//                key-order-insensitively; a difference is something the PM reads
//                differently, not just a byte change
//   cross-format the PM of each target must accept lockgraph's conversion output
//
// Readers are loaded from the vendored `pm-*` binaries (src/test/helpers/native-parsers).
// Like corpus-digest it gates the ARTIFACT: it imports the built package by name, so
// `npm run build:dist` must have run.
//
//   node scripts/native-parse-check.mjs                 all corpora
//   node scripts/native-parse-check.mjs --corpus yarn   one corpus
//   node scripts/native-parse-check.mjs --fixtures      the tracked fixtures instead
//   node scripts/native-parse-check.mjs --out <file>    also write every finding as JSON

import { createRequire } from 'node:module'
import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { detect, parse, stringify } from 'lockgraph'

const require = createRequire(import.meta.url)
const { nativeReader } = require('../src/test/helpers/native-parsers/index.cjs')

const CORPORA = {
  npm: 'tmp/npm-corpus',
  pnpm: 'tmp/pnpm-corpus',
  yarn: 'tmp/yarn-corpus',
  bun: 'tmp/bun-corpus',
  deno: 'tmp/deno-corpus',
}
const CROSS_TARGETS = ['yarn-classic', 'yarn-berry-v10', 'pnpm-v9', 'npm-3']
const LOCK_FILE = /(\.lock|lock\.json|lock\.yaml|\.yaml|\.json)$/

const args = process.argv.slice(2)
const option = name => {
  const at = args.indexOf(name)
  return at === -1 ? undefined : args[at + 1]
}
const only = option('--corpus')
const fixtures = args.includes('--fixtures')
const out = option('--out')

function filesOf(dir) {
  const found = []
  const walk = current => {
    for (const entry of readdirSync(current)) {
      const path = join(current, entry)
      if (statSync(path).isDirectory()) { if (entry !== 'node_modules') walk(path) }
      else if (LOCK_FILE.test(entry)) found.push(path)
    }
  }
  walk(dir)
  return found.sort()
}

/** Key-order-insensitive canonical form of a parsed document. */
function canonical(value) {
  if (value === null || typeof value !== 'object') return value
  if (Array.isArray(value)) return value.map(canonical)
  return Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])]))
}

/** The first path at which two parsed documents differ, for the report. */
function firstDifference(left, right, path = '') {
  if (isDeepStrictEqual(left, right)) return undefined
  if (left === null || right === null || typeof left !== 'object' || typeof right !== 'object'
    || Array.isArray(left) !== Array.isArray(right)) {
    return { path: path || '(root)', input: left, output: right }
  }
  const keys = [...new Set([...Object.keys(left), ...Object.keys(right)])].sort()
  for (const key of keys) {
    if (!(key in right)) return { path: `${path}/${key}`, input: left[key], output: '(missing)' }
    if (!(key in left)) return { path: `${path}/${key}`, input: '(missing)', output: right[key] }
    const found = firstDifference(left[key], right[key], `${path}/${key}`)
    if (found !== undefined) return found
  }
  return undefined
}

const brief = value => {
  const text = typeof value === 'string' ? value : JSON.stringify(value)
  return text === undefined ? String(value) : text.length > 120 ? `${text.slice(0, 117)}...` : text
}

const findings = []
const tally = new Map() // `${check}\t${format}\t${outcome}` -> count
const count = (check, format, outcome) => {
  const key = `${check}\t${format}\t${outcome}`
  tally.set(key, (tally.get(key) ?? 0) + 1)
}

const sources = fixtures ? { fixtures: 'src/test/resources/fixtures' } : CORPORA
for (const [corpus, dir] of Object.entries(sources)) {
  if (only !== undefined && only !== corpus) continue
  let files
  try { files = filesOf(dir) } catch { console.log(`${corpus}: corpus missing at ${dir}`); continue }
  for (const path of files) {
    const file = relative(dir, path)
    const input = readFileSync(path, 'utf8')
    let format
    try { format = detect(input) } catch { continue }
    if (format === undefined) continue
    let graph
    try { graph = parse(input, format) } catch { count('control', format, 'lockgraph-parse-failed'); continue }

    const reader = nativeReader(format)
    if (reader === undefined) {
      count('control', format, 'no-pm-reader')
    } else {
      let native
      try { native = canonical(reader.read(input)) } catch (error) {
        count('control', format, 'input-rejected-by-pm')
        findings.push({ check: 'control', corpus, file, format, pm: reader.pm, outcome: 'input-rejected-by-pm', detail: String(error.message ?? error).slice(0, 200) })
      }
      if (native !== undefined) {
        count('control', format, 'input-read-by-pm')
        let output
        try { output = stringify(graph, format, { strict: false }) } catch (error) {
          count('same-format', format, 'lockgraph-emit-failed')
        }
        if (output !== undefined) {
          let replay
          try { replay = canonical(reader.read(output)) } catch (error) {
            count('same-format', format, 'output-rejected-by-pm')
            findings.push({ check: 'same-format', corpus, file, format, pm: reader.pm, outcome: 'output-rejected-by-pm', detail: String(error.message ?? error).slice(0, 200) })
          }
          if (replay !== undefined) {
            const difference = firstDifference(native, replay)
            if (difference === undefined) count('same-format', format, 'pm-reads-the-same')
            else {
              count('same-format', format, 'pm-reads-differently')
              findings.push({ check: 'same-format', corpus, file, format, pm: reader.pm, outcome: 'pm-reads-differently', detail: `${difference.path}: ${brief(difference.input)} -> ${brief(difference.output)}` })
            }
          }
        }
      }
    }

    for (const target of CROSS_TARGETS) {
      if (target === format) continue
      const targetReader = nativeReader(target)
      let output
      try { output = stringify(graph, target, { strict: false }) } catch { count(`to ${target}`, format, 'lockgraph-emit-failed'); continue }
      try {
        targetReader.read(output)
        count(`to ${target}`, format, 'read-by-pm')
      } catch (error) {
        count(`to ${target}`, format, 'rejected-by-pm')
        findings.push({ check: `to ${target}`, corpus, file, format, pm: targetReader.pm, outcome: 'rejected-by-pm', detail: String(error.message ?? error).slice(0, 200) })
      }
    }
  }
}

console.log('native-parse-check  readers: vendored pm-* binaries (src/test/helpers/native-parsers)')
const rows = [...tally].sort(([a], [b]) => a.localeCompare(b))
for (const [key, n] of rows) {
  const [check, format, outcome] = key.split('\t')
  console.log(`${check.padEnd(20)} ${format.padEnd(16)} ${outcome.padEnd(24)} ${String(n).padStart(6)}`)
}
const bad = findings.filter(f => f.outcome !== 'input-rejected-by-pm')
console.log(`\nfindings: ${bad.length} (plus ${findings.length - bad.length} inputs the PM itself rejects)`)
const byKind = new Map()
for (const finding of bad) {
  const kind = `${finding.check} | ${finding.format} | ${finding.outcome}`
  if (!byKind.has(kind)) byKind.set(kind, [])
  byKind.get(kind).push(finding)
}
for (const [kind, list] of byKind) {
  console.log(`\n${kind}  (${list.length})`)
  for (const finding of list.slice(0, 4)) console.log(`  ${finding.corpus}/${finding.file}: ${finding.detail}`)
}
if (out !== undefined) writeFileSync(out, `${JSON.stringify(findings, null, 2)}\n`)
process.exitCode = bad.length === 0 ? 0 : 1
