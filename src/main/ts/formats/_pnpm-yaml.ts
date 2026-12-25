// _pnpm-yaml.ts — minimal YAML reader/emitter scoped to the pnpm-emitted
// subset of YAML 1.2.
//
// Split from `_pnpm-flat-core.ts` per — the codec is
// single-responsibility (YAML in/out) and lives independently from any pnpm
// semantics (lockfileVersion handshake, section ordering, override key shape).
// The codec accepts structural options only:
//
//   - `topLevelOrder` pins root-key emit order (caller-supplied table).
//   - `topLevelSectionKeys` declares which top-level keys behave as
//     "sections" (immediate children prefixed with a blank line, pnpm's
//     `packages:` / `snapshots:` style).
//
// Codec-supplied typed surface for format-affecting variants — these are public
// discriminated wrappers, not magic properties on YamlMap:
//
//   - `flowMap(entries)` — emit as `{k: v, …}` inline flow map.
//   - `quoted(value)`    — force single-quoted scalar (e.g. `'9.0'`).
//
// The codec dispatches on the tagged kind; no string keys are reserved.
//
// Scope of the supported YAML subset:
//
//   - block-style maps (`<key>:\n  <subkey>: <value>`)
//   - flow-style maps for compact records (`resolution: {integrity: sha512-...}`)
//   - scalars: bare strings, quoted strings (`'9.0'`, `'>=4'`), booleans
//   - keys may be bare (`react`), quoted (`'@types/node@20.11.30'`), or
//     contain `@`, `(`, `)`, `/` characters (packages keys)
//   - explicit keys (`? <key>` / `: <value>`) — the form YAML 1.2 requires, and
//     pnpm's emitter falls back to, once a key exceeds the 1024-character
//     implicit-key limit (see `IMPLICIT_KEY_LIMIT`)
//   - 2-space indent, LF newlines
//
// This module is not a general-purpose YAML 1.2 implementation. Supported
// syntax is bounded by the pnpm-emitted fixture corpus.

import { trimTrailing } from '../recipe/trim-trailing.ts'

// === TYPES ==================================================================

export interface YamlMap { [k: string]: unknown }

// === CONSTANTS ==============================================================

const FLOW_MAP_TAG = Symbol.for('lockgraph/_pnpm-yaml/flow-map')
const QUOTED_TAG = Symbol.for('lockgraph/_pnpm-yaml/quoted')

/**
 * YAML 1.2 caps an IMPLICIT mapping key (`<key>: <value>` on one line) at 1024
 * characters. A longer key must be written in the EXPLICIT form — `? <key>` on
 * one line, `: <value>` on the next. pnpm's emitter applies the rule to the
 * SERIALIZED key, quotes included, and deeply nested peer contexts combined with
 * `patch_hash=` segments reach it in practice (e.g. expo/expo's
 * `@shopify/react-native-skia@2.6.2(patch_hash=…)` snapshot key, 1043 emitted
 * characters). Producer-authored corpus evidence: across 76 pnpm locks the
 * longest implicit key is 1007 characters and the sole explicit key is 1043 —
 * no implicit key exceeds the limit, and no explicit key falls under it.
 */
const IMPLICIT_KEY_LIMIT = 1024

export interface YamlFlowMap {
  readonly [FLOW_MAP_TAG]: true
  readonly entries: YamlMap
}

export interface YamlQuotedScalar {
  readonly [QUOTED_TAG]: true
  readonly value: string
}

// === API - TAGGED VALUES ====================================================

/** Wrap an entries record as a flow-style inline map (`{k: v, ...}`). */
export function flowMap(entries: YamlMap): YamlFlowMap {
  return { [FLOW_MAP_TAG]: true, entries }
}

/** Wrap a string scalar to force single-quoted emit. */
export function quoted(value: string): YamlQuotedScalar {
  return { [QUOTED_TAG]: true, value }
}

/** The plain data of a tree built with `flowMap` and `quoted`. */
export function withoutYamlStyle(value: unknown): unknown {
  if (isQuotedScalar(value)) return value.value
  if (isFlowMap(value)) return withoutYamlStyle(value.entries)
  if (Array.isArray(value)) return value.map(withoutYamlStyle)
  if (!isPlainObject(value)) return value
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, withoutYamlStyle(item)]))
}

function isFlowMap(value: unknown): value is YamlFlowMap {
  return value !== null && typeof value === 'object' && (value as YamlFlowMap)[FLOW_MAP_TAG] === true
}

