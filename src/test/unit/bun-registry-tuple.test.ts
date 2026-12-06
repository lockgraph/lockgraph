import { describe, expect, it } from 'vitest'
import { parse, stringify } from '../../main/ts/api/format-api.ts'

const integrity = 'sha512-6FlzubTLZG3J2a/NVCAleEhjzq5oxgHyaCU9yYXvcLsvoVaHJq/s5xXI6/XXP6tz7R9xAOtHnSO/tXtF3WRTlA=='
const sha1 = '574c8138ce1d2b5861f0b44579dbadd60c6615b2'
const manifests = { '': { name: 'root', version: '1.0.0', dependencies: { ms: '2.1.3' } } }
const sources = ['npm-3', 'yarn-classic', 'pnpm-v9'] as const
const targets = ['bun-text', 'bun-text-v2'] as const
const urls = [
  'https://registry.npmjs.org/ms/-/ms-2.1.3.tgz',
  'https://registry.yarnpkg.com/ms/-/ms-2.1.3.tgz',
  'https://packages.example.test/npm/ms/-/ms-2.1.3.tgz',
  'https://registry.npmjs.org/mirror/ms/-/ms-2.1.3.tgz',
]
const json = (text: string) => JSON.parse(text.replace(/,(\s*[}\]])/g, '$1'))

function input(source: typeof sources[number], url?: string): string {
  if (source === 'npm-3') return JSON.stringify({ name: 'root', version: '1.0.0', lockfileVersion: 3, packages: {
    '': manifests[''], 'node_modules/ms': { version: '2.1.3', ...(url === undefined ? {} : { resolved: url }), integrity },
  } })
  if (source === 'yarn-classic') return `# yarn lockfile v1\n\nms@2.1.3:\n  version "2.1.3"\n${url === undefined ? '' : `  resolved "${url}#${sha1}"\n`}  integrity ${integrity}\n`
  return `lockfileVersion: '9.0'\nimporters:\n  .:\n    dependencies:\n      ms:\n        specifier: 2.1.3\n        version: 2.1.3\npackages:\n  ms@2.1.3:\n    resolution: {integrity: ${integrity}${url === undefined ? '' : `, tarball: ${url}`}}\nsnapshots:\n  ms@2.1.3: {}\n`
}

