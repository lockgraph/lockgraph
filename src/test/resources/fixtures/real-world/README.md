# Real-world lockfile fixtures

These fixtures are snapshots from real repositories, not synthetic templates.
They exist to exercise cross-family conversion against graph shapes emitted by
actual package-manager workflows.

Conversion behaviour here is empirical and exploratory. The corresponding probe
test validates that each conversion either:

- emits target output that the target adapter accepts and reparses, or
- fails with a classified error shape

Unlike `fixtures/lockfiles/`, these files are not contract-pinned loss
profiles. They preserve the original source filenames (`yarn.lock`,
`package-lock.json`, `pnpm-lock.yaml`, `bun.lock`) and the probe detects the
source format at runtime.

## Snapshot manifest

Fetch date: `2026-05-22`

| Repo handle | Source repo | Commit SHA | File | Detected format |
| --- | --- | --- | --- | --- |
| `qiwi-pijma-master-18d531c` | `https://github.com/qiwi/pijma` | `18d531c4e41ea1b30c7b2f998d434f9531c8e030` | `yarn.lock` | `yarn-berry-v8` |
| `antongolub-misc-master-ee9a6d9` | `https://github.com/antongolub/misc` | `ee9a6d9ef4dd35fcb79daa217ed6680d0d5a1015` | `yarn.lock` | `yarn-berry-v8` |
| `qiwi-masker-master-1b3cf47` | `https://github.com/qiwi/masker` | `1b3cf47948381e82cb775eb450cf7064b82c5d3d` | `yarn.lock` | `yarn-berry-v8` |
| `qiwi-mware-master-ed822d4` | `https://github.com/qiwi/mware` | `ed822d4d23737268917097a07e46b9ac559bed43` | `yarn.lock` | `yarn-berry-v6` |
| `qiwi-uniconfig-master-c5e7d5a` | `https://github.com/qiwi/uniconfig` | `c5e7d5a33e9c1b773eb235ab943c9f77e7a459ec` | `yarn.lock` | `yarn-berry-v7` |
| `qiwi-nestjs-enterprise-master-1a00233` | `https://github.com/qiwi/nestjs-enterprise` | `1a002336c7847ac3d981769ff6fcc367b55d4532` | `yarn.lock` | `yarn-berry-v7` |

Fixtures with `__metadata.version: 7` were emitted by Yarn 4 during a brief
intermediate lockfile-format window between v6 and v8. The `yarn-berry-v7`
adapter (added per `implementer/yarn-berry-v7-adapter` dispatch) maps the
transitional shape onto the shared `_yarn-berry-core` family pipeline
(quoted-protocol ranges like v8/v9 + raw-hex checksum like v4/v5/v6 +
`conditions:` blocks per the v5+ inheritance).

### Sister-session canary import — Yarn 4 large monorepos

Discovered via the `yarn-audit-fix` sister-session's real-world canary
(first run against `lockgraph@0.0.0-snapshot.45`, 2026-05-28).
Re-pinned 2026-05-29 to exact commits: each fixture's directory handle is
`<space>-<repo>-<branch>-<sha7>` and its `yarn.lock` is byte-identical to
that commit's `yarn.lock` (re-fetched from `raw.githubusercontent.com` at
the recorded SHA — provenance is verifiable, not approximate).

