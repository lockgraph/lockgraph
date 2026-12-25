// / §4.F5 — patch slot canonical recipe (pure-math primitive).
//
// Canonical form on Graph: `+patch=<sha512-hex>` slot on TarballKey
// the slot value is the lowercase 128-char sha512 hex of the
// patch source bytes after the F5 byte normalization (CRLF → LF; leading
// UTF-8 BOM stripped; trailing newline preserved verbatim) has been
// applied. Sentinel form `unresolved-<sha256-hex>`
// is admitted on the `Node.patch` carrier when patch source bytes are
// unavailable at parse time (workspaceRoot unsupplied, file unreadable,
// builtin patches whose source the adapter cannot resolve).
//
// The sentinel-hash *input* is per-format and adapter-defined
// yarn-berry hashes the locator string verbatim; pnpm hashes
// `<name>@<version>:<literal-key>` where `<literal-key>` is the original
// `overrides:` (or `patched_dependencies:`) key as written. Callers
// compute the input string themselves and pass it to `sentinelHashOf`.
//
// This module is pure-math: no Diagnostic emission, no Graph traversal.
// Adapter-facing helpers live in `recipe/diagnostics.ts`.

import { createHash } from 'node:crypto'
import { Buffer } from 'node:buffer'
import semver from 'semver'

const CANONICAL_HASH_RE = /^[0-9a-f]{128}$/
const SENTINEL_RE       = /^unresolved-[0-9a-f]{64}$/

// the pnpm-v9 "hashed peer-set token". When a resolved peer-set
// grows long, pnpm abbreviates the whole `(peerA@v)(peerB@v)…` suffix into a
// SINGLE bare-hex digest segment, e.g.
// `name@version(<bare-hex>)`. This is the
// inverse half of the patch-token grammar (above): a `(...)` key-suffix segment
// whose BARE body is pure lowercase hex of length ≥ 16, carries no `@` (so it
// is not a `name@version` peer), and is NOT the labelled `patch_hash=…` patch
// marker. The min-length 16 floor keeps it clear of short version-ish bodies
// while admitting pnpm's shortest observed digests (16 hex). The labelled-vs-
// bare split is the single source of truth for the patch ∣ peer-set boundary —
// `_pnpm-flat-core.isPatchHashSegment` defines a labelled patch as exactly the
// `patch_hash=`-prefixed form, leaving every bare-hex body to this predicate
// (a future `patchedDependencies:`-block cross-check could disambiguate the
// theoretical bare-hex-patch collision, but no real corpus patch is bare —
// every one is `patch_hash=<64hex>`).
// pnpm hashes a peer set that renders too long, and it has used two encodings
// of the same md5. From its own `createPeersFolderSuffix` / `createBase32Hash`:
// pnpm 6 `_${md5(rendered).hex}` 32 lowercase hex, cut over 32 chars
// pnpm 7+ `_${base32(md5(rendered))}` unpadded 26 chars over `a-z2-7`, cut over 26
// Both are bare tokens in a peer-context position, where a real entry always
// carries an `@`, so neither can collide with a `name@version` peer.
const HASHED_PEER_SET_RE = /^(?:[0-9a-f]{16,}|[a-z2-7]{26})$/

/**
 * True iff `s` is the canonical `<sha512-hex>` patch slot value (
 * §4.F2 /) — exactly 128 lowercase hex chars.
 */
export function isCanonicalHash(s: string): boolean {
  return CANONICAL_HASH_RE.test(s)
}

/**
 * True iff `s` is the sentinel form `unresolved-<sha256-hex>`
 * (64 lowercase hex chars after the prefix). Sentinels are admitted on
 * the carrier when source bytes are unavailable but MUST NOT participate
 * in cross-PM dedup (sentinel semantics).
 */
export function isSentinelPatch(s: string): boolean {
  return SENTINEL_RE.test(s)
}

/**
 * true iff `seg` is a pnpm-v9 HASHED PEER-SET TOKEN: a bare
 * lowercase-hex body of length ≥ 16 with no `@` and no `patch_hash=` prefix.
 *
 * Single source for the patch ∣ peer-set boundary, imported by BOTH
 * `_pnpm-flat-core.ts` (parse reclassification — keep the token as an opaque,
 * non-edge-bearing peerContext discriminator instead of dropping it as a patch)
 * and `graph.ts` (the seal exempts hashed tokens from the peer-edge ↔
 * peerContext coherence check, since they bear no edge). The caller passes the
 * segment's depth-0 BASE (its `(...)` body, with any nested suffix already
 * split off). Rejects `patch_hash=…` explicitly so a labelled patch never
 * reads as a peer-set even though its value past the `=` is bare hex.
 */
export function isHashedPeerSetToken(seg: string): boolean {
  if (seg.startsWith('patch_hash=')) return false
  return HASHED_PEER_SET_RE.test(seg)
}

/**
 * The `(patch_hash=…)` group that pnpm puts into the id of a patched package, or ''.
 * `patches` is the `patchedDependencies` block. pnpm applies the patch of the exact
 * version, else of a range that has it, else of the name.
 */
