# `npm-3` — npm `package-lock.json` (lockfileVersion 3)

> Status: stable (adapter + flat-family round-trip suite).
> Updated: 2026-08-06
> Provenance: **Official**.

## Compatibility

### Writers — PM semvers that *emit* this format

| PM | semver range | Default? | How to opt in |
|----|--------------|:--------:|---------------|
| npm | `>=9` | ✓ | default when npm-4 patch / extension features are absent |
| npm | `>=7 <9` | – | `npm install --lockfile-version=3` (verify minor where added) |

### Readers — PM semvers that *install* from this format

| PM | semver range | Notes |
|----|--------------|-------|
| npm | `>=7` | npm 5 / 6 cannot read; npm 7 / 8 can install but won't auto-emit v3 |

> **npm 12 (2026-07):** stays on the `>=9` default for ordinary projects and
> emits v3 **byte-identical to npm 11**. Native `npm patch`,
> `packageExtensions`, or `.npm-extension` state instead activates
> [`lockfileVersion: 4`](./npm-4.md). npm 12 raises its
> own Node floor to `^22.22.2 || ^24.15.0 || >=26.0.0` (Node ≤ 21 dropped); this
> gates *running* npm 12 (fixture generation) — the `pm-npm-12` infra check is
> Node-range-skipped — not the lock format. The npm 12 breaking changes
> (install-scripts opt-in, `--allow-git` / `--allow-remote` default `none`,
> `npm-shrinkwrap.json` removed) are runtime / `package.json` policy and do not
> touch ordinary v3 `package-lock.json` content, so a v3 lock re-emitted unchanged still
> installs frozen-clean under npm 12.

## File

- **Filename:** `package-lock.json`
- **Encoding:** UTF-8 JSON.
- **Sibling files:** none required.

## Sources

