import { createRequire } from 'node:module'
import { describe, expect, it } from 'vitest'
import { emitYaml, flowMap, readYaml } from '../../main/ts/formats/_pnpm-yaml.ts'

// pnpm writes `pnpm-lock.yaml` with its bundled js-yaml (`dump(lockfile,
// LOCKFILE_YAML_FORMAT)`). That dumper, loaded from the vendored pm-pnpm-10 bundle,
// is the oracle for how a scalar is spelled: lockgraph must write each value the
// way pnpm would, and pnpm's reader must get the same value back.
const require = createRequire(import.meta.url)
const loadPnpm = require('../helpers/native-parsers/pnpm.cjs') as (alias: string) => {
  load: (text: string) => unknown
  dump: (value: unknown, options: object) => string
}
const pnpm = loadPnpm('pm-pnpm-10')
const LOCKFILE_YAML_FORMAT = { blankLines: true, lineWidth: -1, noCompatMode: true, noRefs: true, sortKeys: false }

const VALUES = [
  // Multi-line strings become literal blocks with exact chomping.
  'line one\n\nline two', 'line one\nline two\n', 'trail two\n\n', ' leading space\nnext',
  // A leading quote or `=`, surrounding whitespace and a trailing `:` force quoting.
  "'github' has been renamed to '@octokit/rest'", '"double" start', '=1.0.0', 'ends with colon:', ' lead', 'trail ',
  // Flow indicators, YAML indicators and comment starts.
  '${REGISTRY}/x.tgz', 'a, b', 'a[b]', '@scope/x', '-dash', '#hash', 'a #b', 'a#b', 'x: y', 'workspace: *',
  '!os=win32', '%x', '`tick`', '|pipe', '>gt', '*star', '&amp', '?q',
  // Implicit types of the YAML 1.2 core schema read back as numbers or null.
  '1.0', '0x1F', '1e3', '.inf', 'NaN', 'true', 'null', '~',
  // YAML 1.1 words and ordinary values stay plain.
  'yes', 'on', 'off', 'ünïcödé', 'link:packages/a', 'sha512-abc+/=', 'https://x/y#sha', 'a\tb',
]

describe('infra: pnpm YAML spelling against pnpm\'s own dumper', () => {
  it.each(VALUES.map(value => [JSON.stringify(value), value] as const))('%s is spelled as pnpm spells it', (_label, value) => {
    const nested = { packages: { 'q@1.4.1': { deprecated: value } } }

    expect(emitYaml({ k: value }, { topLevelOrder: ['k'] })).toBe(pnpm.dump({ k: value }, LOCKFILE_YAML_FORMAT))
    // `packages:` is a section: pnpm's `blankLines` puts a blank line before each entry.
    const sectioned = { topLevelOrder: ['packages'], topLevelSectionKeys: ['packages'] }
    expect(emitYaml(nested, sectioned)).toBe(pnpm.dump(nested, LOCKFILE_YAML_FORMAT))
    expect(readYaml(emitYaml(nested, sectioned))).toEqual(nested)
  })

  it.each(VALUES.map(value => [JSON.stringify(value), value] as const))('%s reads back exactly from a flow map', (_label, value) => {
    const output = emitYaml({ resolution: flowMap({ tarball: value }) }, { topLevelOrder: ['resolution'] })

    expect((pnpm.load(output) as { resolution: { tarball: unknown } }).resolution.tarball).toBe(value)
  })
})