function isQuotedScalar(value: unknown): value is YamlQuotedScalar {
  return value !== null && typeof value === 'object' && (value as YamlQuotedScalar)[QUOTED_TAG] === true
}

// === API - CODEC ============================================================

export function readYaml(input: string): YamlMap {
  const reader: YamlReader = {
    source: input,
    lines: input.split('\n'),
    pos: 0,
  }
  return readBlockMap(reader, 0)
}

/**
 * Emit a `YamlMap` as YAML.
 *
 * `topLevelOrder` pins the order of top-level keys; unknown keys retain
 * insertion order at the tail. `topLevelSectionKeys` declares which keys
 * are "top-level sections" — their immediate children get a blank line
 * before each entry (pnpm's `packages:` / `snapshots:` style).
 *
 * NO pnpm-specific keys or behaviours are hardcoded here. Force-quoted
 * scalars are expressed via `quoted(value)`; inline flow maps via
 * `flowMap(entries)`.
 */
export function emitYaml(
  root: YamlMap,
  options: {
    topLevelOrder: readonly string[]
    topLevelSectionKeys?: ReadonlyArray<string>
  },
): string {
  const lines: string[] = []
  const sectionKeys = new Set(options.topLevelSectionKeys ?? [])
  const keys = orderTopLevelKeys(root, options.topLevelOrder)
  let firstSection = true
  for (const key of keys) {
    if (!(key in root)) continue
    const value = root[key]
    if (value === undefined) continue
    if (!firstSection) lines.push('')
    firstSection = false
    if (isFlowMap(value)) {
      lines.push(`${emitScalarKey(key)}: ${emitFlowMap(value.entries)}`)
      continue
    }
    if (isQuotedScalar(value)) {
      lines.push(`${emitScalarKey(key)}: ${emitQuoted(value.value)}`)
      continue
    }
    if (isPlainObject(value)) {
      lines.push(`${emitScalarKey(key)}:`)
      emitBlockMap(lines, value as YamlMap, 1, sectionKeys.has(key) ? key : undefined)
    } else if (Array.isArray(value)) {
      if (value.length === 0) {
        lines.push(`${emitScalarKey(key)}: []`)
      } else {
        lines.push(`${emitScalarKey(key)}:`)
        for (const item of value) emitListItem(lines, item, '', 0)
      }
    } else if (typeof value === 'boolean') {
      lines.push(`${emitScalarKey(key)}: ${value}`)
    } else if (typeof value === 'string' && value.includes('\n')) {
      lines.push(`${emitScalarKey(key)}: ${blockLiteralHeader(value)}`, ...blockLiteralLines(value, '  '))
    } else {
      lines.push(`${emitScalarKey(key)}: ${emitScalar(value)}`)
    }
  }
  return lines.join('\n') + '\n'
}

// === PARSE ==================================================================

interface YamlReader {
  source: string
  lines: string[]
  pos: number
}

/**
 * Read a block map whose entries sit at `baseIndent`.
 *
 * `inlineFirstEntry` seeds the map with one entry whose `<key>: <value>` text
 * was already lifted off an earlier line — the explicit-key form writes the
 * value mapping's first entry on the `: ` line itself (see
 * `readExplicitKeyValue`). Passing it here keeps ONE entry grammar rather than
 * a second, near-duplicate one.
 */
function readBlockMap(reader: YamlReader, baseIndent: number, inlineFirstEntry?: string): YamlMap {
  const out: YamlMap = {}
  if (inlineFirstEntry !== undefined) readMapEntry(reader, baseIndent, inlineFirstEntry, out)
  while (reader.pos < reader.lines.length) {
    const line = reader.lines[reader.pos]
    if (line === undefined) { reader.pos++; continue }
    if (isBlankOrComment(line)) { reader.pos++; continue }
    const indent = leadingSpaces(line)
    if (indent < baseIndent) break
    if (indent > baseIndent) {
      reader.pos++
      continue
    }
    const content = line.slice(indent)
    // YAML explicit key — `? <key>` here, `: <value>` on the following line.
    // pnpm writes a key this way once it passes `IMPLICIT_KEY_LIMIT`; reading it
    // as an ordinary line drops the key AND yields a bogus `''` entry from the
    // `: ` line, so the package silently vanishes from the map.
    if (content === '?' || content.startsWith('? ')) {
      reader.pos++
      out[unquoteKey(stripInlineComment(content.slice(1)).trim())] =
        readExplicitKeyValue(reader, baseIndent)
      continue
    }
    reader.pos++
    readMapEntry(reader, baseIndent, content, out)
  }
  return out
}