describe('Bun cross-format registry tuple authority', () => {
  for (const target of targets) {
    for (const source of sources) {
      it.each(urls)(`${source} -> ${target}: recorded %s is determined and strictly emittable`, url => {
        const graph = parse(input(source, url), source, { manifests })
        const node = [...graph.nodes()].find(node => node.name === 'ms')!
        const before = graph.tarballOf(node.id)?.resolution
        expect(before).toEqual({ type: 'tarball', url })
        const output = stringify(graph, target)
        const field = json(output).packages.ms[1]
        const elided = url === urls[0] || (source === 'yarn-classic' && url === urls[1])
        expect(field).toBe(elided ? '' : `${url}${source === 'yarn-classic' ? `#${sha1}` : ''}`)
        expect(json(output).packages.ms[3]).toBe(integrity)
        expect(graph.tarballOf(node.id)?.resolution).toEqual(before)
        if (!elided) {
          const round = parse(output, target)
          const roundNode = [...round.nodes()].find(item => item.name === 'ms')!
          expect(roundNode.id).toBe(node.id)
          expect(round.tarballOf(roundNode.id)?.resolution).toEqual(before)
        }
      })
    }

    it(`${target}: genuinely unrecorded pnpm registry stays unknown`, () => {
      const graph = parse(input('pnpm-v9'), 'pnpm-v9', { manifests })
      const output = stringify(graph, target)
      expect(json(output).packages.ms[1]).toBe('')
      const round = parse(output, target)
      expect(round.tarballOf('ms@2.1.3')?.resolution).toEqual({ type: 'registry' })
      expect(output).not.toMatch(/registry\.npmjs|registry\.yarnpkg/)
    })

    it(`${target}: pnpm source identity survives a portable carrier without a target-only exception`, () => {
      const pnpm = parse(input('pnpm-v9', urls[2]), 'pnpm-v9', { manifests })
      expect(() => stringify(pnpm, target)).not.toThrow()
      const otherSource = parse(stringify(pnpm, 'lockgraph'), 'lockgraph')
      expect(() => stringify(otherSource, target)).not.toThrow()
      const node = [...otherSource.nodes()].find(item => item.name === 'ms')!
      const payload = otherSource.tarballOf(node.id)!
      // A manually inconsistent bare identity is still not a generic
      // comparison alias. Keep the positive URL/checksum and remove only its
      // identity slot: strict conversion must detect the resulting rekey.
      const bare = otherSource.mutate(mutation => {
        mutation.replaceNode(node.id, { ...node, id: 'ms@2.1.3', source: undefined })
        mutation.removeTarball({ name: node.name, version: node.version, source: node.source })
        mutation.setTarball({ name: node.name, version: node.version }, payload)
      }).graph
      expect(() => stringify(bare, target)).toThrow(expect.objectContaining({ code: 'IRREDUCIBLE_LOSS' }))
    })

    it(`${target}: native explicit tuple keeps replay bytes and positive resolution`, () => {
      const url = `${urls[2]}#${sha1}`
      const native = `{"lockfileVersion":${target === 'bun-text' ? 1 : 2},"configVersion":1,"workspaces":{"":{"name":"root","dependencies":{"ms":"2.1.3"}}},"packages":{"ms":["ms@2.1.3","${url}",{},"${integrity}"]}}`
      const graph = parse(native, target)
      const output = stringify(graph, target)
      expect(json(output).packages.ms[1]).toBe(url)
      expect(stringify(parse(output, target), target)).toBe(output)
      const node = [...graph.nodes()].find(item => item.name === 'ms')!
      expect(graph.tarballOf(node.id)?.resolution).toEqual({ type: 'tarball', url: urls[2] })
    })

    it(`${target}: a supplied registry cannot overwrite an explicit tuple URL`, () => {
      const native = JSON.stringify({ lockfileVersion: target === 'bun-text' ? 1 : 2, workspaces: { '': {} }, packages: { ms: ['ms@2.1.3', urls[2], {}, integrity] } })
      const graph = parse(native, target, { registry: 'https://different.example.test/' })
      const node = [...graph.nodes()].find(item => item.name === 'ms')!
      expect(graph.tarballOf(node.id)?.resolution).toEqual({ type: 'tarball', url: urls[2] })
    })

    it(`${target}: same name/version from distinct recorded hosts does not collapse or misroute aliases`, () => {
      const generation = target === 'bun-text' ? 1 : 2
      const other = 'https://other.example.test/ms/-/ms-2.1.3.tgz'
      const graph = parse(JSON.stringify({ lockfileVersion: generation, configVersion: 1,
        workspaces: { '': { name: 'root', dependencies: { left: 'npm:ms@2.1.3', right: 'npm:ms@2.1.3' } } },
        packages: { left: ['ms@2.1.3', urls[2], {}, integrity], right: ['ms@2.1.3', other, {}, integrity] },
      }), target)
      const nodes = [...graph.nodes()].filter(item => item.name === 'ms')
      expect(nodes).toHaveLength(2)
      expect(nodes[0]!.id).not.toBe(nodes[1]!.id)
      const root = [...graph.roots()][0]!
      const urlsByAlias = Object.fromEntries(graph.out(root).map(edge => [edge.attrs?.alias,
        graph.tarballOf(edge.dst)?.resolution,
      ]))
      expect(urlsByAlias.left).toEqual({ type: 'tarball', url: urls[2] })
      expect(urlsByAlias.right).toEqual({ type: 'tarball', url: other })
      expect(json(stringify(graph, target)).packages).toMatchObject({
        left: ['ms@2.1.3', urls[2], {}, integrity], right: ['ms@2.1.3', other, {}, integrity],
      })
    })

    it(`${target}: a new custom authority cannot replay a stale empty tuple slot`, () => {
      const graph = parse(JSON.stringify({ lockfileVersion: target === 'bun-text' ? 1 : 2, configVersion: 1,
        workspaces: { '': { name: 'root', dependencies: { ms: '2.1.3' } } },
        packages: { ms: ['ms@2.1.3', '', {}, integrity] },
      }), target)
      const changed = graph.mutate(m => m.setTarball({ name: 'ms', version: '2.1.3' }, {
        ...graph.tarballOf('ms@2.1.3'), resolution: { type: 'tarball', url: urls[2]! },
      })).graph
      expect(() => stringify(changed, target)).toThrow(expect.objectContaining({ code: 'IRREDUCIBLE_LOSS' }))
      expect(json(stringify(changed, target, { strict: false })).packages.ms[1]).toBe(urls[2])
    })

    it(`${target}: Classic fragment-only integrity is promoted, not dropped`, () => {
      const source = input('yarn-classic', urls[2]).replace(`  integrity ${integrity}\n`, '')
      const graph = parse(source, 'yarn-classic', { manifests })
      const output = stringify(graph, target)
      expect(json(output).packages.ms[1]).toBe(`${urls[2]}#${sha1}`)
      expect(json(output).packages.ms[3]).toBe(`sha1-${Buffer.from(sha1, 'hex').toString('base64')}`)
    })
  }
})
