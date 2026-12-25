# `pnpm-v13` — pnpm `pnpm-lock.yaml` (lockfileVersion 13)

> Status: stable adapter for an experimental format (byte-compared with pnpm 12.30.1).
> Updated: 2026-12-24
> Provenance: **Source-only** (pnpm 12.30.1 and 13.0.0-alpha.0).

The lock of [`pnpm-v9`](./pnpm-v9.md) written as another document. It records the same
packages, instances and settings, in JSON with trailing commas, without repeating what
a reader can work out. pnpm calls the format experimental, so its details may still change.

## Compatibility

### Writers — PM semvers that *emit* this format

| PM | semver range | Default? | How to opt in |
|----|--------------|:--------:|---------------|
| pnpm | `>=12.19 <13` | | `lockfile.format: v13` in `pnpm-workspace.yaml` |
| pnpm | `13.0.0-alpha.0` | ✓ | rejects `lockfile.format: v9` |

### Readers — PM semvers that *install* from this format

| PM | semver range | Notes |
|----|--------------|-------|
| pnpm | `>=12.19` | reads `9.0` too, and rewrites it in the configured format |

## File

`pnpm-lock.yaml`, as before, although the content is JSON with trailing commas. pnpm
reads it with its YAML reader, so the same document spelled as YAML is valid.

- One tab per level, a trailing comma after every item, a line break at the end.
- A blank line between top-level sections and between the entries of `projects` and
  `packages`.
- On one line: empty maps and lists; and in a package entry `engines`, `cpu`, `os`,
  `libc`, and `resolution` unless its `type` is `variations` or `binary`.
