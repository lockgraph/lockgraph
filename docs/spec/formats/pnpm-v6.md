# `pnpm-v6` — pnpm `pnpm-lock.yaml` (lockfileVersion 6.x)

> Status: stable (adapter + pnpm-flat round-trip suite; collapsed-root + `@`-id grammar covered).
> Updated: 2026-08-01
> Provenance: **Source-only**.

## Compatibility

### Writers — PM semvers that *emit* this format

| PM | semver range | Default? | How to opt in |
|----|--------------|:--------:|---------------|
| pnpm | `>=7 <9` | ✓ | bumps `6.0`, `6.1` inside this window |

### Readers — PM semvers that *install* from this format

| PM | semver range | Notes |
|----|--------------|-------|
| pnpm | `>=7` | older pnpm cannot read the new `name@ver` package-id grammar |

## File

Same as [pnpm-v5](./pnpm-v5.md#file).

## Sources

- [`pnpm/spec/lockfile/6.0.md`](https://github.com/pnpm/spec/blob/master/lockfile/6.0.md)
  — official schema spec for 6.0; primary evidence for the package-id
  grammar shift (`/foo@1.0.0` instead of `/foo/1.0.0`).
- See also [pnpm-v5 sources](./pnpm-v5.md#sources) for shared
  references (types, lockfile package, migration converters).

## Schema sketch

```yaml
lockfileVersion: '6.0'

settings:
  autoInstallPeers: true
  excludeLinksFromLockfile: false

importers:
  .:
    dependencies:
      foo:
        specifier: ^1.0.0
        version: 1.0.3

packages:
  /foo@1.0.3:                     # NOTE: '@' separator, not '/'
    resolution: { integrity: ... }
```

## Capabilities

Same matrix as [pnpm-v5](./pnpm-v5.md#capabilities). Schema cleanup, not
expressiveness change.

## Integrity

Identical to [pnpm-v5](./pnpm-v5.md#integrity): each `packages` entry carries
`resolution: { integrity: sha512-… }` (`origin: 'sri'`, tarball digest),
parsed/emitted via the shared `_pnpm-flat-core.ts` (`parseSri` / `emitSri`)
under the [`_common.md` §3 model](./_common.md#3-integrity-model). A value the
model cannot reproduce is written back byte for byte, as in pnpm-v5.

> **Measured** · pnpm 8.15.9 · 2026-12-12 · a frozen install fails on an entry whose
> integrity is a truncated sha512, invalid base64, an unknown algorithm, or a bad
> member beside a valid one. `pnpm install` keeps every value as written. lockgraph
> 0.10.1 dropped the value and the `resolution` line, and pnpm crashed on the result.

## Conversion inputs

Same as [pnpm-v5](./pnpm-v5.md#conversion-inputs).

## Quirks

Compared to v5:

- Root authority and neutral-importer synthesis inherit the
  [pnpm-v5 rule](./pnpm-v5.md#quirks); DAG reachability is not project identity.
- A workspace importer's dependency key is its **declared manifest slot**, not
  the target importer directory or package-node name. The adapter retains that
  slot independently from the `link:<dir>` resolution and re-emits both.
- Whenever the graph already holds a representable local-directory package,
  stringify emits `resolution: {directory: <dir>, type: directory}`; the type
  tag is required for pnpm to treat the payload as a directory rather than a
  tarball. This does **not** close the separate native pnpm 5–8 input gap: those
  producers key local packages as bare `file:<dir>`, which the current v6
  packages-key parser still rejects with `PNPM_BAD_ENTRY` (see below).
- A `packages` entry may carry `optional: true`, written last, after `dev`. v6
  keeps the resolved tree inline, so the `packages` entry **is** the
  authoritative record and the bit lives there rather than in a separate
  snapshots block. It is not implied by `os` / `cpu` / `libc`: those gates answer
  whether a package is *eligible* on the current platform, while `optional`
  answers whether failing to materialise an eligible entry is *soft*. See the
  [pnpm-v9 rule](./pnpm-v9.md#optional-on-a-snapshot-entry) for the measured
  installer consequence, which is the same on this generation.
- A `packages` entry may carry `requiresBuild: true`, written before `dev`.
  pnpm uses this source-authored bit to record pending dependency build scripts;
  it is not derivable from `hasBin` or other package metadata. Same-format
  replay preserves the bit, and absence remains absence. This is the same
  inline carrier as [pnpm-v5](./pnpm-v5.md#requiresbuild-on-a-package-entry).
- A quoted decimal scalar is a **string** and a bare one is a **number**; the
  codec preserves that distinction in every scalar context, including keys.
  A dependency range that looks numeric (`'8'`) must stay quoted or a frozen
  install rejects the lock — see the
  [pnpm-v5 rule](./pnpm-v5.md#numeric-looking-scalars-carry-a-yaml-type).
- The value of a dependency under an alias is the key of the package, with its leading
  slash: `al: /leaf@1.0.0`. [pnpm-v9](./pnpm-v9.md#npm-aliases) has no slash there.
- The id of a patched package has its `patch_hash` before the peers, as in
  `/kit@1.0.0(patch_hash=…)(host@1.0.0)`. Unlike in v9, the ids of the packages that bind it
  as a peer do not repeat the hash. Its entry has `patched: true`.
- What the lock records stays [after an edit](./pnpm-v9.md#after-an-edit).
- Package ids switch from `/<name>/<ver>` to `/<name>@<ver>` (and
  `/<name>@<ver>(peer@x)` for virtualised). Easier to read; trivial to migrate.
- `importers.<path>.dependencies.<name>` is now an object `{specifier, version}`
  instead of a plain version string.
- New top-level `settings` block reflecting `pnpm` config that affects resolution.
- `time` block deprecated.
- A top-level `packageExtensionsChecksum:` scalar (pnpm's frozen-compared digest of
  the effective `packageExtensions` config) is preserved verbatim via the shared
  `_pnpm-flat-core.ts` — see the [pnpm-v9 note](./pnpm-v9.md#packageextensionschecksum-frozen-compare-digest)
  for why dropping it breaks `--frozen-lockfile`. Emitted after `overrides:`.
- A top-level `patchedDependencies:` block (`name@version → {hash, path}`) is likewise
  preserved verbatim via the shared core — see the
  [pnpm-v9 note](./pnpm-v9.md#patcheddependencies-patch-file-declarations). Emitted
  after `packageExtensionsChecksum:`.
- Importer and inline package declarations that do not bind are retained as
  structured `PNPM_UNRESOLVED_DEP` facts (owner, kind, name, specifier,
  resolved value, and native channel) and merged back into their original
  blocks. Bound graph edges remain authoritative. A target output that drops a
  retained fact fails strict projection with
  `COMPLETENESS_OUTPUT_UNRESOLVED_DECLARATION_DROPPED`; the loss is irreducible
  and has no registry remedy.
- An INLINE `packages[*].dependencies` value may be `link:<dir>` — a
  workspace-directory reference resolved against the lockfile directory. v6
  shares the v9 handling verbatim (bind for a local `file:` consumer;
  `PNPM_WORKSPACE_LINK_PEER_BOUND` / `PNPM_WORKSPACE_LINK_EDGE_DROPPED`
  otherwise): see the
  [pnpm-v9 note](./pnpm-v9.md#link-inside-a-snapshots-dependency-block). One
  v6-only wrinkle: pnpm 6–7 key a local directory package as a bare
  `file:<dir>` (no leading slash, no `@version`), which the packages-key grammar
  rejects with `PNPM_BAD_ENTRY` — so the local-consumer branch is currently
  unreachable on v6 input and every v6 `link:` slot takes one of the
  published branches.

## Degradation rules

Same as [pnpm-v5](./pnpm-v5.md#degradation-rules).

For an npm-4 source, the native raw-SRI / path patch carrier is not a pnpm
patch declaration, and npm manifest-extension fingerprints / applied provenance
have no pnpm-v6 carrier. Non-strict conversion reports both losses (while
retaining representable effective graph edges); strict projection rejects.

For yarn-berry-v10 interchange, pnpm-v6 re-encodes peer virtualization but
uses a different workspace identity convention and a tarball-SRI integrity
origin. The calibrated v10 cell records workspace rekeying and tarball payload
loss; the reverse cell records peer-virtual and tarball payload loss. Missing
target integrity is reported and never fabricated.

The complete matrix pins the same directional profile for yarn-berry-v4
through v8: Berry → pnpm-v6 rekeys workspace ids and loses cross-sidecar
tarball metadata; pnpm-v6 → Berry flattens peer-virtual ids, loses tarball
metadata, and synthesizes the destination preamble. The npm-{1,2} cells are
also contract-backed. npm-1 → pnpm-v6 rekeys the root workspace id; the reverse
loses nested-tree edges, peer virtualization, tarball metadata, and patch
slots. npm-2 → pnpm-v6 rekeys workspace ids and loses tarball metadata; the
reverse flattens peer-virtual ids. Integrity remains tarball SRI across
npm/pnpm.

## Fixtures

> **TBD:** generate.

## Open questions

> **Open:** is `settings.autoInstallPeers` resolution-affecting (it changes
> what gets installed)? If yes, parsing without it loses information.

## Unknown top-level extension keys

Pinned pnpm 8.15.9 accepts and byte-preserves producer-extension values at the
project root. The adapter deep-clones such values, replays them only for
`pnpm-v6`, and preserves their source key placement; modeled fields always win
on collision. Detached-state and cross-format losses name every
`top-level:<key>` and strict conversion fails closed.