export function pnpmPatchGroup(name: string, version: string, patches: Readonly<Record<string, unknown>> | undefined): string {
  if (patches === undefined) return ''
  const range = Object.keys(patches).find(key =>
    key.startsWith(`${name}@`) && semver.satisfies(version, key.slice(name.length + 1), { includePrerelease: true }))
  const patch = patches[`${name}@${version}`] ?? patches[range ?? name]
  const hash = typeof patch === 'object' && patch !== null ? (patch as { hash?: unknown }).hash : patch
  return typeof hash === 'string' ? `(patch_hash=${hash})` : ''
}

/**
 * Adapter-side validator: returns `raw` iff it is the canonical
 * `<sha512-hex>` patch slot form, `undefined` otherwise. Sentinel inputs
 * return `undefined` — sentinels carry a different shape on the same
 * carrier and callers MUST handle them distinctly.
 */
export function validateCanonicalHash(raw: string): string | undefined {
  return isCanonicalHash(raw) ? raw : undefined
}

/**
 * F5 byte normalization per — applied left-to-right BEFORE
 * the F2 sha512 fingerprint runs:
 *
 * 1. Strip a leading UTF-8 BOM (`EF BB BF`) when present.
 * 2. Replace every `\r\n` (0x0D 0x0A) byte pair with a single `\n`
 * (0x0A). Standalone `\r` is preserved (empirically `core.autocrlf`
 * never produces a bare CR; if one surfaces it is patch-author
 * intent).
 * 3. Trailing newline presence is preserved verbatim — F5 is a
 * line-ending equaliser, not a trailing-byte homogeniser.
 *
 * Returns `{ bytes, normalised }`. `normalised === true` iff at least one
 * byte was altered (used to drive `RECIPE_PATCH_NORMALISED` emission).
 * The function never mutates `input`; on the unchanged path the same
 * reference is returned for zero-copy semantics.
 */
export function normalizePatchBytes(input: Uint8Array): {
  bytes: Uint8Array
  normalised: boolean
} {
  const bomPresent =
    input.length >= 3 && input[0] === 0xEF && input[1] === 0xBB && input[2] === 0xBF

  let crlfPresent = false
  for (let i = bomPresent ? 3 : 0; i + 1 < input.length; i++) {
    if (input[i] === 0x0D && input[i + 1] === 0x0A) {
      crlfPresent = true
      break
    }
  }

  if (!bomPresent && !crlfPresent) {
    return { bytes: input, normalised: false }
  }

  const out = new Uint8Array(input.length)
  let w = 0
  for (let i = bomPresent ? 3 : 0; i < input.length; i++) {
    const byte = input[i]!
    if (byte === 0x0D && i + 1 < input.length && input[i + 1] === 0x0A) {
      out[w++] = 0x0A
      i++
    } else {
      out[w++] = byte
    }
  }
  return { bytes: out.subarray(0, w), normalised: true }
}

/**
 * Compute the canonical patch hash from source bytes — `sha512(bytes)` as
 * lowercase hex, with F5 byte normalization applied
 * first. Existing callers stay transparent: passing
 * already-LF-normalized input is a no-op fast-path and produces the same
 * hex as raw `sha512(bytes)`.
 *
 * String inputs are encoded as UTF-8 before normalization (note: the
 * literal characters `\r\n` in a JS string encode to bytes `0x0D 0x0A`,
 * so the rule applies uniformly through both call shapes).
 */
export function canonicalHashOfBytes(bytes: Uint8Array | string): string {
  return hashAndNormalizeBytes(bytes).hash
}

/**
 * Combined F5 normalization + F2 sha512 fingerprint in a single linear
 * pass — returns `{ hash, normalised }`. Adapter call sites that need
 * BOTH the canonical hash AND the normalised-flag (for
 * `RECIPE_PATCH_NORMALISED` emission) MUST use this helper to avoid
 * re-scanning the buffer; `canonicalHashOfBytes` delegates here for
 * hash-only callers.
 */
export function hashAndNormalizeBytes(bytes: Uint8Array | string): {
  hash:       string
  normalised: boolean
} {
  const raw = typeof bytes === 'string' ? Buffer.from(bytes, 'utf8') : bytes
  const { bytes: normalized, normalised: didNormalize } = normalizePatchBytes(raw)
  const hash = createHash('sha512').update(normalized).digest('hex')
  return { hash, normalised: didNormalize }
}

/**
 * Compute the sentinel hash from a PM-format-specific input string —
 * `unresolved-` + `sha256(input)` as lowercase hex.
 * The *input* is per-format: yarn-berry passes the locator string verbatim;
 * pnpm passes `<name>@<version>:<literal-key>`. The function does not
 * inspect the input — callers compute the right shape per Table.
 */
export function sentinelHashOf(input: string): string {
  return `unresolved-${createHash('sha256').update(input, 'utf8').digest('hex')}`
}

/** Alias preserved for yarn-berry call sites where the input IS the locator. */
export const sentinelHashOfLocator = sentinelHashOf
