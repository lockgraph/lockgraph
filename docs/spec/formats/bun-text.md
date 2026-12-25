# `bun-text` — bun `bun.lock`

> Status: stable (adapter + round-trip tested; two lockfile generations, both pinned).
> Updated: 2026-09-03
> Provenance: Official (since Bun 1.2).

**Primary bun target** — audit-friendly, human-readable; all bun-related
work in v1 starts and stays here.

## Compatibility

### Writers — PM semvers that *emit* this format

| PM | semver range | Default? | How to opt in |
|----|--------------|:--------:|---------------|
| bun | `>=1.2 <1.4` | ✓ | text default since 1.2 |
| bun | `>=1.4` | – | only onto an EXISTING v1 lock, which it leaves at `1`; a NEW lock is [`bun-text-v2`](./bun-text-v2.md) |
| bun | `>=1.1 <1.2` | – | `bun install --save-text-lockfile` (verify exact minor of intro) |

### Readers — PM semvers that *install* from this format

| PM | semver range | Notes |
|----|--------------|-------|
| bun | `>=1.1` | every released text reader accepts generation 1, 1.4 included |

## File

- **Filename:** `bun.lock`
- **Encoding:** UTF-8, JSONC-flavoured (allows trailing commas + comments).
  Indented two spaces.
- **Sibling files:** none required. Legacy binary `bun.lockb` is not a
  registered format, parser, writer, or detector in lockgraph; migrate it with
  bun's own tooling before using this adapter. See
  [`bun-binary.md`](./bun-binary.md).

## Sources