/**
 * Read one block-map entry into `out`. `content` is the entry's `<key>: <rest>`
 * text with indentation stripped, and its line has ALREADY been consumed;
 * any continuation (nested block map, block sequence, block scalar) is read
 * from `reader`. A line with no key colon contributes nothing.
 */
function readMapEntry(reader: YamlReader, baseIndent: number, content: string, out: YamlMap): void {
  const colonIdx = findKeyColon(content)
  if (colonIdx < 0) return
  const rawKey = content.slice(0, colonIdx).trimEnd()
  const key = unquoteKey(rawKey)
  const rest = content.slice(colonIdx + 1)
  const restClean = stripInlineComment(rest).trimEnd()
  const restValue = restClean.replace(/^ +/, '')

  if (restValue === '') {
    // The child is either a nested block map or a block SEQUENCE (`- item`
    // lines). Peek the next non-blank line: a `- `-led item belongs to this
    // key whether indented DEEPER than the key (pnpm input style, e.g.
    // `transitivePeerDependencies:` with items at +2) or at the SAME indent
    // as the key (this codec's own emit style for `cpu`/`os`/`libc`). Both
    // are valid YAML; without recognising them a block sequence reads back as
    // `{}` and the list is silently dropped (breaking re-parse round-trip).
    out[key] = peekIsBlockSequence(reader, baseIndent)
      ? readBlockSequence(reader, baseIndent)
      : readBlockMap(reader, baseIndent + 2)
  } else if (BLOCK_SCALAR_HEADER_RE.test(restValue)) {
    out[key] = readBlockScalar(reader, baseIndent, restValue)
  } else {
    out[key] = parseInlineValue(restValue)
  }
}

/**
 * A YAML 1.2 block scalar header: `|` (literal) or `>` (folded), with an optional
 * chomping indicator (`-` strip, `+` keep) and an optional indentation digit, in
 * either order. pnpm writes a multi-line string this way (`deprecated: |-`, e.g.
 * the Q library's two-paragraph deprecation notice).
 */
const BLOCK_SCALAR_HEADER_RE = /^[|>](?:[-+][1-9]?|[1-9][-+]?)?$/

/**
 * Read the content lines of a block scalar whose `<key>: <header>` line is
 * consumed. Content is every following line that is blank or indented deeper
 * than the key; its indentation is the first non-blank line's, unless the header
 * states it. Literal content keeps its line breaks; folded content joins lines of
 * equal indentation with a space. Chomping then strips all trailing line breaks
 * (`-`), keeps them (`+`), or keeps exactly one (default).
 */
function readBlockScalar(reader: YamlReader, baseIndent: number, header: string): string {
  const folded = header.startsWith('>')
  const chomp = header.includes('-') ? 'strip' : header.includes('+') ? 'keep' : 'clip'
  const digit = /[1-9]/.exec(header)?.[0]
  const raw: string[] = []
  while (reader.pos < reader.lines.length) {
    const next = reader.lines[reader.pos]!
    if (next.trim().length > 0 && leadingSpaces(next) <= baseIndent) break
    raw.push(next)
    reader.pos++
  }
  // `input.split('\n')` leaves an empty last element after the final newline; it
  // is the document's end, not a blank content line.
  if (reader.pos === reader.lines.length && raw.length > 0 && raw[raw.length - 1] === '') raw.pop()
  const firstContent = raw.find(line => line.trim().length > 0)
  const contentIndent = digit !== undefined
    ? baseIndent + Number(digit)
    : firstContent === undefined ? baseIndent + 2 : leadingSpaces(firstContent)
  const lines = raw.map(line => (line.trim().length === 0 && line.length <= contentIndent ? '' : line.slice(contentIndent)))
  let trailing = 0
  while (trailing < lines.length && lines[lines.length - 1 - trailing] === '') trailing++
  const body = lines.slice(0, lines.length - trailing)
  // A blank line read past the end of the scalar belongs to the document, not to
  // the content, so it is handed back to the reader.
  let text = folded ? foldLines(body) : body.join('\n')
  if (body.length === 0) return chomp === 'keep' ? '\n'.repeat(trailing) : ''
  if (chomp === 'clip') text += '\n'
  else if (chomp === 'keep') text += '\n'.repeat(trailing + 1)
  if (chomp !== 'keep') reader.pos -= trailing
  return text
}

/**
 * YAML folding of block content (no leading or trailing empty lines). Between two
 * content lines, a lone line break becomes a space, and a run of `n` empty lines
 * becomes `n` line breaks; a "more-indented" line on either side keeps every break.
 */