| Repo handle | Source repo | Stars | Branch | Format | Historically exercised |
| --- | --- | ---: | --- | --- | --- |
| `storybookjs-storybook-next-d6ce689` | `https://github.com/storybookjs/storybook` | 90k | `next` | `yarn-berry-v8` | clean baseline (3074 nodes) |
| `parcel-bundler-parcel-v2-5948485` | `https://github.com/parcel-bundler/parcel` | 44k | `v2` | `yarn-berry-v8` | clean baseline (2216 nodes) |
| `redwoodjs-redwood-main-a7852fb` | `https://github.com/redwoodjs/redwood` | 17k | `main` | `yarn-berry-v8` | clean baseline (2840 nodes) |
| `backstage-backstage-master-b55138e` | `https://github.com/backstage/backstage` | 33k | `master` | `yarn-berry-v8` | Bug #2 — `link:` NodeId collision on multi-workspace links |
| `babel-babel-main-ae57969` | `https://github.com/babel/babel` | 44k | `main` | `yarn-berry-v9` | Bug #2 — `link:` NodeId collision (`$repo-utils`) |
| `facebook-jest-main-4c3091b` | `https://github.com/facebook/jest` | 45k | `main` | `yarn-berry-v10` | Bug #3 (aliased `metro-source-map`→`@babel/traverse`) + Bug #4 (published-self-link `jest-preset-angular`→`@jest/environment-jsdom-abstract`) |
| `prettier-prettier-main-08c9bbd` | `https://github.com/prettier/prettier` | 52k | `main` | `yarn-berry-v10` | Bug #1 — `__metadata.version: 10` adapter (stable Yarn 4.17.1) |
| `yarnpkg-berry-master-6861e75` | `https://github.com/yarnpkg/berry` | 8k | `master` | `yarn-berry-v10` | Bug #1 — `__metadata.version: 10` adapter |
| `highlight-highlight-main-7a297b5` | `https://github.com/highlight/highlight` | 9k | `main` | `yarn-berry-v8` | Bug #5 — YAML explicit `? key` / `:` block-mapping (over-long composite `typescript@patch:` descriptor, ~2 KB key) |

All nine now parse + round-trip clean at HEAD (9/9). Bugs #1–#5 are fixed
and additionally pinned by synthetic unit tests (`graph.test.ts`,
`yarn-berry-v9.test.ts`); these real-world fixtures provide breadth-canary
coverage. Note the 2026-05-29 re-pin moved `facebook-jest` from a v9 to a
v10 lockfile (the repo regenerated upstream), which now also exercises the
`yarn-berry-v10` adapter against a published-self-link graph.

### Cross-PM exotic fixtures — pnpm / npm / bun

Added to broaden the corpus beyond yarn (the overrides/resolutions sweep + the
L1 `Manifest` model). Directory handle is `<space>-<repo>-<branch>-<sha7>`; the
lockfile is byte-identical to that commit, re-fetched from
`raw.githubusercontent.com` at the `<sha7>` commit. **Nested workspace-member
`package.json` (and `pnpm-workspace.yaml`) are fetched preserving the repo's
folder hierarchy** so the manifest model gets the full per-workspace
tree, not just the root — a nested package that is itself a workspace root can
carry its own `overrides`.

| Repo handle | Source repo | Branch | Lockfile | Root overrides |
| --- | --- | --- | --- | --- |
| `directus-directus-main-4290f6e` | `https://github.com/directus/directus` | `main` | `pnpm-v9` | `pnpm.overrides`: 22 |
| `vitejs-vite-main-646dbed` | `https://github.com/vitejs/vite` | `main` | `pnpm-v9` | — |
| `vuejs-core-main-86ad076` | `https://github.com/vuejs/core` | `main` | `pnpm-v9` | — |
| `nrwl-nx-master-0939540` | `https://github.com/nrwl/nx` | `master` | `pnpm-v9` | — |
| `supabase-supabase-master-a4334a2` | `https://github.com/supabase/supabase` | `master` | `pnpm-v9` | — |
| `angular-angular-main-45e8fb5` | `https://github.com/angular/angular` | `main` | `pnpm-v9` | `resolutions`: 1 |
| `microsoft-vscode-main-ddd12d5` | `https://github.com/microsoft/vscode` | `main` | `npm` | `overrides`: 5 |
| `microsoft-TypeScript-main-f3d3968` | `https://github.com/microsoft/TypeScript` | `main` | `npm` | `overrides`: 1 |
| `socketio-socket.io-main-190572d` | `https://github.com/socketio/socket.io` | `main` | `npm` | `overrides`: 3 |
| `facebook-create-react-app-main-6254386` | `https://github.com/facebook/create-react-app` | `main` | `npm` | — |
| `lodash-lodash-main-a023532` | `https://github.com/lodash/lodash` | `main` | `npm` | — |
| `oven-sh-bun-main-3a79bd7` | `https://github.com/oven-sh/bun` | `main` | `bun` | `resolutions`: 3 |
| `honojs-hono-main-2cbeadd` | `https://github.com/honojs/hono` | `main` | `bun` | — |

The override declarations feed the manifest-capture path: pnpm `overrides:` and
npm `packages[""].overrides` round-trip through the lock (captured on parse);
yarn-style `resolutions` (angular, bun) live only in `package.json` and surface
via `ParseOptions.manifests` + `overridesOf(graph)` (A2).