- [Bun docs — Lockfile](https://bun.com/docs/pm/lockfile)
  — current schema reference for `bun.lock`.
- [Bun blog — Bun's new text-based lockfile](https://bun.com/blog/bun-lock-text-lockfile)
  — narrative for the introduction: text format added in Bun 1.1.39
  via `--save-text-lockfile`, became default in 1.2.
- [`src/install/lockfile.zig` on main](https://github.com/oven-sh/bun/blob/main/src/install/lockfile.zig)
  — `text_lockfile_version: TextLockfile.Version = TextLockfile.Version.current;` defines the writer pin.

## Schema sketch

```jsonc
{
  "lockfileVersion": 1,
  "workspaces": {
    "": { "name": "<root>", "dependencies": {...} },
    "packages/app": { "name": "@scope/app", "dependencies": {...} }
  },
  "overrides": { "lodash": "4.17.21", "@types/node": "20.0.0" },
  "packages": {
    "foo": ["foo@1.0.3", "", { /* inner deps */ }, "<integrity>"],
    "react": ["react@18.0.0", "", { ... }, "sha512-…"],
    "@scope/app": ["@scope/app@workspace:packages/app"]
  },
  "patchedDependencies": { "foo@1.0.3": "patches/foo.patch" },
  "trustedDependencies": ["esbuild"]
}
```

Each `packages[name]` entry is a positional array — bun-specific encoding.
The regular-package tuple is **4 slots, `[id, "", inner, integrity]`**:
`id` (`<name>@<version>`), an **always-empty registry-marker slot** (`""`
for the default npm registry), the `inner` deps object
(`dependencies` / `optionalDependencies` / `peerDependencies` / `bin` / `os`
/ `cpu`), then the SRI `integrity` string. A workspace member is the
degenerate **1-slot** tuple `["<name>@workspace:<path>"]`. A `file:`, `link:`,
`github:` or git package has no registry slot: `[id, inner]`, or
`[id, inner, <commit>]` for git (see Quirks). Trailing slots are
NOT freely omissible the way an early `[id, integrity, deps, extras]` reading
implied — `integrity` lives in slot **3** (0-based), not slot 1. Top-level
block order through `packages` (`lockfileVersion`, `workspaces`,
`overrides`, `packages`) is corroborated by the real-world corpus fixtures;
the trailing pair (`patchedDependencies`, `trustedDependencies`) and their
position after `packages` are adapter-chosen and not yet corroborated against
a real bun emit that carries them — confirm against bun's `lockfile.zig`
writer before relying on byte-exact same-PM round-trip of those two blocks.

## Capabilities

| Feature | Supported | Notes |
|---------|:---------:|-------|
| Workspaces                                | ✓ | top-level `workspaces` map keyed by path |
| Workspace protocol (`workspace:*`)        | ✓ | first-class |
| Peer-dep virtualization                   | ✗ | peers are **declarative** in each package's inner `peerDependencies` — no peer-virt nodes on disk; inbound `peerContext` flattens on emit (`BUN_TEXT_PEER_VIRT_FLATTENED`) |
| `npm:` alias                              | ✓ | |
| `git` / `github` protocols                | ✓ | |
| `file` / `link` / `portal`                | ~ | `file:`, `link:` supported; `portal:` is yarn-only |
| `patch:` protocol                         | ~ | top-level `patchedDependencies` map round-trips verbatim; the per-node `Node.patch` recipe form is NOT projected to it (drops with `RECIPE_FEATURE_DROPPED`) |
| Integrity hashes                          | ✓ | sha-family in positional slot **3** (`[id, "", inner, integrity]`), read/emitted as the SRI multiset (`_common.md` §3) |
| `dev` / `optional` / `peer` separation    | ✓ | manifest mirror in `workspaces`; peer-deps are declarative (no peer-virt nodes) |
| Bundled deps                              | ~ | an entry marked `"bundled": true` under its consumer's key; read, replayed, and written for a package an edit adds. Conversion from another format drops the mark with `RECIPE_FEATURE_DROPPED` |
| Overrides / resolutions                   | ✓ | top-level `overrides` block (npm-shaped, flat `{name: target}` or nested); round-trips verbatim, accepts caller `StringifyOptions.overrides` (audit-fix write path), and surfaces canonically via `overridesOf(graph)` |
| `trustedDependencies`                     | ✓ | top-level allowlist; round-trips verbatim (load-bearing for reproducibility) |

## Integrity

The model is the shared [`_common.md` §3 integrity model](./_common.md#3-integrity-model);
this is only how bun-text *carries* it.

- Integrity is the **4th slot (index 3)** of a regular-package positional
  tuple: `["<name>@<version>", "", <inner>, "<integrity>"]`. The slot is a
  Subresource-Integrity string (normally `sha512-<base64>`), parsed with
  `parseSri(…, 'sri')` and emitted with `emitSri` (`bun-text.ts`). The hash
  is of the **tarball** bytes (`origin: 'sri'`).
- The slot is **read only when present and non-empty** (`raw[3]` is a
  string of length > 0); a workspace member is the degenerate 1-slot tuple
  and carries no integrity. A tuple with no registry slot, `[id, inner,
  "<integrity>"]`, carries it in slot 2, and parse reads it there when it is a
  well-formed SRI (see Quirks). On emit, a node with no tarball-origin hash
  writes `""` in slot 3 (the slot is positional and not freely omissible).
- A space-joined multi-algorithm SRI is read in full as a multiset
  ([`_common.md` §3.5](./_common.md#35-the-multi-hash-case-and-the-equivalence-rule)),
  and an entry the lock already had is written back as it was. A new entry gets
  one hash, the strongest: given a registry manifest whose integrity is
  `sha512-… sha1-…`, bun 1.3.14 writes `""` and bun 1.4.5 writes the sha512.
- A value the model cannot reproduce — a member with no hash, such as a
  truncated sha512 — is written back byte for byte, because bun output replays
  the package tuple. `BUN_TEXT_INVALID_INTEGRITY` names what has no hash; other
  targets drop it
  ([`_common.md` §3.7](./_common.md#37-an-integrity-value-the-model-cannot-reproduce)).

> **Measured** · bun 1.3.14 · 2026-12-12 · `bun install --frozen-lockfile` refuses an
> entry whose integrity is a truncated sha512 (`Integrity check failed`), and
> installs one with invalid base64, an unknown algorithm or a bad member beside a
> valid one; `bun install` then rewrites those values. lockgraph 0.10.1 already wrote
> every case back byte for byte; only its diagnostic said the value was dropped, and
> a bad member beside a valid one went unnamed.

## Conversion inputs

| Operation | Option       | Required?      | Effect when omitted |
|-----------|--------------|:--------------:|---------------------|
| Parse     | —            | none           | top-level `workspaces` block enumerates members |
| Stringify | `overrides`  | optional       | caller-supplied canonical `OverrideConstraint[]` projected into the top-level `overrides` block (npm grammar). Omit ⇒ the verbatim parse-time block is re-emitted; explicit `[]` ⇒ suppress it. The audit-fix write path. |

## Quirks

- Positional array encoding for regular `packages` entries — **4 slots,
  `[id, "", inner, integrity]`**: `id` = `<name>@<version>`; slot 1 is an
  always-empty registry-marker (`""` = default npm registry); `inner` is the
  deps/`bin`/`os`/`cpu` object; `integrity` is the SRI string. Workspace
  members are the 1-slot tuple `["<name>@workspace:<path>"]`. The `integrity`
  hash is in slot **3**, NOT slot 1 — an earlier `[id, integrity, deps, extras]`
  reading was wrong.
- A `packages` key is the package's install directory under the hoisted
  linker: `a/b` is `node_modules/a/node_modules/b`, and `ws/b` is
  `node_modules/b` inside the workspace whose `packages` key is `ws` (a
  workspace's key is its name). A scoped name (`@s/n`) is one segment. A
  dependency of the entry at key `K` binds to the first of `K/<dep>`, then
  `<parent of K>/<dep>`, and so on up to the top-level `<dep>`. A workspace's
  manifest dependencies start from the workspace's own key, and the root
  workspace's from the top level. This is the order Node's resolver walks
  the installed tree. A workspace ref's key counts like any other: bun links
  the workspace there, so a plain range (not `workspace:`) that finds it binds
  to the workspace, whether the consumer is a package or another workspace.
- A single `<name>@<version>` may appear under multiple `packages` keys — via
  npm-alias siblings (e.g. `string-width` + `string-width-cjs`) and as copies
  under different consumers. Each copy resolves its dependencies from its own
  key, so two copies of one version can bind a dependency to different
  versions; parse adds the edges of every copy, once each. Emit writes one
  tuple per `<name>@<version>` unless the parsed `packages` block is replayed
  unchanged.

  > **Measured** · bun 1.4.5 and 1.3.14 · 2026-12-13 · bun-text corpus (169 locks)
  > and nine locks installed with `bun install --frozen-lockfile --linker hoisted`.
  > A lookup that went from an entry's own nested keys straight to the top level,
  > skipping the keys in between and the workspace's own key, and that gave only
  > the first copy of a version its edges, and that skipped workspace keys,
  > differed from this order in 62 locks (90,001 of 91,670 distinct edges
  > matched; 1,235 bound to another copy). Against the trees bun installed in
  > fourteen of those locks, every edge now matches. In one corpus lock a
  > registry package has the same `<name>@<version>` as a workspace member, and
  > the two share a NodeId.
- A `file:`, `link:`, `github:` or git entry has no registry slot. Its tuple is
  `[id, inner]`, or `[id, inner, <commit>]` for git, so parse reads `inner`
  from slot 1. Bun records such a package's `devDependencies` in `inner` and
  installs them, so they become `dev` edges.

  > **Measured** · bun 1.3.14 and 1.4.5 · 2026-12-13 · a project depending on
  > `file:./lib`, where `lib` declares one dependency and one dev dependency:
  > both appear in `lib`'s tuple and both are installed. Before the fix, every
  > dependency of these entries was dropped: 76 edges from 14 packages in 6
  > corpus locks.
- A tuple with no registry slot may carry an integrity in slot 2:
  `[id, inner, "<integrity>"]`. Parse reads slot 2 as the integrity when it is
  a well-formed SRI; a git tuple's slot 2 is a commit and is never read as
  one. Same-format emit replays the tuple as written.

  > **Measured** · bun 1.3.14 and 1.4.5 · 2026-12-13 · neither accepts this
  > shape. bun 1.3.14 reports `InvalidPackageInfo` and 1.4.5 `InvalidLockfile`
  > at slot 1, then both ignore the lock and resolve again. The only corpus
  > lock with it is a hand-written turborepo test fixture (three registry
  > tuples). The checksums are in the lock, so parse keeps them.
- An `npm:` alias is carried by the **declared name**, never by the target. bun
  keys the dependency map, and the `packages` entry itself, under the declared
  name (`"pm-x": "npm:@yarnpkg/cli-dist@4.17.1"` alongside
  `"pm-x": ["@yarnpkg/cli-dist@4.17.1", …]`) while the tuple id slot holds the
  canonical `<name>@<version>`. That declared name is not recoverable from the
  target node, so parse retains it in `attrs.alias` whenever it differs from
  the resolved package name, and both emit paths (`workspaces` manifests and
  `packages` inner blocks) key by `attrs.alias` before falling back to the
  package name. Dropping it produces a lock whose `workspaces` key and
  `packages` key disagree, which bun rejects with
  `Failed to resolve root prod dependency` under `--frozen-lockfile`.
  Because `attrs.alias` is the 4th component of edge identity, it is also what
  lets one consumer declare the same target twice — canonically and under an
  alias, as `metro-source-map` does with
  `@babel/traverse--for-generate-function-map` — without the two declarations
  colliding as a duplicate edge at seal.
- A copy written without its parse-time `packages` key (a cross-format
  projection, a copy a mutation moved to a new version) goes under its name
  when that key is free. When the name is taken at the top level, by another
  version or by a workspace of the same name, it goes under its consumer,
  `<consumer key>/<name>`, as bun nests it. That needs a single consumer whose
  key is known (a workspace member, or a package with a parse-time key);
  otherwise the key is `<name>@<version>`, which bun cannot find from a
  consumer. This applies to conversion only; an edited lock follows the
  placement rules below.
- A `packages` key is the directory bun hoists the package to, so an aliased
  dependency is keyed by its alias. When no parse-time key survives
  (cross-format projection, mutator-minted node) the emitter takes that key
  from the edges, and only when **every** incoming declaration agrees on the
  same alias — a node also reached under its canonical name needs the two
  `packages` entries bun would write, which the one-entry-per-node emit shape
  cannot express.
- A `workspaces` entry mirrors the project manifest and **omits what that
  manifest omits**. `name` is absent for a project whose package.json has no
  name, and `version` is absent for a member with no version — bun does not
  substitute a placeholder. Parse fills the canonical defaults (`''` and
  `'0.0.0'`) so the node has an identity, so emit must suppress exactly those
  two synthesized values: writing them back would ADD lines the producer never
  wrote. Suppression is identity-safe only because a reparse re-derives the
  same defaults, and it applies only when a parse-time manifest is on hand to
  prove the omission — a cross-format projection knows of no omission and emits
  both keys. Entry key order is `name`, `version`, `bin`, `dependencies`,
  `devDependencies`, `optionalDependencies`, `peerDependencies`,
  `optionalPeers`; `name` leads in every corpus entry that has one, at every
  `lockfileVersion` and `configVersion`.
- A `workspaces` entry key this adapter does not model (`bin`, `optionalPeers`,
  and whatever bun ships next) rides the same **verbatim carrier** as an unknown
  project-level key — captured at parse, merged behind the modelled output at
  emit, and restored to the position the producer wrote it in. It is
  deliberately NOT given a modelled field: a modelled field would assert the
  concept projects to other lockfiles, and `bin` has nothing to project — it
  means nothing in a `deno.lock`. Like every verbatim carrier it is same-format
  only, and each captured key is named as an adapter-state subject
  (`workspace[<path>]:<key>`) so a cross-format projection declares it as a
  loss rather than dropping it silently.
- Top-level key schedule: `lockfileVersion`, `configVersion`, `workspaces`,
  `patchedDependencies`, `trustedDependencies`, `overrides`, `packages`.
  **`packages` is last in all 173 corpus locks**; the reproducibility blocks sit
  between `workspaces` and it, never after. Both of those blocks replay in the
  order the project authored them — they are verbatim carriers, and
  `trustedDependencies` is an allowlist rather than a set to normalise, so
  sorting them would rewrite the producer's schedule rather than replay it.
- Arrays take their style from their container. A `packages` entry value is a
  positional tuple and stays inline; an array valued by any other multi-line
  object (top-level `trustedDependencies`, a workspace entry's `optionalPeers`)
  is written one element per line with the same trailing comma the surrounding
  object uses. Inside an INLINE object (a package's inner block), a package's
  `os` and `cpu` lists are padded on one line with a trailing comma,
  `[ "linux", "darwin", ]`, while every other list there stays compact,
  `"optionalPeers": ["a", "b"]`. A single `os` or `cpu` value is a string, not
  a list.

  > **Measured** · bun 1.3.14 and 1.4.5 · 2026-12-13 · a fresh install of
  > `onnxruntime-node@1.15.1` writes `"os": [ "linux", "win32", "darwin", ]`.
  > A write-enabled install rewrites a compact `["linux", "win32", "darwin"]`
  > to the padded form; `--frozen-lockfile` accepts both. In the corpus, all 11
  > multi-value `os`/`cpu` lists (5 locks) are padded and all 2,157 non-empty
  > `optionalPeers` lists are compact. No lock or fresh install has a
  > multi-value `libc`: a package that lists both gets no field. A single `libc`
  > is a string (bun 1.4.5).
- **Placement of `packages` entries.** bun rebuilds the whole tree from the
  resolved graph each time it writes a lock, so one edited dependency can move
  entries that no edit touched. The tree is built breadth-first:
  1. The root comes first. Its dependencies include every workspace member.
  2. A package's dependencies are visited by kind (workspace member, `dev`,
     `optional`, `dependencies`, `peer`), then by name.
  3. A dependency rises to the top level. When a directory on the way holds
     another package under its name, it stays directly under its consumer
     instead, never at a level in between. When that directory holds the same
     package, nothing is added.
  4. A peer accepts a version in its range, and any version the root itself
     declares.
  5. A `file:` directory always stays under its consumer. A bundled dependency
     stays there too, and nothing it needs rises above that consumer.

  Keys are written by depth, then by parent key, then by name.

  > **Measured** · bun 1.3.14 (`bun-text`) and 1.4.5 (`bun-text-v2`) · 2026-12-24 ·
  > 173 corpus locks, each rewritten with `bun install --lockfile-only` by the
  > bun of its generation (one did not install). The rules give every key of
  > the 172 results. The kind order was measured pairwise in two-package
  > projects against a local registry, the same in both versions.
- **An edited lock** (`modify`, `complete`, `enrich`, `mutate`) starts from the
  entries it had. Emit computes the tree above for the graph as parsed and as
  edited, and applies only the difference to the lock's keys, so a key that an
  older bun placed elsewhere stays unless the edit is about it. An entry that
  stays keeps its tuple; only a registry slot, dependency block, integrity or
  manifest field (`os`, `cpu`, `bin`, ...) that the edit changed is replaced.
- **A new entry** gets the fields bun copies from the registry manifest, in this
  order: `dependencies`, `optionalDependencies`, `peerDependencies`,
  `optionalPeers`, `bundled`, `os`, `cpu`, `libc`, `hasInstallScript`, `bin`.
  bun 1.3 writes neither `libc` nor `hasInstallScript`, so `bun-text` output
  omits them and `bun-text-v2` output has them. Neither version records
  `engines`, `funding`, `license` or `deprecated`. A peer that only
  `peerDependenciesMeta` names gets the range `*`.
- `os` and `cpu` are sets over the platforms bun knows. bun writes the shorter of
  the members and the others with `!`, in its own order; `"none"` when no known
  platform is left; and no field when every platform is.

  > **Measured** · bun 1.3.14 and 1.4.5 · 2026-12-24 · fresh installs from a local
  > registry serving one manifest per case. `bun install` of 1.4.5 leaves a
  > version 1 lock without `libc` and `hasInstallScript` unchanged.
- **A required peer needs an entry.** bun refuses to read a lock in which a
  package's required peer resolves to nothing
  (`Failed to resolve peer dependency`), and then ignores the whole file. Emit
  leaves such a peer out of a new entry and reports `BUN_TEXT_PEER_DROPPED`, which
  strict output refuses.

  > **Measured** · bun 1.3.14 · 2026-12-24 · an npm lock of `microsoft/vscode` whose
  > `@microsoft/applicationinsights-channel-js` needs an absent `tslib`.
- A `workspaces` entry's `peerDependencies` is DATA, not graph edges — parse
  routes it to the same sidecar stash as a package inner block's peer block
  (bun models no peer-virt nodes), so no `peer` edge is left behind. The
  workspaces emit path therefore recovers it from that stash, exactly as the
  inner-block path does; a graph `peer` edge from a cross-format source takes
  precedence and the stash fills only what the graph cannot carry.
- Entries of the top-level `packages` block are separated by **one blank
  line**; no other block is. There is no blank line before the first entry or
  after the last, never two in a row, and a single-entry block is dense. The
  rule is unconditional — it is **not** a `configVersion` era. Across the
  real-world corpus every lock with two or more `packages` entries separates
  all of them, at `configVersion` absent, `0`, and `1` alike; the committed
  `lockfiles/*/bun-text.lock` fixtures, produced by an older
  `configVersion`-less bun, separate them too. The only corpus counter-example
  is a hand-authored turborepo integration fixture, not producer output —
  identifiable by its 3-slot multi-line `packages` tuples and its complete
  absence of trailing commas, neither of which bun emits.
- `lockfileVersion` for bun-text refers to bun's own text-format generation,
  unrelated to the npm integer of the same name — which is why bun's `2` and
  npm-2's `2` collide on detection (see below). Real-world `bun.lock` files also
  carry a sibling `configVersion` integer. Replay preserves it, including its absence.
  A lock converted from another format gets the value bun's own migration would write
  ([`bun.md`](../pm/bun.md)): `1` for a single package; for a workspace, `0` from npm or
  Yarn Classic, `1` from pnpm, the explicit layout when one is known, and otherwise a
  deferral (`BUN_TEXT_LAYOUT_UNKNOWN`).
- **This id is generation 1 only.** Generation 2 is its own format,
  [`bun-text-v2`](./bun-text-v2.md) — the id is what selects the integer, so each
  parses only its own and emits only its own, and a graph moves between them by naming
  the target. Early text locks with `lockfileVersion: 0` exist in released Bun builds
  but are not supported and fail closed.
- `lockfileVersion: 2` shipped in **bun 1.4.0**. Measured against 1.3.14 and 1.4.0
  on a project exercising workspaces, an alias, `overrides`, optional and peer
  dependencies with `peerDependenciesMeta`, `trustedDependencies` and the
  `workspace:` protocol, **the two generations are byte-identical apart from that
  integer** — the schema did not change. The generations coexist rather than
  supersede:

  | | `--frozen-lockfile` | write-enabled |
  |---|---|---|
  | bun 1.3.14 reading a v2 lock | **refused** | rewrites it down to `1` |
  | bun 1.4.0 reading a v1 lock | accepted | leaves it at `1` |

  So a v1 lock stays v1 under bun 1.4 and only a newly created lock is a 2.
  Emitting `1` for a v2 source would be a rewrite the producer never performs,
  which is why the version rides the sidecar. A graph with no bun provenance
  still defaults to `1`.
- **Detection collides with npm-2 from bun 1.4 on**, because npm has used the
  integer 2 since npm 7. The `workspaces` key does not separate them by text
  either: npm carries the same key NESTED inside `packages[""]` in its object
  form (`{"packages": ["apps/*"]}`), which six real npm locks in the scraped
  corpus do. Only the TOP-LEVEL position distinguishes the families, so `check`
  parses and looks there. A document that carries all three bun markers but does
  not parse keeps the claim, so a malformed bun lock still reaches bun's own
  error rather than going undetected.
- JSONC parser must tolerate trailing commas and line comments.
- The empty-string workspace key (`""`) is the root project.
- A workspace member and an installed package can share one
  `<name>@<version>`. A member with no `version` is `<name>@0.0.0`, and so is
  a registry package `<name>@0.0.0` that another member installs. One NodeId
  cannot hold both, so on that collision the installed copy keeps the bare id
  `<name>@<version>`, and the workspace takes the source discriminator
  `+src=<16 hex>`: the first 16 hex digits of the sha256 of
  `workspace\0<path>`, with `<path>` the member's `workspaces` key (`""` for
  the root, which follows the same rule).
  - **When it applies:** only when a tuple whose NodeId is bare (a registry
    tuple) has the workspace's exact `<name>@<version>`. A git, non-registry
    tarball or `::`-bound copy already carries its own `+src=`, so it never
    collides. Without a collision the workspace id stays bare.
  - **Deterministic:** both ids depend only on the lock's content, so a lock
    always parses to the same NodeIds. Neither appears in bun-text: emit writes
    the member as `["<name>@workspace:<path>"]` and the copy as its own tuple.
    lockgraph stores the workspace's `src=` slot verbatim, so a round trip
    through `--to lockgraph` keeps both nodes and the copy's integrity.
  - **Through a mutation:** `replaceVersion` moves installed copies only, never
    a workspace member. Before it moves a copy onto a bare id a workspace
    holds, the workspace takes its `+src=` id. When the last installed copy
    leaves, the workspace takes the bare id back. The adapter's per-node state
    follows the workspace by its path.

  > **Measured** · 2026-12-13 · one corpus lock has the collision,
  > `AI1411/ts-next-hono-bun`: the member `apps/backend` (`backend`, no
  > version) and `frontend/backend` → `backend@0.0.0` from the registry.
  > Before the rule, the registry copy merged into the workspace node: its
  > tuple and its integrity were lost in every conversion, and `frontend`'s
  > dependency bound to the workspace.
- Project-root authority comes only from a parse-captured native root or an
  explicit node with `workspacePath: ""`. A sole DAG root remains a regular
  package tuple; rootless input receives an empty neutral workspace manifest.
- A workspace manifest or regular-package inner `dependencies`,
  `devDependencies`, or `optionalDependencies` member that cannot bind to a
  package tuple is retained as a structured `BUN_TEXT_UNRESOLVED_DEP` fact
  (owner, kind, name, range, and `workspace` / `package` channel). Stringify
  merges it back into the same native block; graph-derived bound edges win on
  collision. This carrier remains authoritative after a mutation disables
  exact tuple replay. If target output reparse loses the fact, strict output
  rejects `COMPLETENESS_OUTPUT_UNRESOLVED_DECLARATION_DROPPED` as irreducible;
  registry evidence is not a preservation remedy.
- `overrides` is bun's forced-resolution mechanism — the npm/bun analog of yarn
  `resolutions`, and the channel an audit-fix uses to pin a transitive
  vulnerable dependency onto a safe version. The block is **npm-shaped** (flat
  `{name: target}` in the common case, nested for parent-scoped overrides) and
  round-trips **verbatim** (preferred carrier; the canonical name-chain drops
  npm `pkg@version`-key qualifiers). It is captured canonically
  at parse for cross-PM reads (`getBunOverridesCanonical` → `overridesOf`).
- `trustedDependencies` controls postinstall execution — load-bearing for
  reproducibility, even though it's not strictly resolution data. Round-trips
  verbatim; emitted sorted.
- `patchedDependencies` (a `<name>@<version>` → patch-path map) round-trips
  verbatim. It is distinct from the per-node `Node.patch` recipe form, which
  bun-text cannot encode and drops with `RECIPE_FEATURE_DROPPED`.
- Integrity (positional slot **3**) is preserved as a multi-hash multiset —
  `sha1`, `sha256`, `sha384`, `sha512`, and every member of a space-joined SRI —
  not collapsed to sha512-only; only a new entry gets the strongest hash alone. The shared integrity model (verbatim multiset,
  per-hash origin tags, omit-never-fabricate emit) is in
  [`_common.md` §3](./_common.md#3-integrity-model); bun-text reads and
  emits SRI-origin hashes from this single positional slot.

## Degradation rules

| Feature | Action |
|---------|--------|
| `trustedDependencies` → npm-*, yarn-*, pnpm-* | **strip** (it is bun-only; survives only a bun→bun round-trip via the sidecar) |
| `overrides` → yarn-* | **strip** with `INTEROP_OVERRIDE_NOT_PROJECTED` (yarn carries no lockfile overrides block) — same as every other source |
| `overrides` → npm-2/3/4, pnpm | **project** through the canonical `OverrideConstraint[]` (npm-shaped block ⇒ npm/pnpm projection) |
| `patchedDependencies` → non-bun | **strip** (bun-only patch-map shape) |
| Per-node `Node.patch` (recipe form) → bun-text | **drop** with `RECIPE_FEATURE_DROPPED` (no per-node patch protocol; only the top-level `patchedDependencies` map) |
| Bundled dependency → bun-text, from another format | **drop** the mark with `RECIPE_FEATURE_DROPPED` |
| Required peer the lock does not install → bun-text | **drop** with `BUN_TEXT_PEER_DROPPED`; bun cannot read a lock that names it |
| `peerDependencies` of the project or a workspace member, npm-2/3/4 → bun-text | **drop** with `COMPLETENESS_ADAPTER_STATE_LOST` (`root-entry:peerDependencies`, `package-entry:<path>:peerDependencies`); bun's frozen install refuses a lock without them |
| Positional encoding | not user-visible — internal only |

For an npm-4 source, the native raw-SRI / path patch carrier and manifest
extension fingerprints / applied provenance have no bun-text carrier.
Additionally, bun-text does not encode the npm root workspace version. Its flat
dependency index cannot preserve edges to both root `is-number@7` and nested
`is-number@6` without source-native de-hoist keys, so the root edge would
otherwise resolve to v6. Non-strict conversion reports every carrier,
root-identity, and edge-target loss; strict projection rejects.

For a yarn-berry-v10 source, bun-text cannot retain Berry peer virtualization,
conditions, patch identity, workspace node identity, native resolution, or
Berry zip checksum payload. Inbound bun → v10 preserves the representable graph
but synthesizes only the v10 preamble and omits tarball SRI rather than
fabricating a Berry checksum. The best-effort path reports the projection loss;
strict projection requires the advertised remedies.

The yarn-berry-v7 pair is also contract-backed. v7 → bun-text rekeys the root
workspace id and loses canonical resolution URLs plus cross-sidecar tarball
metadata. bun-text → v7 preserves the representable graph, synthesizes only the
v7 preamble, and omits tarball SRI rather than fabricating a Berry checksum.

## Fixtures

The per-case `bun-text` locks
(`simple`, `deps-with-scopes`, `peers-basic`, `peers-multi`,
`workspaces-basic`, `workspace-cross-refs`, `yarn-crlf`). Real-world corpus:
`oven-sh/bun@main` (carries a
live `overrides` + `configVersion`) and `honojs-hono-main-*/bun.lock`. The
`overrides` / `trustedDependencies` / `patchedDependencies` round-trip is
covered by the adapter's unit suite.

## Open questions

> **Resolved (partial):** bun encodes peer-deps **declaratively** in each
> package's inner block (`peerDependencies`), NOT as virtualized peer-context
> nodes the way pnpm/yarn-berry do. The adapter therefore parses no peer-virt
> nodes and flattens any inbound `peerContext` on emit with
> `BUN_TEXT_PEER_VIRT_FLATTENED`. Whether bun's installer materializes a
> peer-specific dedup that a richer reader could recover is still open, but the
> on-disk `bun.lock` carries no peer-virtualization marker to recover from.
> **Open:** the always-empty slot-1 registry marker (`""`) — does bun ever
> populate it for a non-default registry? No sample observed yet; the adapter
> emits `""` unconditionally.
>
> **Queued schema work:** add a compatibility reader for released v0 text
> locks, and add a distinct v2 adapter only after the Rust rewrite ships and a
> released native oracle can pin its bytes. Do not widen the v1 detector.

## Unknown top-level extension keys

Pinned Bun 1.3.14 accepts and byte-preserves producer-extension values at the
project root. The adapter deep-clones such values, replays them only for
`bun-text`, and preserves their source key placement; modeled fields always win
on collision. Detached-state and cross-format losses name every
`top-level:<key>` and strict conversion fails closed.
