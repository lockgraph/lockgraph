# `npm-1` — npm `package-lock.json` (lockfileVersion 1)

> Status: stable (adapter + flat-family round-trip suite).
> Updated: 2026-08-02
> Provenance: **Official**.

## Compatibility

### Writers — PM semvers that *emit* this format

| PM | semver range | Default? | How to opt in |
|----|--------------|:--------:|---------------|
| npm | `>=5 <7` | ✓ | — (only format these versions know) |
| npm | `>=7 <9` | – | `npm install --lockfile-version=1` |
| npm | `>=9`    | – | writer dropped |

### Readers — PM semvers that *install* from this format

| PM | semver range | Notes |
|----|--------------|-------|
| npm | `>=5` | all npm; `>=7` auto-migrates lockfile to v2 / v3 on next install |

> Verified through **npm 12**: the v1 *writer* stays dropped (npm 9+); npm 7–12
> read v1 but auto-migrate it to v2 / v3 on the next `npm install`, so a v1 lock
> does **not** round-trip frozen-clean under modern npm — emit v3 for npm 9+
> readers.

## File

- **Filename:** `package-lock.json` (or `npm-shrinkwrap.json` for shipped libs)
- **Encoding:** UTF-8 JSON, two-space indented, trailing newline.
- **Sibling files:** none required.

## Sources

