#!/usr/bin/env node

// Stability matrix — every corpus lock converted to every format, strict and not.
//
// A first-class library either returns output or refuses with a typed
// `LockfileError` whose code names the cause. This script checks that contract on
// real input: each lock is parsed, then stringified to every format with the default
// `strict` and with `strict: false`. Every outcome is classified as
//
//   ok                     output was produced
//   refused:<code>         a typed LockfileError — expected for most cross pairs
//   CRASH:<Name>:<message> anything else escaped the public API: a defect
//
// Two outcomes fail the run: a CRASH, and an INVARIANT_VIOLATION on a lock lockgraph
// itself parsed (ERRORS.md defines that code as a library bug or a corrupt graph).
// Like native-parse-check it gates the ARTIFACT: it imports the built package by
// name, so `npm run build:dist` must have run.
//
//   node scripts/stability-matrix.mjs                  all corpora
//   node scripts/stability-matrix.mjs --corpus deno    one corpus
//   node scripts/stability-matrix.mjs --fixtures       the tracked fixtures instead
//   node scripts/stability-matrix.mjs --sample 200     at most 200 locks per corpus
//   node scripts/stability-matrix.mjs --out <file>     also write every row as JSON

import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { detect, LockfileError, parse, stringify } from 'lockgraph'

const CORPORA = {
  npm: 'tmp/npm-corpus',
  pnpm: 'tmp/pnpm-corpus',
  yarn: 'tmp/yarn-corpus',
  bun: 'tmp/bun-corpus',
  deno: 'tmp/deno-corpus',
}
const TARGETS = [
  'bun', 'bun-text-v2', 'deno-v2', 'deno-v3', 'deno-v4', 'deno-v5',
  'npm-1', 'npm-2', 'npm-3', 'npm-4', 'pnpm-v5', 'pnpm-v6', 'pnpm-v9', 'pnpm-v13',
  'yarn-berry-v4', 'yarn-berry-v5', 'yarn-berry-v6', 'yarn-berry-v7',
  'yarn-berry-v8', 'yarn-berry-v9', 'yarn-berry-v10', 'yarn-classic', 'lockgraph',
]
const MAX_BYTES = 8e6

const args = process.argv.slice(2)
const option = name => {
  const at = args.indexOf(name)
  return at === -1 ? undefined : args[at + 1]
}
const only = option('--corpus')
const fixtures = args.includes('--fixtures')
const sample = Number(option('--sample') ?? 0)
const out = option('--out')

function filesOf(dir) {
  const found = []
  const walk = current => {
    for (const entry of readdirSync(current)) {
      const path = join(current, entry)
      const stats = statSync(path)
      if (stats.isDirectory()) { if (entry !== 'node_modules') walk(path) } else if (stats.size < MAX_BYTES) found.push(path)
    }
  }
  walk(dir)
  found.sort()
  if (sample <= 0 || found.length <= sample) return found
  const step = found.length / sample
  return Array.from({ length: sample }, (_, i) => found[Math.floor(i * step)])
}

function verdictOf(error) {
  if (error instanceof LockfileError) return `refused:${error.code}`
  const name = error?.constructor?.name ?? typeof error
  const message = String(error?.message ?? error).split('\n')[0].slice(0, 160)
  return `CRASH:${name}:${message}`
}

const rows = new Map()
function count(corpus, mode, pair, verdict, file) {
  const key = [corpus, mode, pair, verdict].join('\t')
  const row = rows.get(key)
  if (row === undefined) rows.set(key, { corpus, mode, pair, verdict, count: 1, example: relative(process.cwd(), file) })
  else row.count++
}

const sets = fixtures
  ? { fixtures: 'src/test/resources/fixtures' }
  : Object.fromEntries(Object.entries(CORPORA).filter(([name]) => only === undefined || name === only))

for (const [corpus, dir] of Object.entries(sets)) {
  let files
  try { files = filesOf(dir) } catch { console.log(`${corpus}: corpus missing at ${dir}`); continue }
  let parsed = 0
  for (const file of files) {
    const input = readFileSync(file, 'utf8')
    let format
    try { format = detect(input) } catch (error) { count(corpus, 'detect', '?', verdictOf(error), file); continue }
    if (format === undefined) continue
    let graph
    try { graph = parse(input, format) } catch (error) { count(corpus, 'parse', format, verdictOf(error), file); continue }
    parsed++
    for (const target of TARGETS) {
      for (const strict of [true, false]) {
        let verdict = 'ok'
        try { stringify(graph, target, strict ? undefined : { strict: false }) } catch (error) { verdict = verdictOf(error) }
        count(corpus, strict ? 'strict' : 'lenient', `${format}->${target}`, verdict, file)
      }
    }
  }
  console.log(`${corpus}: ${files.length} files, ${parsed} parsed`)
}

const all = [...rows.values()]
const failing = all.filter(row => row.verdict.startsWith('CRASH:')
  || (row.verdict === 'refused:INVARIANT_VIOLATION' && row.mode !== 'parse'))
if (out !== undefined) writeFileSync(out, `${JSON.stringify(all, null, 1)}\n`)

const totals = new Map()
for (const row of all) {
  if (row.mode !== 'strict' && row.mode !== 'lenient') continue
  const key = `${row.mode} ${row.verdict}`
  totals.set(key, (totals.get(key) ?? 0) + row.count)
}
for (const [key, value] of [...totals].sort()) console.log(`  ${String(value).padStart(7)}  ${key}`)

if (failing.length > 0) {
  console.error(`STABILITY FAIL ${failing.length} row(s) escaped the error contract`)
  for (const row of failing) console.error(`  ${row.count}\t${row.mode}\t${row.pair}\t${row.verdict}\t${row.example}`)
  process.exit(1)
}
console.log('STABILITY PASS no untyped exception and no invariant violation on a parsed lock')