function foldLines(lines: string[]): string {
  let out = lines[0] ?? ''
  let i = 1
  while (i < lines.length) {
    let empties = 0
    while (lines[i + empties] === '') empties++
    const previous = lines[i - 1]!
    const next = lines[i + empties]!
    const verbatim = previous.startsWith(' ') || next.startsWith(' ')
    out += empties === 0
      ? (verbatim ? '\n' : ' ')
      : '\n'.repeat(verbatim ? empties + 1 : empties)
    out += next
    i += empties + 1
  }
  return out
}

/**
 * Read the value half of an explicit-key entry — the `: <value>` line sitting at
 * the key's own indent, directly after `? <key>`.
 *
 * pnpm's emitter writes the value one level deeper than the key and, when that
 * value is a mapping, puts its FIRST entry on the `: ` line:
 *
 *     ? '<over-long key>'
 *     : dependencies:
 *         canvaskit-wasm: 0.41.0
 *       optionalDependencies:
 *         react-native: 0.86.0(…)
 *
 * A `? <key>` with no `: ` line is a YAML key with a null value.
 */
function readExplicitKeyValue(reader: YamlReader, baseIndent: number): unknown {
  while (reader.pos < reader.lines.length) {
    const line = reader.lines[reader.pos]
    if (line !== undefined && !isBlankOrComment(line)) break
    reader.pos++
  }
  const line = reader.lines[reader.pos]
  if (line === undefined) return null
  const indent = leadingSpaces(line)
  const content = line.slice(indent)
  if (indent !== baseIndent || (content !== ':' && !content.startsWith(': '))) return null

  reader.pos++
  const restValue = stripInlineComment(content.slice(1)).trimEnd().replace(/^ +/, '')
  if (restValue === '') {
    return peekIsBlockSequence(reader, baseIndent)
      ? readBlockSequence(reader, baseIndent)
      : readBlockMap(reader, baseIndent + 2)
  }
  // A flow value (`{}`, `{a: 1}`, `[…]`) or a quoted scalar is the WHOLE value;
  // anything else carrying a key colon is the value mapping's first entry.
  if (!isFlowOrQuotedStart(restValue) && findKeyColon(restValue) >= 0) {
    return readBlockMap(reader, baseIndent + 2, restValue)
  }
  return parseInlineValue(restValue)
}

function isFlowOrQuotedStart(value: string): boolean {
  const c = value[0]
  return c === '{' || c === '[' || c === "'" || c === '"'
}

/**
 * Peek (without advancing) whether the block following a just-consumed
 * `<key>:` line is a block SEQUENCE — its first non-blank line, at indent
 * `>= baseIndent`, has content starting with `- `. A `-` item at the SAME
 * indent as the key belongs to that key (valid YAML, and this codec's own
 * emit style for `cpu`/`os`/`libc`); a deeper one does too (pnpm input style,
 * e.g. `transitivePeerDependencies:`). Any non-`-` line ends the peek as a map
 * (or sibling). The reader must distinguish sequences from nested block maps
 * so the items are not lost.
 */
function peekIsBlockSequence(reader: YamlReader, baseIndent: number): boolean {
  for (let i = reader.pos; i < reader.lines.length; i++) {
    const line = reader.lines[i]
    if (line === undefined) continue
    if (isBlankOrComment(line)) continue
    const indent = leadingSpaces(line)
    if (indent < baseIndent) return false
    const content = line.slice(indent)
    return content === '-' || content.startsWith('- ')
  }
  return false
}

/**
 * Read a scalar block sequence (`- item` lines) whose items sit at indent
 * `>= baseIndent` (same-as-key or deeper — see `peekIsBlockSequence`). Items
 * are parsed with the same inline-scalar grammar as map values (quoted /
 * bare). Stops at the first line below `baseIndent`, or at any non-`-` line at
 * `baseIndent` (a sibling key). Scoped to the pnpm/codec subset: scalar items
 * only (no nested block maps under a `-`).
 */
function readBlockSequence(reader: YamlReader, baseIndent: number): unknown[] {
  const out: unknown[] = []
  while (reader.pos < reader.lines.length) {
    const line = reader.lines[reader.pos]
    if (line === undefined) { reader.pos++; continue }
    if (isBlankOrComment(line)) { reader.pos++; continue }
    const indent = leadingSpaces(line)
    if (indent < baseIndent) break
    const content = line.slice(indent)
    if (content !== '-' && !content.startsWith('- ')) break
    const itemRaw = content === '-' ? '' : content.slice(2)
    const item = itemRaw.trimStart()
    if (!isFlowOrQuotedStart(item) && findKeyColon(item) >= 0) {
      reader.pos++
      out.push(readBlockMap(reader, indent + content.length - item.length, item))
      continue
    }
    out.push(parseInlineValue(stripInlineComment(itemRaw).trim()))
    reader.pos++
  }
  return out
}