- [npm v6 docs — package-lock.json](https://docs.npmjs.com/cli/v6/configuring-npm/package-lock-json)
  — schema reference for v1.
- [`lib/install/deps.js` at npm v6.14.18](https://github.com/npm/cli/blob/v6.14.18/lib/install/deps.js)
  — install path that reads / writes lockfileVersion 1 directly
  (pre-Arborist).
- [`shrinkwrap.js` at npm v9.9.4](https://github.com/npm/cli/blob/v9.9.4/workspaces/arborist/lib/shrinkwrap.js#L478-L481)
  — Arborist's read-path branches: `lockfileVersion === 1 ? defaultLockfileVersion : …` (npm 7+ migrates v1 on read).

## Schema sketch

```json
{
  "name": "<root>",
  "version": "1.0.0",
  "lockfileVersion": 1,
  "requires": true,
  "dependencies": {
    "<name>": {
      "version": "1.2.3",
      "resolved": "https://registry.npmjs.org/...",
      "integrity": "sha512-...",
      "dev": true,
      "optional": true,
      "requires": { "<dep>": "^1.0.0" },
      "dependencies": { /* nested in case of conflict */ }
    }
  }
}
```

## Capabilities

| Feature | Supported | Notes |
|---------|:---------:|-------|
| Workspaces (root + members)               | ✗ | conceptually pre-workspaces era |
| Workspace protocol                        | ✗ | |
| Peer-dep virtualization                   | ✗ | flat tree only |
| `npm:` alias                              | ~ | partial; needs `requires` rewriting |
| `git` / `github` protocols                | ~ | resolved URL stored in `version` |
| `file` / `link` / `portal`                | ~ | non-workspace `resolved` parses as a directory; native spelling replays exactly, canonical fallback uses `file:` |
| `patch:` protocol                         | ✗ | |
| Integrity hashes                          | ✓ | `sha512` (and legacy `sha1`) |
| `dev` / `optional` / `peer` separation    | ~ | per-entry flags, not separate buckets |
| Bundled deps                              | ✓ | `bundled: true` |
| Overrides / resolutions                   | ✗ | |

## Integrity

The model is the shared [`_common.md` §3 integrity model](./_common.md#3-integrity-model);
this is only how npm-1 *carries* it.

- Each dependency entry's `integrity` field is a Subresource-Integrity
  string parsed with `parseSri(…, 'sri')` and emitted with `emitSri`
  (shared `_npm-core.ts`). The hash is of the **tarball** bytes
  (`origin: 'sri'`).
- This is the **legacy** lockfile: modern entries carry `sha512-<base64>`,
  but older v1 locks commonly carry `sha1-<base64>` — both are preserved
  verbatim ([`_common.md` §3.0](./_common.md#30-algorithms-and-digest-encoding)).
- A space-joined multi-algorithm SRI is preserved in full as a multiset
  ([`_common.md` §3.5](./_common.md#35-the-multi-hash-case-and-the-equivalence-rule)).
- A value the model cannot reproduce — a member with no hash, such as a
  truncated sha512 — is written back byte for byte at its own install path, so two
  copies of one package keep their own values; `NPM_INVALID_INTEGRITY` names each
  copy's value and what in it has no hash. Only npm-1 output carries it
  ([`_common.md` §3.7](./_common.md#37-an-integrity-value-the-model-cannot-reproduce)).

> **Measured** · npm 6.14.18 · 2026-12-12 · `npm ci` fails on an entry whose integrity
> is a truncated sha512, invalid base64, or an unknown algorithm (short or full
> length), and installs an entry with a bad member beside a valid one. The same
> entries with no integrity install. `npm install` keeps every value as written.
> lockgraph 0.10.1 dropped the value without a diagnostic.
>
> lockgraph 0.10.1 also wrote the first copy's integrity at every install path of a
> package, so a copy written with another valid value lost it. Over the npm corpus,
> per-path values move 343 npm-1 locks, every one closer to its input: install paths
> whose integrity differs from the input fall from 21,562 to 8,767.

- A **bundled copy** (`"bundled": true`) gets `integrity` only if the input copy
  had one: npm writes a bundled copy without it
  ([npm §Integrity verification](../pm/npm.md#integrity-verification)). The rule
  is per install path, so on a same-format round trip each copy keeps its own value,
  or its absence. A regular copy of a package that is bundled elsewhere carries the
  package's integrity, including after a refurbish changes it.
- A bundled copy carries no `integrity` and no `resolved`. The package's integrity and
  resolution come from the first copy that has an integrity, or from the first copy
  read when none has one. A conversion to another format then keeps both. The
  `bundled` flag does not decide this: a lock can flag a copy `bundled` and still
  give it an integrity (2 of the 45,424 bundled copies in the corpus, both in one npm
  arborist test fixture), and that copy supplies it.
- A **git dependency** (`"version": "git://…#<sha>"`) is written without `integrity`,
  as npm 6 writes it. When the graph carries one, it is dropped and named:
  `NPM_GIT_INTEGRITY_OMITTED` (info) gives the value and the install path. A dropped
  checksum is never silent, even when npm drops it too.

> **Measured** · npm 6.14.18 · 2026-12-12 · over the 1,004 npm-1 corpus locks, a
> lockgraph round trip that wrote the package's integrity at every copy put one on
> 9,043 bundled copies in 336 locks, where npm 6 writes none. The only other integrity
> difference was the git case above (2 paths, 1 lock). Both are measured against
> `npm install --package-lock-only` in [npm](../pm/npm.md#integrity-verification).

## Per-copy fields

npm 6 writes `bundled`, `dev`, `optional`, `resolved`, `from` and `requires` on each
copy at its own install path, and two copies of one package can differ in each of
them. `requires` differs between copies in older locks: npm 5 wrote it as exact
versions, and npm 5.0 wrote none at all, keeping the dependency only as a nested
entry.

- **Same-format replay.** Each copy's six fields are written back as the input had
  them, keyed by install path: a flag the copy lacked is not added, a flag it had is
  not removed, and one copy's `resolved` or `requires` is never written onto another
  (an `http` and an `https` URL for one package stay apart). A copy written without
  `requires` gets none. Values are verbatim, including `"resolved": false` and a
  non-boolean flag such as `"bundled": "true"`. `from` is written right after
  `version`, where npm puts it.
- The flags replay while the node at that path keeps the name and version it had at
  parse. `resolved` and `from` replay while the node's resolution is also unchanged;
  after a refurbish changes it, the copy takes the node's new `resolved` and no
  `from`. `requires` replays while the node's dependencies (name, range and target
  of each) are the ones parsed; after a dependency changes, every copy takes the
  node's own `requires`.
- A node parsed from npm-1 but written at a path that had no copy keeps the flags
  its copies had.
- **Any other tree** (a lock converted from another format, or a node added since
  parse) gets the flags npm 6 writes, computed per copy from how the written tree
  reaches it:
  - `dev` when no path from the root reaches the copy except through a dev
    dependency;
  - `optional` when no path reaches it through regular dependencies alone;
  - `bundled` when its parent bundles it (`bundleDependencies`, or a `bundled`
    edge), or its parent is itself bundled. A bundled copy gets no `integrity` and
    no `resolved`.

  A copy reachable through both a dev and an optional dependency carries neither
  flag. `requires` is the node's own: each dependency's declared range.

> **Measured** · npm 6.14.18, npm 11.21.3 · 2026-12-13 · one project
> (`src/test/resources/fixtures/npm-flags`) with a production dependency, dev
> dependencies with their own dependencies, an optional dependency, a package that
> is both an optional dependency and a dependency of the dev-only `chalk`, and a
> bundling dependency. npm 6 writes `supports-color` and `has-flag` with neither
> flag (npm 11 writes `devOptional`), the dev subtree `dev`, the optional
> dependency `optional`, and the bundled copies `bundled` alone. lockgraph's
> npm-3 → npm-1 conversion of npm 11's lock writes the same flags on every package
> npm 6 writes once, and the same bundled copies.
>
> Over the 1,004 npm-1 corpus locks, a same-format round trip that wrote one set of
> flags per package added `bundled` on 25,371 copies, `optional` on 41,457 and
> `dev` on 10,491, and wrote another copy's `resolved` (or none) on 415. With
> per-copy replay, these four fields differ from the input in 0 install paths.
> lockgraph's converted `requires` equals npm 6's on all 13 packages npm 6 writes
> once in the fixture.
>
> **Measured** · npm 6.14.18 · 2026-12-13 · npm-1 corpus. One `requires` per package
> changed a range on 2,346 copies in 186 locks (in every case to the value another
> copy of the same package carried) and added `requires` to 1,776 copies in 31 locks
> that had none; all 74 `from` values, each on a git dependency, were dropped. npm 6's
> own `install --package-lock-only` keeps each copy's `requires`, its absence, and
> `from` as written (27 of 27, 27 of 27 and 3 of 3 sampled places), and `npm ci`
> accepts both forms. With per-copy replay, these fields differ from the input in 0
> install paths.

The converted placement itself is not npm 6's: a converted lock places each package
once and does not hoist a dependency of a non-root package, so a package npm 6
writes at two paths (a regular and a bundled copy) appears at one.

## Conversion inputs

Mostly self-contained: the lockfile encodes the full hoisted tree.

| Operation | Option | Required? | Effect when omitted |
|-----------|--------|:---------:|---------------------|
| Parse     | —                | none     | lockfile is the complete input |
| Stringify | `manifests['']`  | optional | source of root `name` / `version`; otherwise a neutral root is emitted and ordinary packages remain installable, but project certification still requires the exact manifest |

## Quirks

> Model terms used below — *graph*, *node*, *edge*, *peer virtualization*,
> *workspace* — are defined in
> [`_common.md` §4](./_common.md#4-reserved-vocabulary).

- Tree shape is **layout, not graph**: nesting in `dependencies` reflects the
  hoisted `node_modules` shape, not parent-child semantic edges.
- A package can appear multiple times at different paths; entries differ.
- Project-root authority comes only from a parse-captured native root or an
  explicit node with `workspacePath: ""`. A sole DAG root is an ordinary
  dependency, not project identity; rootless input receives a neutral root.
- `requires: true` at the root is a marker, not a value.
- `dev` and `optional` are per copy, and detection of what they mean for the
  package is non-local: parse treats a package as `dev` or `optional` when any
  copy is, or sits under such a copy, and that node-level view is what the rest
  of lockgraph reads. The writer still replays each copy's own flags
  ([Per-copy fields](#per-copy-fields)).
- `"resolved": false` is npm 5/6's own marker for "no resolution URL known".
  It is written for the bundled dependencies of an optional package — the
  `fsevents` subtree is the usual carrier — and is the only non-string
  `resolved` shape observed across a 1828-lock real-world corpus. Parse treats
  it as absent for the graph, exactly as npm's reader does; same-format replay
  writes it back at its install path, and the entry's `integrity` beside it is
  retained. Any other non-string `resolved` is also treated as absent but
  reports `NPM_BAD_ENTRY` against the entry's install path.
- A `requires` entry binds to the nearest installed copy, in npm's order: the
  entry's own nested `dependencies` first, then the `dependencies` the entry sits
  in, then each ancestor's, up to the top level. A nested copy under the entry
  itself therefore wins over a sibling or top-level copy of another version, and
  binds the edge even when no other copy exists. The npm-1 writer reads the
  written tree in the same order when it computes per-copy flags.

  > **Measured** · npm 6.14.18 · 2026-12-13 · npm-1 corpus (1,004 locks) and seven
  > locks installed with `npm ci`. A resolver that began at the entry's siblings
  > bound 90,743 of 985,666 distinct edges to another copy or dropped them, in 927
  > locks, and reported 7,258 unresolved `requires` entries. Binding in npm's order
  > gives 985,666 of 985,666 and 60 unresolved entries, all in one lock that lacks
  > those packages at every scope. Against the tree npm 6 installed, every edge the
  > lock decides matches (165 of 165, 9 of 9, 5 of 5, 1,301 of 1,301, 952 of 952,
  > 2,207 of 2,207 and 2,592 of 2,592; the deepest lock nests ten levels).
  > Packages installed from a bundled tarball that the lock does not record, and
  > `requires` entries the installed `package.json` does not declare, are not
  > decidable from the lock and are not counted.
- An entry in `requires` that cannot bind to any installed node is not an edge,
  but it is still a native declaration. Parse emits `NPM_UNRESOLVED_DEP` and
  retains the owner, dependency name, and range; stringify merges that fact
  back into the owner's `requires` block. Bound graph edges win on name
  collision. If a target output cannot retain the fact, its output reparse
  reports `COMPLETENESS_OUTPUT_UNRESOLVED_DECLARATION_DROPPED`; strict output
  rejects this as irreducible loss (there is no registry remedy for preserving
  an already-authored declaration).
- A `requires` or project-root edge takes its target identity from the selected
  installed entry, including that entry's own `resolved` source. It never
  inherits the consumer's source and never falls back to a bare
  `<name>@<version>` when the selected target is source-authored. Registry
  tarball identity is host-based: scheme, path, and query do not split one
  registry host, while the exact authored URL remains in `nativeResolution`
  and is replayed unchanged.
- Registry redirects are transport behaviour, not identity aliases. In
  particular, `registry.npm.taobao.org` and its successor
  `registry.npmmirror.com` remain distinct authored hosts: real locks carry
  both at once, including the same package/version in different installed
  scopes. The target entry binds each edge to the correct carrier without
  collapsing those nodes. The external npm corpus gate covers all 77 Chinese-
  mirror locks (77 parsed, zero mirror-specific seal failures), and a real
  taobao-authored npm-1 lock is round-tripped before npm verifies the emitted
  bytes with `npm ci`. This proves that npm accepts our emitted bytes, not that
  npm would author the same full file, so the oracle pins the authored
  dependency carrier and exact URLs.
- Same-format replay writes back exactly the root `name` and `version` the
  source recorded. A source without them (npm 5/6 writes none for a project
  whose manifest has none) replays without them; the canonical root
  placeholders `.` and `0.0.0` never reach the output.
- **Emitted in `json-stringify-nice` key order** — the same serialiser arborist
  uses for v2/v3 (npm's `swKeyOrder` was designed to match npm 5/6's historical
  order). Key order is therefore a property of the format, not of the writer:
  reproducing npm 6's output means reproducing that serialiser. See
  [npm-2 Quirks](./npm-2.md#quirks).

## Degradation rules

| Feature | Action |
|---------|--------|
| Workspaces | **fail** — emitting npm-1 from a workspace graph is unsafe |
| Peer virtualization | **flatten** — keep one instance, warn |
| Patches | **strip** with diagnostic |

For an npm-4 source, the native raw-SRI / path patch carrier and manifest
extension fingerprints / applied provenance have no npm-1 carrier. Non-strict
conversion reports both losses (while retaining representable effective graph
edges); strict projection rejects.

For a yarn-berry-v10 source, npm-1 also cannot retain Berry patch,
peer-virtual, condition, workspace, or deeply hoisted edge semantics. Its SRI
field cannot reuse a Berry zip checksum; output omits that digest and reports
the structured projection loss. The reverse direction synthesizes the v10
preamble but requires artifact bytes for a target-native Berry checksum.

The complete matrix applies the same calibrated boundary to yarn-berry-v4
through v8: Berry → npm-1 loses some nested-tree edges, canonical resolution
URLs, tarball payload metadata, and patch slots; npm-1 → Berry preserves the
representable graph, synthesizes the destination preamble, and omits SRI rather
than relabelling it as a Berry checksum. The npm-1 ↔ pnpm-v{5,6} cells are also
pinned: npm-1 → pnpm rekeys the root workspace id, while pnpm → npm-1 loses
unrepresentable edges, peer virtualization, tarball metadata, and any patch
slot the source graph carries.

## Fixtures

See the test-bench fixtures under [`src/test/resources/fixtures/`](../../../src/test/resources/fixtures) — `lockfiles/<case>/<format>.lock` for canonical per-case locks (`npm run build:fixtures`), `real-world/` for whole-project samples.

## Open questions

> **Open:** how do we round-trip `git+ssh://` URLs whose hash isn't in the
> npm registry — store the git ref or the resolved tarball URL?

## Unknown top-level extension keys

Pinned npm 6.14.18 accepts and byte-preserves producer-extension values at the
project root. The adapter therefore deep-clones unmodelled top-level values,
replays them only for `npm-1`, and preserves their source key placement; modeled
fields always win on collision. A detached-state or cross-format loss names
each key as `top-level:<key>` and strict conversion fails closed.