- [npm v10 docs — package-lock.json](https://docs.npmjs.com/cli/v10/configuring-npm/package-lock-json)
  — schema reference for v3.
- [`shrinkwrap.js` at npm v9.9.4 (line 13)](https://github.com/npm/cli/blob/v9.9.4/workspaces/arborist/lib/shrinkwrap.js#L13)
  — `const defaultLockfileVersion = 3` — primary evidence that v3 is
  the npm 9+ default.
- [GitHub Changelog — Dependabot supports npm v9](https://github.blog/changelog/2023-03-10-dependency-graph-and-dependabot-support-npm-v9/)
  — confirms v3 drops the legacy `dependencies` block.

## Schema sketch

```json
{
  "name": "<root>",
  "version": "1.0.0",
  "lockfileVersion": 3,
  "requires": true,
  "packages": {
    "":                       { "name": "<root>", "workspaces": ["packages/*"] },
    "node_modules/<name>":    { "version": "1.2.3", "resolved": "...", "integrity": "..." }
  }
}
```

Identical to npm-2 minus the legacy `dependencies` block.

## Capabilities

Same as [npm-2](./npm-2.md) — diff is on-disk size, not expressiveness.

| Feature | Supported | Notes |
|---------|:---------:|-------|
| Legacy v1 `dependencies` mirror | ✗ | dropped — npm 7 / 8 cannot read v3 |

## Integrity

Identical to [npm-2](./npm-2.md#integrity): each `packages` entry's
`integrity` is an SRI (`origin: 'sri'`, normally `sha512`, legacy `sha1`
accepted), parsed/emitted via the shared `_npm-core.ts`
(`parseSri` / `emitSri`) under the
[`_common.md` §3 model](./_common.md#3-integrity-model). v3 drops the legacy
`dependencies` mirror, so each package's integrity appears **once**, in
`packages`. A value the model cannot reproduce is written back byte for byte, as
in npm-2.

> **Measured** · npm 11.21.3 · 2026-12-12 · `npm ci` refuses an entry whose integrity
> is a truncated sha512 (`EINTEGRITY`, after 140 s of retries) or invalid base64,
> installs one with a short unknown algorithm, a full-length unknown algorithm, or a
> bad member beside a valid one, and installs the same entry with no integrity in
> 0.3 s. `npm install` keeps every value as written. lockgraph 0.10.1 dropped the
> value, so `npm ci` installed its output unverified.

## Conversion inputs

Same as [npm-2](./npm-2.md#conversion-inputs).

## Quirks

- npm 7 and 8 **cannot install** from a v3 lockfile; they ignore the lock and
  re-resolve. The converter must warn when emitting v3 if backward-install is
  important.
- As in npm-2, the whole source-authored `packages[""]` object is retained for
  replay and graph rebinding, then cloned before canonical Graph fields overlay
  it. The complete record is portable across npm-2 ↔ npm-3; minted and
  foreign-PM output fabricates no native root metadata. Pinned npm 8.19.4
  `npm ci` returns `frozen-verified` for an npm-2 lock with an unknown
  `futureRootField`, proving that future keys travel across this family boundary.
  npm-4 is excluded because the audited corpus contains zero v4 locks with a
  root entry; the evidence ends at v3. The same pinned npm accepts the native-oracle lock with
  root `engines` stripped, so this carrier closes a **byte-fidelity defect, not
  a frozen-install correctness defect**: npm does not need those fields for
  that install, but lockgraph's certification criterion still requires byte
  identity.
- Installed `packages[path]` records use npm-2's whole-entry path-local replay
  contract. Two paths with the same package identity may differ in metadata
  presence, registry origin, checksum spelling, `optional`, `inBundle`,
  `bundleDependencies`, or future producer keys; none of those facts travels
  to a sibling path. Canonical graph identity and dependency topology still
  overlay the retained record after mutation, so a new version, checksum, URL,
  or dependency block cannot be wrapped in stale native entry data.
- Bare workspace members inherit npm-2's exact-path workspace replay rule.
  Their source-owned metadata and legacy value shapes are merged against the
  workspace projection, not the installed self-placement projection; canonical
  manifest fields remain mutation-authoritative. A changed workspace path
  invalidates the native record, while source-absent keys and minted or foreign
  workspace entries fabricate no native metadata. `packages[""]` continues to
  use only the separate root carrier.
- npm-2's exact placement rule also applies when an installed entry collapses
  onto the root or a workspace manifest identity. An unchanged same-format
  replay emits every such source placement and fabricates none that were
  absent. Otherwise offline npm can fail `ENOTCACHED` after trying to fetch a
  dropped non-link self placement, while a dropped link placement can fail the
  frozen gate as `Missing: ... from lock file`.
- Source-authored `link: true` alias keys are likewise exact layout state.
  Replay retains the authored alias path and resolves it to the current
  root/workspace/external target; it neither substitutes the target's canonical
  package-name link nor fabricates a link absent from the source.
- An installed entry may carry a key the canonical package projection cannot
  produce (`hasShrinkwrap`, `devOptional`, `extraneous`, `workspaces`, or an
  unmodelled npm key). Its only carrier is the exact-path source record, and it needs no
  disagreeing sibling to be lost. Same-family replay retains the record
  whenever such a key is present — see the
  [npm-2 rule](./npm-2.md#quirks) for the measured installer consequence.
- Inherited path-local handling prevents `dev`, `peer`, and `inBundle` from
  being copied to a same-identity sibling. Real one-field offline controls show
  all three spreads are install-inert, including `peer` under default and
  `--legacy-peer-deps`, whereas the same mechanism for `optional` can silently
  omit a reverse-dependent project subtree. Severity therefore comes from the
  producer control, not from the shared carrier mechanism. Separately routed
  source-present `dev` losses remain unclassified and bounded against growth.
- In particular, `resolved` and `integrity` remain exact at the authored path.
  A checksum substitution can still describe the same tarball under a different
  algorithm, but a checksum drop removes verification; neither is exact replay.
  `optional` is also path-local because copying it to a required installation
  can make npm prune that installation's reverse-dependent subtree and exit
  successfully. Installed `bundleDependencies` stays on its source package
  entry so bundled contents are not incorrectly externalized.
- **Integrity is preserved as a multi-hash multiset.** Every algorithm and every
  member of a space-joined SRI (`sha1-… sha512-…`) is kept verbatim — `sha1`,
  `sha256`, `sha384`, `sha512` — not collapsed to sha512-only. The strongest
  tarball digest is used for cross-format comparison. This is the shared model
  defined in [`_common.md` §3](./_common.md#3-integrity-model); npm-3 emits
  every member of the multiset into the `integrity` SRI field.
- **A `resolved` URL may carry a legacy `#<sha1>` fragment in place of a separate
  `integrity` line.** When a yarn-classic source stored a registry dep's checksum
  as the `#<40-hex-sha1>` fragment of its `resolved` URL (no `integrity:` line),
  the converter re-emits `resolved` with that fragment and **no** `integrity`
  field — the sha1 rides the resolution sidecar
  ([`_common.md` §3](./_common.md#3-integrity-model)), it is not promoted into the
  integrity multiset. npm 7–12 accept this: the fragment sha1 *is* the integrity
  check. Verified with both `npm ci` and `npm install` — each leaves the lock
  byte-unchanged (no fragment→`integrity` rewrite). This is the legacy npm-5/6
  form, not a defect.
- Inherits npm-2's retained unresolved-declaration carrier. In particular, an
  unbound member of a mixed package-entry dependency block is re-emitted beside
  graph-derived bound members. Losing it is
  `COMPLETENESS_OUTPUT_UNRESOLVED_DECLARATION_DROPPED`, an irreducible strict
  projection loss rather than a request for registry completion.
- Otherwise inherits all npm-2 quirks.

## Degradation rules

Inherits npm-2's rules. Choose npm-2 over npm-3 when the consumer's npm
version is unknown.

For an npm-4 source, the native raw-SRI / path patch carrier and manifest
extension fingerprints / applied provenance have no npm-3 carrier. Non-strict
conversion reports both losses (while retaining representable effective graph
edges); strict projection rejects.

For yarn-berry-v10 interchange, npm-3 inherits the Berry cross-origin boundary:
a Berry zip checksum is not emitted as tarball SRI, and npm SRI is not emitted
as a Berry checksum. The calibrated v10 → npm-3 cell records native resolution
degradation; npm-3 → v10 records target tarball-payload loss and synthesizes
only the v10 preamble. Strict projection requires the reported remedies.

The yarn-berry-v7 cell is pinned to the same profile as the other calibrated
Berry generations: v7 → npm-3 loses canonical resolution URLs; npm-3 → v7
loses cross-sidecar tarball payload metadata and synthesizes the v7 preamble.
Tarball SRI and Berry zip checksums remain distinct origins and are never
relabelled across the boundary.

## Fixtures

Per-case locks and whole-project samples, as described in [Evidence](./README.md#evidence). A claim resting on a real-world lock cites it by upstream identity at the point it is made.

## Per-entry `license` across the v3 era

> **Read** · npm 12.0.1, audited 2026-07 · **npm 10 introduced the
> per-entry `license` field** — the last descriptor addition, and the *only* field
> diff across the v3 era. npm 10, 11, 12 share the field set `version, resolved,
> integrity, link, dev, optional, devOptional, inBundle, hasInstallScript,
> hasShrinkwrap, bin, license, engines, funding, os, cpu, libc, dependencies,
> optionalDependencies, peerDependencies, peerDependenciesMeta`, and npm 11 emits
> ordinary `lockfileVersion: 3` **byte-identical to npm 12** (full-lock diff).
> npm 12 switches to v4 only when its new patch / extension features are used.
> **npm 9 predates `license`** and omits the key; npm 10 and later write it. A
> reader must therefore treat a missing root `license` as an npm-9-era lock, not
> as an absent field.

## Unknown top-level extension keys

Pinned npm 11.18.0 accepts and byte-preserves producer-extension values at the
project root. The adapter therefore deep-clones unmodelled top-level values,
replays them only for `npm-3`, and preserves their source key placement; modeled
fields always win on collision. A detached-state or cross-format loss names
each key as `top-level:<key>` and strict conversion fails closed.
