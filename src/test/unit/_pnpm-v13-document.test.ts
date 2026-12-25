import { describe, expect, it } from 'vitest'
import { LockfileError } from '../../main/ts/api/errors.ts'
import { readV13 as read, writeV13 } from '../../main/ts/formats/_pnpm-v13-document.ts'
import { readYaml, type YamlMap } from '../../main/ts/formats/_pnpm-yaml.ts'

type Json = Record<string, any>

const v9 = (text: string): YamlMap => readYaml(`lockfileVersion: '9.0'\n${text}`)
/** The parts of a v9 document that hold the lock. */
const lockOf = ({ settings, catalogs, importers, packages, snapshots }: YamlMap): Json =>
  ({ settings, catalogs, importers, packages, snapshots })
const readV13 = (input: string): YamlMap => read(input).document
/** What the written file says, without its trailing commas. */
const written = (document: YamlMap): Json => JSON.parse(writeV13(document).replace(/,(?=\s*[}\]])/g, ''))
const v13 = (document: Json): string => JSON.stringify({ lockfileVersion: '13.0', ...document })

const project = (dependencies: Json, packages: Json = {}, rest: Json = {}): string =>
  v13({ projects: { '.': { dependencies } }, packages, ...rest })

describe('writeV13', () => {
  it('lays the document out as pnpm does', () => {
    const text = writeV13(v9(`
settings:
  autoInstallPeers: true
ignoredOptionalDependencies:
  - left
importers:
  .:
    dependencies:
      esb:
        specifier: ^1.0.0
        version: 1.0.0
  packages/empty: {}
packages:
  esb@1.0.0:
    resolution: {integrity: sha512-AAAA, tarball: https://example.com/esb.tgz}
    engines: {npm: '>=8', node: '>=18'}
    cpu: [x64, arm64]
    hasBin: true
snapshots:
  esb@1.0.0: {}
`))

    expect(text).toBe(`{
	"lockfileVersion": "13.0",

	"settings": {
		"autoInstallPeers": true,
		"ignoredOptionalDependencies": [
			"left",
		],
	},

	"projects": {
		".": {
			"dependencies": {
				"esb": {
					"specifier": "^1.0.0",
					"version": "1.0.0",
				},
			},
		},

		"packages/empty": {},
	},

	"packages": {
		"esb@1.0.0": {
			"resolution": {"tarball": "https://example.com/esb.tgz"},
			"integrity": "sha512-AAAA",
			"engines": {"node": ">=18", "npm": ">=8"},
			"cpu": ["x64", "arm64"],
			"hasBin": true,
		},
	},
}
`)
  })

  it('sorts keys that are numbers among the others', () => {
    const text = writeV13(v9(`
importers:
  .: {}
  '10': {}
  '9': {}
`))

    expect([...text.matchAll(/^\t\t"(.*)": \{/gm)].map(([, key]) => key)).toEqual(['.', '10', '9'])
  })

  it('escapes strings as pnpm does', () => {
    const text = writeV13({ lockfileVersion: '9.0', importers: {}, note: 'a"\\\n\r\t\b\u001f/é' })

    expect(text).toContain('"note": "a\\"\\\\\\n\\r\\t\\u0008\\u001f/é",')
  })

  it('leaves out a version that follows from the specifier', () => {
    const { projects, settings } = written(v9(`
catalogs:
  default:
    renamed: {specifier: npm:real@1.0.0, version: 1.0.0}
    tool: {specifier: ^2.0.0, version: 2.1.0}
importers:
  .:
    dependencies:
      alias: {specifier: npm:real@1.0.0, version: real@1.0.0}
      exact: {specifier: 1.2.3, version: 1.2.3}
      injected: {specifier: workspace:*, version: file:packages/injected}
      injected-alias: {specifier: workspace:injected@*, version: injected@file:packages/injected}
      linked: {specifier: workspace:^, version: link:packages/linked}
      ranged: {specifier: ^1.0.0, version: 1.2.3}
      renamed: {specifier: 'catalog:', version: real@1.0.0}
      tool: {specifier: 'catalog:', version: 2.1.0}
      unlisted: {specifier: workspace:*, version: link:../unlisted}
  packages/linked: {}
packages:
  exact@1.2.3: {resolution: {integrity: sha512-AAAA}}
  injected@file:packages/injected: {resolution: {type: directory, directory: packages/injected}}
  ranged@1.2.3: {resolution: {integrity: sha512-BBBB}}
  real@1.0.0: {resolution: {integrity: sha512-CCCC}}
  tool@2.1.0: {resolution: {integrity: sha512-DDDD}}
snapshots:
  exact@1.2.3: {}
  injected@file:packages/injected: {}
  ranged@1.2.3: {}
  real@1.0.0: {}
  tool@2.1.0: {}
`))

    expect(settings.catalogs.default).toEqual({ renamed: 'npm:real@1.0.0', tool: { specifier: '^2.0.0', version: '2.1.0' } })
    expect(projects['.'].dependencies).toEqual({
      alias: 'npm:real@1.0.0',
      exact: '1.2.3',
      injected: 'workspace:*',
      'injected-alias': 'workspace:injected@*',
      linked: 'workspace:^',
      ranged: { specifier: '^1.0.0', version: '1.2.3' },
      renamed: 'catalog:',
      tool: 'catalog:',
      unlisted: { specifier: 'workspace:*', version: 'link:../unlisted' },
    })
    expect(projects['packages/linked']).toEqual({ name: 'linked' })
  })

  it('writes the flags of dependenciesMeta beside the dependency', () => {
    const { projects } = written(v9(`
importers:
  .:
    dependencies:
      a: {specifier: 1.0.0, version: 1.0.0}
      b: {specifier: ^1.0.0, version: 1.0.0}
    dependenciesMeta:
      a: {injected: true}
      b: {injected: false}
      gone: {injected: true}
packages:
  a@1.0.0: {resolution: {integrity: sha512-AAAA}}
  b@1.0.0: {resolution: {integrity: sha512-BBBB}}
snapshots:
  a@1.0.0: {}
  b@1.0.0: {}
`))

    expect(projects['.']).toEqual({ dependencies: {
      a: { specifier: '1.0.0', injected: true },
      b: { specifier: '^1.0.0', version: '1.0.0' },
    } })
  })

  it('leaves out packages no snapshot uses, the deprecation notice and patch hashes', () => {
    const { packages, settings } = written(v9(`
patchedDependencies:
  foo@2.1.0: {hash: abc123, path: patches/foo.patch}
importers:
  .:
    dependencies:
      foo: {specifier: ^2.0.0, version: 2.1.0(patch_hash=abc123)}
packages:
  foo@2.1.0: {resolution: {integrity: sha512-AAAA}, deprecated: old}
  unused@1.0.0: {resolution: {integrity: sha512-BBBB}}
snapshots:
  foo@2.1.0(patch_hash=abc123): {}
`))

    expect(settings.patchedDependencies).toEqual({ 'foo@2.1.0': 'abc123' })
    expect(packages).toEqual({ 'foo@2.1.0': { integrity: 'sha512-AAAA' } })
  })

  it('names an instance only where the referrer does not select it', () => {
    const { projects, packages } = written(v9(`
importers:
  .:
    dependencies:
      child: {specifier: 1.0.0, version: 1.0.0(react@17.0.0)}
      parent: {specifier: 1.0.0, version: 1.0.0}
      react: {specifier: 17.0.0, version: 17.0.0}
packages:
  child@1.0.0:
    resolution: {integrity: sha512-AAAA}
    peerDependencies: {react: '*'}
  parent@1.0.0: {resolution: {integrity: sha512-BBBB}}
  react@17.0.0: {resolution: {integrity: sha512-CCCC}}
  react@18.0.0: {resolution: {integrity: sha512-DDDD}}
snapshots:
  child@1.0.0(react@17.0.0): {dependencies: {react: 17.0.0}}
  child@1.0.0(react@18.0.0): {dependencies: {react: 18.0.0}}
  parent@1.0.0: {dependencies: {child: 1.0.0(react@18.0.0)}}
  react@17.0.0: {}
  react@18.0.0: {}
`))

    expect(projects['.'].dependencies.child).toBe('1.0.0')
    expect(packages['parent@1.0.0'].dependencies.child).toEqual({ version: '1.0.0', with: { react: '18.0.0' } })
    expect(packages['child@1.0.0'].snapshots).toEqual([
      { peerDependencies: { react: { version: '17.0.0' } } },
      { peerDependencies: { react: { version: '18.0.0' } } },
    ])
  })
})

describe('readV13', () => {
  it('reads trailing commas and keeps the ones in strings', () => {
    const { importers } = readV13(`{
      "lockfileVersion": "13.0",
      "projects": { ".": { "dependencies": { "a": "file:x,]", }, }, },
      "packages": { "a@file:x,]": {}, },
    }`) as Json

    expect(importers['.'].dependencies.a).toEqual({ specifier: 'file:x,]', version: 'file:x,]' })
  })

  it('reads the same document written as YAML', () => {
    const yaml = readV13(`lockfileVersion: '13.0'
projects:
  .:
    dependencies:
      a: 1.0.0
packages:
  a@1.0.0:
    integrity: sha512-AAAA
`)

    expect(yaml).toEqual(readV13(project({ a: '1.0.0' }, { 'a@1.0.0': { integrity: 'sha512-AAAA' } })))
  })

  it('reads resolutions and what sits beside them', () => {
    const { packages } = readV13(project({}, {
      'registry@1.0.0': { integrity: 'sha512-AAAA', revision: 2 },
      'tarball@https://example.com/t.tgz': { resolution: { tarball: 'https://example.com/t.tgz' }, integrity: 'sha512-BBBB', version: '1.0.0' },
      'directory@file:vendor/d': {},
      'tool@crate:1.0.0': { integrity: 'sha256-CCCC' },
    })) as Json

    expect(packages).toEqual({
      'registry@1.0.0': { resolution: { integrity: 'sha512-AAAA', revision: 2 } },
      'tarball@https://example.com/t.tgz': { resolution: { integrity: 'sha512-BBBB', tarball: 'https://example.com/t.tgz' }, version: '1.0.0' },
      'directory@file:vendor/d': { resolution: { directory: 'vendor/d', type: 'directory' }, specifiers: {} },
      'tool@crate:1.0.0': { resolution: { integrity: 'sha256-CCCC', type: 'crate' } },
    })
  })

  it('adds the shared fields of an entry to each of its snapshots', () => {
    const { snapshots } = readV13(project({
      a: { specifier: '1.0.0', with: { peer: '1.0.0' } },
      b: { specifier: 'npm:a@1.0.0', with: { peer: '2.0.0' } },
    }, {
      'a@1.0.0': {
        integrity: 'sha512-AAAA',
        peerDependencies: { peer: '*' },
        optional: true,
        dependencies: { dep: '1.0.0' },
        snapshots: [
          { peerDependencies: { peer: { version: '1.0.0' } } },
          { peerDependencies: { peer: { version: '2.0.0' } } },
        ],
      },
      'dep@1.0.0': { integrity: 'sha512-BBBB' },
      'peer@1.0.0': { integrity: 'sha512-CCCC' },
      'peer@2.0.0': { integrity: 'sha512-DDDD' },
    })) as Json

    expect(snapshots['a@1.0.0(peer@1.0.0)']).toEqual({ dependencies: { dep: '1.0.0', peer: '1.0.0' }, optional: true })
    expect(snapshots['a@1.0.0(peer@2.0.0)']).toEqual({ dependencies: { dep: '1.0.0', peer: '2.0.0' }, optional: true })
  })

  it('reads a package whose source recorded no tarball hash', () => {
    const { packages } = readV13(project({}, { 'a@1.0.0': { engines: { node: '>=18' } } })) as Json

    expect(packages['a@1.0.0']).toEqual({ engines: { node: '>=18' } })
  })

  it.each([
    ['a specifier no version follows from', project({ a: '^1.0.0' }), 'no version follows from "^1.0.0"'],
    ['a catalog entry no version follows from',
      v13({ settings: { catalogs: { default: { a: '^1.0.0' } } } }), 'the specifier of a in the catalog default'],
    ['two values of one integrity',
      project({}, { 'a@1.0.0': { resolution: { integrity: 'sha512-AAAA' }, integrity: 'sha512-BBBB' } }), 'two different values of integrity'],
    ['a binary without integrity',
      project({}, { 'a@tool:1.0.0': { resolution: { type: 'binary', url: 'https://example.com/a' } } }), 'a@runtime:1.0.0 records no integrity'],
    ['text that is not JSON', '{"lockfileVersion": "13.0",, }', 'not valid JSON'],
  ])('refuses %s', (_, text, message) => {
    expect(() => readV13(text)).toThrow(LockfileError)
    expect(() => readV13(text)).toThrow(message)
  })
})

describe('hashed peer suffixes', () => {
  // The limit makes pnpm hash every suffix but the shortest.
  const settings = { settings: { peersSuffixMaxLength: 10 } }
  const integrity = 'sha512-AAAA'
  const bound = (version: string, rest: Json = {}) => ({ specifier: '*', version, ...rest })
  const keysOf = (document: YamlMap) => Object.keys(document.snapshots as Json)

  it('are searched among the packages below, past one that is itself the peer', () => {
    // `c` binds `d`, and `d` binds `c` again: `a` has both in its suffix.
    const text = project({ a: '1.0.0', c: '1.0.0', d: '1.0.0' }, {
      'a@1.0.0': { integrity, dependencies: { al: 'c@1.0.0' }, peerDependencies: { c: { version: '1.0.0', below: true }, d: { version: '1.0.0', below: true } } },
      'c@1.0.0': { integrity, peerDependencies: { d: bound('1.0.0') } },
      'd@1.0.0': { integrity, peerDependencies: { c: bound('1.0.0') } },
    }, settings)
    const document = readV13(text)

    expect(keysOf(document)).toContainEqual(expect.stringMatching(/^a@1\.0\.0\([0-9a-f]{32}\)$/))
    expect(lockOf(readV13(writeV13(document)))).toEqual(lockOf(document))
  })

  it('are written from the peers the source named, where a search finds none', () => {
    const { document, peerHashes } = read(project({ a: '1.0.0', 'long-name': '1.0.0' }, {
      'a@1.0.0': { integrity, peerDependencies: { 'long-name': bound('1.0.0') } },
      'long-name@1.0.0': { integrity },
    }, settings))
    const [hash, groups] = [...peerHashes!][0]!

    expect(groups).toEqual(['long-name@1.0.0'])
    expect(keysOf(document)).toContain(`a@1.0.0(${hash})`)
    // Any preimage given for the hash is trusted, so the search is not run.
    expect(writeV13(document, { peerHashes })).toBe(writeV13(document))
  })
})

describe('unbound peers', () => {
  const text = `
importers:
  .:
    dependencies:
      a: { specifier: '*', version: 1.0.0 }
packages:
  a@1.0.0:
    resolution: { integrity: sha512-AAAA }
  b@1.0.0:
    resolution: { integrity: sha512-AAAA }
    peerDependencies: { c: '*' }
snapshots:
  a@1.0.0:
    dependencies: { b: 1.0.0 }
  b@1.0.0: {}
`
  const unbound = (state?: Parameters<typeof writeV13>[1]) => /"unboundPeerDependencies": \[\]/.test(writeV13(v9(text), state))

  it('are recorded as none where a pnpm lock lists none', () => {
    expect(unbound({ fromPnpm: true })).toBe(true)
  })

  it('are left to the graph where another package manager lists none', () => {
    expect(unbound({ fromPnpm: false })).toBe(false)
  })
})

describe('readV13 on hostile input', () => {
  const elapsed = (text: string): number => {
    const start = performance.now()
    expect(() => readV13(text)).toThrow(LockfileError)
    return performance.now() - start
  }

  it('reads an unclosed string in linear time', () => {
    expect(elapsed(`{"lockfileVersion": "13.0", "x": ${'"\\'.repeat(200_000)}`)).toBeLessThan(2_000)
  })

  it('stops when the peers of each level double the names', () => {
    const peers = (at: number) => Object.fromEntries([at + 1, at + 2].filter(to => to < 60).map(to => [`p${to}`, { version: '1.0.0' }]))
    const packages = Object.fromEntries(Array.from({ length: 60 }, (_, at) =>
      [`p${at}@1.0.0`, { integrity: 'sha512-AAAA', peerDependencies: peers(at) }]))

    expect(elapsed(project({ p0: '1.0.0' }, packages, { settings: { peersSuffixMaxLength: 1e12 } }))).toBeLessThan(2_000)
  })

  it('looks up a peer through a long chain once', () => {
    const count = 12_000
    const chain = Array.from({ length: count }, (_, at) => [`p${at}@1.0.0`, {
      integrity: 'sha512-AAAA',
      dependencies: { [`q${at}`]: '1.0.0', ...(at + 1 < count ? { [`p${at + 1}`]: '1.0.0' } : {}) },
    }])
    const ends = Array.from({ length: count }, (_, at) => [`q${at}@1.0.0`, {
      integrity: 'sha512-AAAA', peerDependencies: { r: { specifier: '*', version: '1.0.0' } },
    }])
    const shared = {
      'r@1.0.0': { integrity: 'sha512-AAAA', snapshots: ['1.0.0', '2.0.0'].map(version => ({ peerDependencies: { x: { version } } })) },
      'x@1.0.0': { integrity: 'sha512-AAAA' },
      'x@2.0.0': { integrity: 'sha512-AAAA' },
    }
    const text = project({ p0: '1.0.0' }, { ...Object.fromEntries([...chain, ...ends]), ...shared })
    const start = performance.now()

    expect((readV13(text) as Json).snapshots['q0@1.0.0(r@1.0.0(x@1.0.0))']).toBeDefined()
    expect(performance.now() - start).toBeLessThan(3_000)
  })
})

describe('readV13 and writeV13', () => {
  const PEERS = `
importers:
  .:
    dependencies:
      core: {specifier: 1.0.0, version: 1.0.0}
      core-next: {specifier: npm:core@2.0.0, version: core@2.0.0}
packages:
  core@1.0.0: {resolution: {integrity: sha512-AAAA}}
  core@2.0.0: {resolution: {integrity: sha512-BBBB}}
  helper@1.0.0:
    resolution: {integrity: sha512-CCCC}
    peerDependencies: {core: '*'}
snapshots:
  core@1.0.0: {dependencies: {helper: 1.0.0(core@1.0.0)}}
  core@2.0.0: {dependencies: {helper: 1.0.0(core@2.0.0)}}
  helper@1.0.0(core@1.0.0): {dependencies: {core: 1.0.0}}
  helper@1.0.0(core@2.0.0): {dependencies: {core: 2.0.0}}
`
  const OPTIONAL_PEERS = `
importers:
  .:
    dependencies:
      a: {specifier: 1.0.0, version: 1.0.0(p@1.0.0)}
      p: {specifier: 1.0.0, version: 1.0.0}
packages:
  a@1.0.0:
    resolution: {integrity: sha512-AAAA}
    peerDependencies: {p: ^1.0.0, q: '*'}
    peerDependenciesMeta: {p: {optional: true}, q: {optional: true}}
  p@1.0.0: {resolution: {integrity: sha512-BBBB}}
snapshots:
  a@1.0.0(p@1.0.0): {optionalDependencies: {p: 1.0.0}}
  p@1.0.0: {}
`
  const BELOW = `
importers:
  .:
    dependencies:
      parent: {specifier: 1.0.0, version: 1.0.0(peer@1.0.0)}
      peer: {specifier: 1.0.0, version: 1.0.0}
packages:
  child@1.0.0:
    resolution: {integrity: sha512-AAAA}
    peerDependencies: {peer: '*'}
  parent@1.0.0: {resolution: {integrity: sha512-BBBB}}
  peer@1.0.0: {resolution: {integrity: sha512-CCCC}}
snapshots:
  child@1.0.0(peer@1.0.0): {dependencies: {peer: 1.0.0}}
  parent@1.0.0(peer@1.0.0):
    dependencies: {child: 1.0.0(peer@1.0.0)}
    transitivePeerDependencies: [peer]
  peer@1.0.0: {}
`
  const RUNTIME = `
importers:
  .:
    devDependencies:
      node: {specifier: 'runtime:^22.0.0', version: 'runtime:22.0.0'}
packages:
  node@runtime:22.0.0:
    resolution:
      type: variations
      variants:
        - resolution:
            type: binary
            url: https://example.com/node-linux.tar.gz
            integrity: sha512-AAAA
          targets:
            - os: linux
              cpu: x64
              libc: musl
            - os: linux
              cpu: arm64
        - resolution: {type: binary, url: https://example.com/node-win.zip, integrity: sha512-BBBB}
          targets: [{os: win32, cpu: x64}]
    version: 22.0.0
    hasBin: true
snapshots:
  node@runtime:22.0.0: {}
`
  const DIRECTORY = `
importers: {}
packages:
  exact@1.0.0: {resolution: {integrity: sha512-AAAA}}
  local@file:local:
    resolution: {directory: local, type: directory}
    specifiers:
      dependencies: {exact: 1.0.0, ranged: ^1.0.0, unlinked: ^3.0.0}
      injected: [unlinked]
  ranged@1.2.0: {resolution: {integrity: sha512-BBBB}}
snapshots:
  exact@1.0.0: {}
  local@file:local: {dependencies: {exact: 1.0.0, ranged: 1.2.0}}
  ranged@1.2.0: {}
`

  it.each([
    ['a package that is the peer of its own dependency', PEERS],
    ['bound and unbound optional peers', OPTIONAL_PEERS],
    ['a peer only a dependency declares', BELOW],
    ['a runtime with platform variants', RUNTIME],
    ['what a directory package declares', DIRECTORY],
  ])('keep %s', (_, text) => {
    const document = v9(text)

    expect(lockOf(readV13(writeV13(document)))).toEqual(lockOf(document))
  })

  it('spell the runtime protocol as tool in v13', () => {
    const { projects, packages } = written(v9(RUNTIME))

    expect(projects['.'].devDependencies.node).toEqual({ specifier: 'tool:^22.0.0', version: 'tool:22.0.0' })
    expect(packages['node@tool:22.0.0'].resolution.variants[0]).toEqual({
      resolution: { type: 'binary', url: 'https://example.com/node-linux.tar.gz' },
      integrity: 'sha512-AAAA',
      targets: [{ os: 'linux', cpu: 'x64', libc: 'musl' }, { os: 'linux', cpu: 'arm64' }],
    })
  })
})