function findKeyColon(content: string): number {
  let inQuote: '"' | "'" | null = null
  let depth = 0
  for (let i = 0; i < content.length; i++) {
    const c = content[i]
    if (inQuote) {
      if (c === '\\' && inQuote === '"') { i++; continue }
      if (c === inQuote) inQuote = null
      continue
    }
    if (c === '"' || c === "'") {
      inQuote = c as '"' | "'"
      continue
    }
    if (c === '(') depth++
    else if (c === ')') depth = Math.max(0, depth - 1)
    else if (c === ':' && depth === 0) {
      if (i === content.length - 1 || content[i + 1] === ' ') return i
    }
  }
  return -1
}

function leadingSpaces(line: string): number {
  let i = 0
  while (i < line.length && line[i] === ' ') i++
  return i
}

function isBlankOrComment(line: string): boolean {
  const trimmed = line.trim()
  return trimmed.length === 0 || trimmed.startsWith('#')
}

function unquoteKey(raw: string): string {
  if (raw.length >= 2 && raw[0] === "'" && raw[raw.length - 1] === "'") {
    return raw.slice(1, -1).replace(/''/g, "'")
  }
  if (raw.length >= 2 && raw[0] === '"' && raw[raw.length - 1] === '"') {
    // A double-quoted YAML scalar uses JSON's escapes for everything pnpm writes
    // (`\t`, `\n`, `\"`, `\\`, `\uXXXX`); fall back to the two literal escapes for
    // anything JSON refuses.
    try { return JSON.parse(raw) as string } catch {
      return raw.slice(1, -1).replace(/\\"/g, '"').replace(/\\\\/g, '\\')
    }
  }
  return raw
}

function stripInlineComment(s: string): string {
  let inQuote: '"' | "'" | null = null
  for (let i = 0; i < s.length; i++) {
    const c = s[i]
    if (inQuote) {
      if (c === '\\' && inQuote === '"') { i++; continue }
      if (c === inQuote) inQuote = null
      continue
    }
    if (c === '"' || c === "'") {
      inQuote = c as '"' | "'"
      continue
    }
    if (c === '#' && (i === 0 || s[i - 1] === ' ')) {
      return s.slice(0, i)
    }
  }
  return s
}

function parseInlineValue(raw: string): unknown {
  const trimmed = raw.trim()
  if (trimmed === '') return ''
  if (trimmed === 'true') return true
  if (trimmed === 'false') return false
  if (trimmed === 'null' || trimmed === '~') return null
  if (trimmed === '{}') return {}
  if (trimmed === '[]') return []
  if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
    return parseFlowMap(trimmed)
  }
  if (trimmed.startsWith('[') && trimmed.endsWith(']')) {
    return parseFlowList(trimmed)
  }
  if ((trimmed.startsWith("'") && trimmed.endsWith("'")) || (trimmed.startsWith('"') && trimmed.endsWith('"'))) {
    return unquoteKey(trimmed)
  }
  if (NUMERIC_SCALAR_RE.test(trimmed)) return Number(trimmed)
  return trimmed
}

function parseFlowMap(input: string): YamlMap {
  const body = input.slice(1, -1).trim()
  if (body === '') return {}
  const out: YamlMap = {}
  const items = splitFlowItems(body)
  for (const item of items) {
    const colon = findFlowColon(item)
    if (colon < 0) continue
    const rawKey = item.slice(0, colon).trim()
    const rawValue = item.slice(colon + 1).trim()
    out[unquoteKey(rawKey)] = parseInlineValue(rawValue)
  }
  return out
}

function parseFlowList(input: string): unknown[] {
  const body = input.slice(1, -1).trim()
  if (body === '') return []
  const items = splitFlowItems(body)
  return items.map(item => parseInlineValue(item.trim()))
}