- Escaped in strings: `"`, `\`, line feed, carriage return and tab by their short
  forms, other control characters as `\u00xx`.

With `configDependencies` or a pinned pnpm the file starts with a
[boot document](./pnpm-v9.md#boot-document). That document stays YAML with
`lockfileVersion: '9.0'`, so the format has to be read from the document after it.

## Schema sketch

```json
{
	"lockfileVersion": "13.0",

	"settings": {
		"autoDedupe": false,
		"autoInstallPeers": true,
		"dedupeInjectedDeps": true,
		"dedupePeerDependents": true,
		"excludeLinksFromLockfile": false,
		"linkWorkspacePackages": false,
		"catalogs": {
			"default": {
				"ms": "2.1.3",
			},
		},
	},

	"projects": {
		".": {
			"dependencies": {
				"ms": "catalog:",
				"react": {
					"specifier": "^18.0.0",
					"version": "18.2.0",
				},
			},
		},
	},

	"packages": {
		"react-dom@18.2.0": {
			"integrity": "sha512-...",
			"dependencies": {
				"scheduler": "0.23.2",
			},
			"peerDependencies": {
				"react": {
					"specifier": "^18.2.0",
					"version": "18.2.0",
				},
			},
		},
	},
}
```

Top-level order: `lockfileVersion`, `settings`, `projects`, `packages`, `time`.

## What differs from `pnpm-v9`

| `pnpm-v9` | `pnpm-v13` |
|---|---|
| top-level `catalogs`, `overrides`, `patchedDependencies`, `packageExtensionsChecksum`, `pnpmfileChecksum`, `ignoredOptionalDependencies` | inside `settings`, after the settings themselves, in this order |
| `importers` | `projects` |
| `packages` and `snapshots` | one `packages` map |
| `react-dom@18.2.0(react@18.2.0)` in keys and references | `react-dom@18.2.0`; see [Peers](#peers) |
| `foo@1.0.0(patch_hash=…)` | `foo@1.0.0`; the hash follows from `settings.patchedDependencies` |
| `resolution: {integrity: …}` | `integrity` in the entry; `resolution` only for what the key does not say |
| `dependenciesMeta.<name>.injected` of an importer | `injected: true` on the dependency; `false` is not written |
| `runtime:` in keys, specifiers and references | `tool:` |
| `deprecated` | not written |

### Settings

`autoDedupe`, `dedupeInjectedDeps`, `dedupePeerDependents` and `linkWorkspacePackages`
are always written. A frozen install compares them with the configuration and stops
with `ERR_PNPM_LOCKFILE_CONFIG_MISMATCH` when one is missing. A lock converted from
another format gets pnpm's defaults: `false`, `true`, `true`, `false`.

The settings are sorted by name. `overrides` keep the order of the configuration.

### Specifiers that are also the version

A dependency of a project is its specifier alone when the version follows from it:

| Specifier | Version |
|---|---|
| exact version, or a locator with a protocol | itself |
| `npm:<name>@<exact version>` | `<name>@<exact version>` |
| `catalog:`, `catalog:<name>` | the version of that catalog entry |
| `workspace:…` | the project with that name, or the package injected from its directory |

Otherwise it is `{specifier, version}`. A project gets a `name` only when a
`workspace:` specifier has to find it. A name shared by two projects identifies
neither, so the version is written out.

### Packages

- `resolution` is left out for a registry package, for a crate under a `crate:` key and
  for a directory that matches its `file:` key.
- The integrity of a platform variant stands beside its `resolution`, not inside.
- A `file:` directory package records what its manifest declares: `{specifier, version}`,
  or the specifier alone. `pnpm-v9` has no place for these specifiers. A lock converted
  from it gives the version only, and pnpm accepts that.
- An entry with several instances lists them in `snapshots`. What all of them share
  stays in the entry.

### Peers

A package entry names the version bound to each of its peers:

- `"react": "^18.0.0"` — declared and not bound;
- `{specifier, version}` — declared and bound;
- `below: true` — bound for a package further down that declares it;
- `optional: true` — as in `peerDependenciesMeta`.

A reference is a plain version. The reader picks the instance whose peers match what
the package that refers to it sees. Where that would pick another instance, the
reference is `{version, with: {<peer>: <version>}}`.

pnpm derives the suffixes of `pnpm-v9` again when it reads the file, so the writer has to
repeat its selection exactly. `pnpm-v9` replaces a suffix longer than
`peersSuffixMaxLength` with a hash. Writing `pnpm-v13` needs the peers behind the hash.
A lock read from `pnpm-v13` names them, and they are remembered. For a `pnpm-v9` lock
they are found by hashing the combinations the graph allows, at most 8192 per package
(pnpm stops at 4096). Where no combination matches, the instances would read back under
other names, so the output is refused with `IRREDUCIBLE_LOSS`. This was seen only with
`peersSuffixMaxLength` set to 60 or less; the default is 1000.

## Integrity

As in [`pnpm-v9`](./pnpm-v9.md#integrity), at another place. Two different values in
the entry and in its `resolution`, and a `binary` without one, are refused with
`PARSE_FAILED`.

## Capabilities, conversion inputs, degradation

Those of [`pnpm-v9`](./pnpm-v9.md#capabilities). The two formats share their recorded
state, so converting between them keeps what other formats cannot hold, with these
exceptions:

- `pnpm-v13` has no place for deprecation messages and `false` flags of `dependenciesMeta`;
- `pnpm-v9` has no place for the specifiers of directory packages;
- `autoDedupe`, `dedupeInjectedDeps`, `dedupePeerDependents` and `linkWorkspacePackages`
  are left out of `pnpm-v9`, as pnpm does by default. Converting back gives the defaults.

Recorded state also stays [after an edit](./pnpm-v9.md#after-an-edit).

## Fixtures

Locks written by pnpm 12.30.1 for the shared scenarios, and one scenario of its own with
catalogs, aliases, linked and injected workspace packages, a
patch, overrides, an ignored optional dependency, a tarball URL and a directory.

> **Measured** · pnpm 12.30.1 · 2026-12-24 · the locks of vue, vite, angular, directus,
> supabase and nx, and 19 smaller ones, converted by pnpm and by this library. The
> results are equal byte for byte, except in nx: its file has the specifiers of
> directory packages, which its `pnpm-v9` lock does not record. Every generated fixture passes
> `pnpm install --frozen-lockfile`, and a write-enabled run changes nothing.
