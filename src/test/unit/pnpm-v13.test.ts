import { describe, expect, it } from 'vitest'
import { check, enrich, optimize, parse, stringify } from '../../main/ts/formats/pnpm-v13.ts'
import { detect, parse as parseAs, stringify as stringifyAs } from '../../main/ts/api/format-api.ts'
import { mkIntegrity } from '../_integrity-fixtures.ts'
import { expectEmptyGraphDiff, fixture, FIXTURES, parseFixtureGraph, templateRootOf, type PnpmFamilySpec } from './_pnpm-flat-test-utils.ts'
import { registerPnpmFlatSuite } from './_pnpm-flat-suite.ts'

const SPEC: PnpmFamilySpec = {
  label: 'pnpm-v13',
  lockfileVersion: '13.0',
  diagPrefix: 'PNPM_V13',
  fixtureSuffix: 'pnpm-v13.lock',
  adapter: { check, parse, stringify, enrich, optimize },
  // pnpm 12 does not read the yarn patch protocol, so it writes no lock for `patch-yarn`.
  fixtures: FIXTURES.filter(name => name !== 'patch-yarn'),
  text: {
    header: '{\n\t"lockfileVersion": "13.0",\n\n',
    setting: '\n\t\t"autoInstallPeers": ',
    settings: /"settings": \{\n\t\t"autoDedupe": (true|false),\n\t\t"autoInstallPeers": (true|false),/,
    scopedKeys: ['\t\t"@sindresorhus/is@', '\t\t"@types/node@'],
    resolution: '\n\t\t\t"integrity": "sha512-',
    patch: ['"overrides": {', '"patch:'],
  },
  crossVersionRejects: ['pnpm-v5.lock', 'pnpm-v6.lock', 'pnpm-v9.lock'],
}

registerPnpmFlatSuite(SPEC)

const FEATURES = 'pnpm-features'
const own = (name: string): string => fixture(`${name}/pnpm-v13.lock`)

describe('pnpm-v13 — text', () => {
  it.each([...SPEC.fixtures!.filter(name => name !== 'yarn-crlf'), FEATURES])('rewrites the pnpm lock of %s byte for byte', name => {
    const graph = parse(own(name), { workspaceRoot: templateRootOf(name) })

    expect(stringify(graph)).toBe(own(name))
  })

  it.each([
    ['as pnpm writes it', own('simple')],
    ['without line breaks', JSON.stringify(JSON.parse(own('simple').replace(/,(?=\s*[}\]])/g, '')))],
    ['written as YAML', "lockfileVersion: '13.0'\nprojects:\n  .: {}\n"],
  ])('detects a lock %s', (_, text) => {
    expect(detect(text)).toBe('pnpm-v13')
  })

  it('does not take the version of another field for its own', () => {
    expect(check('{"packages": {}, "note": "\\"lockfileVersion\\": \\"13.0\\""}')).toBe(false)
  })

  it('keeps the boot document, which stays in the v9 format', () => {
    const boot = "---\nlockfileVersion: '9.0'\n\nimporters:\n\n  .: {}\n\n---\n"

    expect(detect(boot + own('simple'))).toBe('pnpm-v13')
    expect(stringify(parse(boot + own('simple')))).toBe(boot + own('simple'))
  })
})

describe('pnpm-v13 — conversion', () => {
  it.each([...SPEC.fixtures!.filter(name => name !== 'yarn-crlf')])('turns the v9 lock of %s into the lock pnpm writes, and back', name => {
    const v13 = stringifyAs('pnpm-v13', parseAs('pnpm-v9', fixture(`${name}/pnpm-v9.lock`)))
    const v9 = stringifyAs('pnpm-v9', parseAs('pnpm-v13', v13))

    expect(v13).toBe(own(name))
    expectEmptyGraphDiff(parse(v13).diff(parseAs('pnpm-v9', v9)))
  })

  it('leaves the settings only v13 records out of v9', () => {
    const output = stringifyAs('pnpm-v9', parseAs('pnpm-v13', own('simple')))

    expect(output).toContain('autoInstallPeers: true')
    expect(output).not.toMatch(/autoDedupe|dedupeInjectedDeps|dedupePeerDependents|linkWorkspacePackages/)
  })

  it('keeps the settings of a v13 lock as they are recorded', () => {
    const recorded = own('simple').replace('"autoDedupe": false', '"autoDedupe": true').replace(/\t\t"linkWorkspacePackages": false,\n/, '')

    expect(stringify(parse(recorded))).toBe(recorded)
  })
})

describe('pnpm-v13 — byte order mark', () => {
  it('is skipped, as pnpm does', () => {
    const lockfile = own('simple')

    expect(detect(`\uFEFF${lockfile}`)).toBe('pnpm-v13')
    expectEmptyGraphDiff(parse(`\uFEFF${lockfile}`).diff(parse(lockfile)))
  })
})

describe('pnpm-v13 — modified graphs', () => {
  it('moves the instances bound to a peer when the peer moves', () => {
    const integrity = mkIntegrity('sha512-AAAA')
    const original = parseFixtureGraph(SPEC, 'peers-basic')
    const react = original.getNode('react@18.2.0')!
    const reactDom = original.getNode('react-dom@18.2.0(react@18.2.0)')!
    const { graph } = original.mutate(m => {
      m.replaceNode(react.id, { ...react, id: 'react@18.3.1', version: '18.3.1' })
      m.setTarball({ name: 'react', version: '18.3.1' }, { integrity })
      m.removeTarball({ name: 'react', version: '18.2.0' })
      m.replacePeerContext(reactDom.id, ['react@18.3.1'])
    })
    const text = stringify(graph)

    expect(text).toContain('"react@18.3.1": {')
    expect(text).not.toContain('react@18.2.0')
    expectEmptyGraphDiff(graph.diff(parse(text)))
  })
})