### Yarn lockfile-version diversity

Fills the version gaps below the yarn-monorepo table (which spans v6–v10).
`webpack` is a current yarn-classic (v1) lock; `jest` is pinned to its `v26.6.0`
release — a `__metadata: version: 4` berry lock (jest migrated classic → berry
between 26.0 and 26.3, then to v10 at HEAD, exercised separately as
`facebook-jest-main-…`). Real-world `__metadata: version: 5` is **not**
represented — it was a razor-thin yarn-2.2/2.4 sub-window (every tag probed in
that range emitted v4); the synthetic `fixtures/lockfiles/` corpus covers the v5
adapter.

| Repo handle | Source repo | Branch / tag | Lockfile |
| --- | --- | --- | --- |
| `webpack-webpack-main-66f71f8` | `https://github.com/webpack/webpack` | `main` | `yarn-classic` (v1) |
| `jestjs-jest-v26.6.0-b254fd8` | `https://github.com/jestjs/jest` | `v26.6.0` | `yarn-berry-v4` (`__metadata.version: 4`) |

### Yarn-classic monorepos with their manifests

A yarn 1 lock records no root or workspace entry, so these fixtures keep the
manifests beside the lock. They pin the manifest-dependent paths: a round trip
with `cwd`, which discovers only the root `package.json`, and a parse with the
full manifest tree. Copied byte-for-byte from the yarn-audit-fix real-world
snapshots, which were fetched from `raw.githubusercontent.com` at the recorded
commit.

| Repo handle | Source repo | Commit SHA | Files kept | Lockfile |
| --- | --- | --- | --- | --- |
| `excalidraw-excalidraw-master-3372149` | `https://github.com/excalidraw/excalidraw` | `33721492771919e8569964fe0b034a9cf7f25955` | `yarn.lock` + all 11 `package.json` | `yarn-classic` (v1) |
| `cypress-io-cypress-develop-1152c0d` | `https://github.com/cypress-io/cypress` | `1152c0d5c05d5fb71c57f531f4dd2163d3734ed1` | `yarn.lock`, root and `cli/package.json` | `yarn-classic` (v1) |
| `aws-amplify-amplify-js-main-00713e1` | `https://github.com/aws-amplify/amplify-js` | `00713e1e4f39ab6d8b202710bc662c72aaba5eac` | `yarn.lock`, root `package.json` | `yarn-classic` (v1) |
| `aws-aws-cdk-main-5b19ac5` | `https://github.com/aws/aws-cdk` | `5b19ac5be5131d92dcf388a8f6a927cf634cab89` | `yarn.lock`, root `package.json` | `yarn-classic` (v1) |
| `microsoft-fluentui-master-2fa748f` | `https://github.com/microsoft/fluentui` | `2fa748f31bf941ddf1be8328c375b84e5e9dda28` | `yarn.lock`, root and `packages/{dom-utilities,utilities,react-examples}/package.json` | `yarn-classic` (v1) |
| `facebook-react-main-557e28f` | `https://github.com/facebook/react` | `557e28fae7cbd4cf2714d556f6d8a3a42f7d8ce2` | `yarn.lock` + all 40 workspace `package.json` | `yarn-classic` (v1) |
| `gatsbyjs-gatsby-master-1f38c85` | `https://github.com/gatsbyjs/gatsby` | `1f38c85963fd6bcfa9ccee2f925e5e02b00eafbb` | `yarn.lock` + all 106 workspace `package.json` | `yarn-classic` (v1) |

cypress's root `resolutions` include nested pins the lock does not follow
(`**/graphql-config/minimatch`), and its `cli/package.json` declares
`"workspaces": { "nohoist": [...] }` with no `packages`. Each root also pins a
package through `resolutions` that the lock keys by the pin alone (cypress
`@types/cheerio`, amplify `xml2js`, aws-cdk `colors`) or merges with a consumer's
range (fluentui `swc-loader`). fluentui's `packages/dom-utilities` is a workspace
member at 2.3.10 next to a registry `@fluentui/dom-utilities@1.1.1` entry.
react's root pins `react-is` while its `react-is@19.3.0` member serves
`react-test-renderer`'s `^19.3.0`; gatsby's `packages/gatsby` carries its own
`resolutions`, which yarn 1 ignores.

See [findings.md](./findings.md) for the per-fixture cross-family probe
catalogue.