function splitFlowItems(body: string): string[] {
  const out: string[] = []
  let depth = 0
  let inQuote: '"' | "'" | null = null
  let start = 0
  for (let i = 0; i < body.length; i++) {
    const c = body[i]
    if (inQuote) {
      if (c === '\\' && inQuote === '"') { i++; continue }
      if (c === inQuote) inQuote = null
      continue
    }
    if (c === '"' || c === "'") {
      inQuote = c as '"' | "'"
      continue
    }
    if (c === '{' || c === '[') depth++
    else if (c === '}' || c === ']') depth--
    else if (c === ',' && depth === 0) {
      out.push(body.slice(start, i))
      start = i + 1
    }
  }
  out.push(body.slice(start))
  return out.map(s => s.trim()).filter(s => s.length > 0)
}

function findFlowColon(item: string): number {
  let inQuote: '"' | "'" | null = null
  let depth = 0
  for (let i = 0; i < item.length; i++) {
    const c = item[i]
    if (inQuote) {
      if (c === '\\' && inQuote === '"') { i++; continue }
      if (c === inQuote) inQuote = null
      continue
    }
    if (c === '"' || c === "'") {
      inQuote = c as '"' | "'"
      continue
    }
    if (c === '{' || c === '[') depth++
    else if (c === '}' || c === ']') depth--
    else if (c === ':' && depth === 0) return i
  }
  return -1
}

// === SERIALIZE ==============================================================

function orderTopLevelKeys(root: YamlMap, order: readonly string[]): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const k of order) {
    if (k in root) { out.push(k); seen.add(k) }
  }
  for (const k of Object.keys(root)) {
    if (!seen.has(k)) { out.push(k); seen.add(k) }
  }
  return out
}

function emitBlockMap(lines: string[], map: YamlMap, depth: number, sectionKey?: string): void {
  const indent = '  '.repeat(depth)
  const entries = Object.entries(map)
  const isTopSubsection = depth === 1 && sectionKey !== undefined
  for (let i = 0; i < entries.length; i++) {
    const pair = entries[i]
    if (pair === undefined) continue
    const [key, value] = pair
    const emittedKey = emitScalarKey(key)
    if (isTopSubsection) lines.push('')
    // A key past YAML's implicit limit MUST use the explicit form, or a strict
    // reader (pnpm's own) rejects the file. Emit the entry through the ordinary
    // path and re-head it — one emit grammar, and the layout matches pnpm's.
    if (emittedKey.length > IMPLICIT_KEY_LIMIT) {
      const entryLines: string[] = []
      emitBlockMapEntry(entryLines, emittedKey, value, indent, depth)
      lines.push(...toExplicitKeyEntry(entryLines, emittedKey, indent))
      continue
    }
    emitBlockMapEntry(lines, emittedKey, value, indent, depth)
  }
}

/** Emit one `<key>: <value>` block-map entry (key already serialized). */
function emitBlockMapEntry(
  lines: string[],
  emittedKey: string,
  value: unknown,
  indent: string,
  depth: number,
): void {
  if (value === undefined || value === null) {
    lines.push(`${indent}${emittedKey}:`)
    return
  }
  if (isFlowMap(value)) {
    if (Object.keys(value.entries).length === 0) {
      lines.push(`${indent}${emittedKey}: {}`)
    } else {
      lines.push(`${indent}${emittedKey}: ${emitFlowMap(value.entries)}`)
    }
    return
  }
  if (isQuotedScalar(value)) {
    lines.push(`${indent}${emittedKey}: ${emitQuoted(value.value)}`)
    return
  }
  if (isPlainObject(value)) {
    const obj = value as YamlMap
    const objEntries = Object.entries(obj)
    if (objEntries.length === 0) {
      lines.push(`${indent}${emittedKey}: {}`)
    } else {
      lines.push(`${indent}${emittedKey}:`)
      emitBlockMap(lines, obj, depth + 1)
    }
  } else if (Array.isArray(value)) {
    if (value.length === 0) {
      lines.push(`${indent}${emittedKey}: []`)
    } else {
      lines.push(`${indent}${emittedKey}:`)
      for (const item of value) emitListItem(lines, item, indent, depth)
    }
  } else if (typeof value === 'boolean') {
    lines.push(`${indent}${emittedKey}: ${value}`)
  } else if (typeof value === 'string' && value.includes('\n')) {
    lines.push(`${indent}${emittedKey}: ${blockLiteralHeader(value)}`, ...blockLiteralLines(value, `${indent}  `))
  } else {
    lines.push(`${indent}${emittedKey}: ${emitScalar(value)}`)
  }
}

/** A map in a list starts on the dash line and continues two spaces deeper. */
function emitListItem(lines: string[], item: unknown, indent: string, depth: number): void {
  if (!isPlainObject(item) || Object.keys(item).length === 0) {
    lines.push(`${indent}- ${isPlainObject(item) ? '{}' : emitScalar(item)}`)
    return
  }
  const entryLines: string[] = []
  emitBlockMap(entryLines, item as YamlMap, depth + 1)
  lines.push(`${indent}- ${entryLines[0]!.slice(indent.length + 2)}`, ...entryLines.slice(1))
}

/**
 * pnpm writes a multi-line string as a YAML literal block, the way its js-yaml
 * dumper does (`deprecated: |-` and the message two spaces deeper than the key).
 * Chomping keeps the trailing line breaks exact: `-` for none, nothing for one,
 * `+` for more. An indentation digit is needed when the first line itself starts
 * with a space, since the reader would otherwise take that space as indentation.
 */
function blockLiteralHeader(value: string): string {
  const trailing = value.length - trimTrailing(value, '\n').length
  const chomp = trailing === 0 ? '-' : trailing === 1 ? '' : '+'
  return `|${value.startsWith(' ') ? '2' : ''}${chomp}`
}

function blockLiteralLines(value: string, contentIndent: string): string[] {
  const trailing = value.length - trimTrailing(value, '\n').length
  const body = trailing === 0 ? value : value.slice(0, value.length - trailing)
  const lines = body.split('\n')
  if (trailing > 1) lines.push(...Array.from({ length: trailing - 1 }, () => ''))
  return lines.map(line => (line === '' ? '' : `${contentIndent}${line}`))
}

/**
 * Rewrite an emitted `<key>: <value>` entry into YAML's explicit-key form.
 *
 * The key line becomes `? <key>`; the entry's first VALUE line moves onto a
 * `: ` line at the key's own indent — an inline scalar/flow value directly, or
 * else the first line of the nested block, which pnpm likewise writes there:
 *
 *     ? '<over-long key>'
 *     : dependencies:
 *         canvaskit-wasm: 0.41.0
 *       optionalDependencies:
 *         react-native: 0.86.0(…)
 *
 * A block SEQUENCE value sits at the key's own indent rather than one level
 * deeper (this codec's `cpu`/`os`/`libc` style), so it has no line to lift and
 * stays put under a bare `:`.
 */
function toExplicitKeyEntry(entryLines: string[], emittedKey: string, indent: string): string[] {
  const keyLine = `${indent}? ${emittedKey}`
  const head = entryLines[0] ?? `${indent}${emittedKey}:`
  const inline = head.slice(`${indent}${emittedKey}:`.length).replace(/^ /, '')
  const rest = entryLines.slice(1)
  if (inline !== '') return [keyLine, `${indent}: ${inline}`, ...rest]
  const childIndent = `${indent}  `
  const firstChild = rest[0]
  if (firstChild !== undefined && firstChild.startsWith(childIndent)) {
    return [keyLine, `${indent}: ${firstChild.slice(childIndent.length)}`, ...rest.slice(1)]
  }
  return [keyLine, `${indent}:`, ...rest]
}

function emitFlowMap(obj: YamlMap): string {
  const parts: string[] = []
  const entries = Object.entries(obj)
  for (const [key, value] of entries) {
    const k = emitScalarKey(key)
    let v: string
    if (isFlowMap(value)) v = emitFlowMap(value.entries)
    else if (isQuotedScalar(value)) v = emitQuoted(value.value)
    else if (typeof value === 'boolean') v = String(value)
    else if (typeof value === 'string') v = emitScalar(value, 'flow')
    else if (isPlainObject(value)) v = emitFlowMap(value as YamlMap)
    else if (Array.isArray(value)) v = `[${(value as unknown[]).map(item => emitScalar(item, 'flow')).join(', ')}]`
    else v = emitScalar(value, 'flow')
    parts.push(`${k}: ${v}`)
  }
  return `{${parts.join(', ')}}`
}

function emitScalarKey(key: string): string {
  if (keyNeedsQuoting(key)) return `'${key.replace(/'/g, "''")}'`
  return key
}

function keyNeedsQuoting(key: string): boolean {
  if (key === '') return true
  if (key.startsWith('@')) return true
  if (/^[!&*>|?:\-,\[\]{}'"%]/.test(key)) return true
  if (/^(true|false|null|~|yes|no|on|off)$/i.test(key)) return true
  return false
}

// A bare decimal token in the source is a YAML NUMBER; a quoted one is a
// STRING that merely looks numeric. pnpm's own reader draws that line, so a
// dependency range authored as `babel-loader: '8'` must not come back as
// `babel-loader: 8` — the manifest comparison then sees a number where it
// expects a range and refuses the lock as out of date.
//
// Emitting a genuine parsed number bare is the other half: quoting everything
// numeric-looking would turn real numeric settings into strings, trading one
// type defect for its mirror.
const NUMERIC_SCALAR_RE = /^-?\d+(?:\.\d+)?$/

export function isNumericScalarText(value: string): boolean {
  return NUMERIC_SCALAR_RE.test(value)
}

// The js-yaml core schema (YAML 1.2, which pnpm's dumper uses with
// `noCompatMode`) reads these plain spellings as numbers or null, so the dumper
// quotes a string that looks like one: `0x1F` would read back as 31, `1e3` as 1000,
// `.inf` as Infinity. YAML 1.1 words (`yes`, `on`) stay plain.
const YAML_INT_RE = /^[-+]?(?:0b[01_]+|0x[0-9a-fA-F_]+|0o[0-7_]+|[0-9][0-9_]*)$/
const YAML_FLOAT_RE = /^(?:[-+]?(?:[0-9][0-9_]*)(?:\.[0-9_]*)?(?:[eE][-+]?[0-9]+)?|\.[0-9_]+(?:[eE][-+]?[0-9]+)?|[-+]?\.(?:inf|Inf|INF)|\.(?:nan|NaN|NAN))$/
function resolvesAsNonString(value: string): boolean {
  return (YAML_INT_RE.test(value) && !value.endsWith('_')) || (YAML_FLOAT_RE.test(value) && !value.endsWith('_'))
}

function emitScalar(value: unknown, context: 'block' | 'flow' = 'block'): string {
  if (typeof value === 'number' || typeof value === 'boolean') return String(value)
  if (typeof value !== 'string') return emitScalar(String(value), context)
  // A line break cannot stay in a single-quoted scalar without folding, and a
  // literal block is only legal in block context (see `blockLiteralLines`).
  if (value.includes('\n')) return JSON.stringify(value)
  if (isNumericScalarText(value) || resolvesAsNonString(value)) return `'${value}'`
  if (value === '') return "''"
  if (/^(true|false|null|~)$/i.test(value)) return `'${value}'`
  // js-yaml double-quotes a scalar holding a tab or another control character.
  if (/[\t\x00-\x08\x0b-\x1f\x7f]/.test(value)) return JSON.stringify(value)
  // js-yaml, which writes pnpm's lock, keeps a scalar plain only when YAML can read
  // it back unchanged: no leading quote or `=` (`'github' has been renamed…` would
  // read as a quoted word followed by garbage), no surrounding whitespace, no
  // trailing `:`, and inside a flow map no flow indicator (`${REGISTRY}` in
  // `{tarball: …}` breaks the map).
  if (/^['"=\s]/.test(value) || /[\s:]$/.test(value)) return `'${value.replace(/'/g, "''")}'`
  if (context === 'flow' && /[,[\]{}]/.test(value)) return `'${value.replace(/'/g, "''")}'`
  // `@` and `` ` `` are YAML reserved indicators — a plain scalar may not start
  // with them, so pnpm quotes e.g. `'@vitejs/x@file:…'`. Match that (leaving them
  // unquoted risks a strict-parser rejection and always breaks byte-identity).
  if (/^[>!&*|?:\-,\[\]{}%@`]/.test(value)) return `'${value.replace(/'/g, "''")}'`
  // `#` only starts a comment at position 0 or after whitespace; pnpm leaves an
  // in-word `#` (git-ref URLs like `…git#sha`) unquoted, so quote only those two.
  // `\s` (not a literal space) so a TAB before `#` also quotes — a strict YAML
  // reader (js-yaml, pnpm's actual parser) treats `\t#` as a comment start.
  //
  // A plain scalar may not contain a `:` followed by whitespace or end-of-scalar
  // — that sequence is what ENDS a mapping key, so a reader splits the value in
  // two. pnpm quotes accordingly (`specifier: 'workspace: *'`); emitting it bare
  // makes pnpm reject the file outright (verified on pnpm 9.15.9:
  // `ERR_PNPM_BROKEN_LOCKFILE … bad indentation of a mapping entry`). An
  // interior `:` with a non-space after it is safe and stays bare, which is what
  // keeps `link:packages/a` and `sha512-…` unquoted.
  if (/(^#|\s#)/.test(value) || /:(\s|$)/.test(value)) return `'${value.replace(/'/g, "''")}'`
  return value
}

function emitQuoted(value: string): string {
  return `'${value.replace(/'/g, "''")}'`
}

// === HELPERS ================================================================

function isPlainObject(value: unknown): value is Record<string, any> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}
