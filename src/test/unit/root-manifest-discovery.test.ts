import fs, { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { convert, parse, stringify, type Diagnostic } from '../../main/ts/index.ts'
import { parse as parseInternal, stringify as stringifyInternal } from '../../main/ts/api/format-api.ts'

const pnpm = "lockfileVersion: '9.0'\n\nimporters:\n  .: {}\n"
const roots: string[] = []
function project(manifest?: object): string {
  const parent = mkdtempSync(join(tmpdir(), 'lockgraph-root-manifest-'))
  roots.push(parent)
  const root = join(parent, 'some-dir')
  mkdirSync(root)
  if (manifest !== undefined) writeFileSync(join(root, 'package.json'), JSON.stringify(manifest))
  return root
}

afterEach(() => {
  vi.restoreAllMocks()
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

describe('explicit project root manifest discovery', () => {
  it('parse with cwd discovers real root name and version', () => {
    const cwd = project({ name: 'real-name', version: '2.3.4' })
    expect(JSON.parse(stringify(parse(pnpm, 'pnpm-v9', { cwd }), 'npm-3')))
      .toMatchObject({ name: 'real-name', version: '2.3.4', packages: { '': { name: 'real-name', version: '2.3.4' } } })
  })

  it('legacy workspaceRoot discovers the same root identity', () => {
    const workspaceRoot = project({ name: 'real-name', version: '2.3.4' })
    const graph = parseInternal(pnpm, 'pnpm-v9', { workspaceRoot })
    expect(JSON.parse(stringifyInternal(graph, 'npm-3'))).toMatchObject({ name: 'real-name', version: '2.3.4' })
  })

  it.each([{}, { version: '2.3.4' }])('derives basename only from an existing nameless manifest %j', manifest => {
    const cwd = project(manifest)
    const output = JSON.parse(stringify(parse(pnpm, 'pnpm-v9', { cwd }), 'npm-3'))
    expect(output.name).toBe('some-dir')
    expect(output.packages['']).not.toHaveProperty('name')
    if ('version' in manifest) expect(output.version).toBe('2.3.4')
    else expect(output).not.toHaveProperty('version')
  })

  it.each(['missing', 'unreadable', 'malformed'])('defers instead of guessing when root manifest is %s', state => {
    const cwd = project()
    if (state === 'unreadable') mkdirSync(join(cwd, 'package.json'))
    if (state === 'malformed') writeFileSync(join(cwd, 'package.json'), '{')
    const diagnostics: Diagnostic[] = []
    const graph = parse(pnpm, 'pnpm-v9', { cwd })
    const output = JSON.parse(stringify(graph, 'npm-3', { strict: false, onDiagnostic: d => diagnostics.push(d) }))
    expect(output).not.toHaveProperty('name')
    expect(diagnostics).toContainEqual(expect.objectContaining({
      code: 'NPM_ROOT_NAME_UNKNOWN', message: expect.stringMatching(/manifest.*(?:unreadable|could not be read)/i),
    }))
    expect(() => stringify(graph, 'npm-3')).toThrow(expect.objectContaining({ code: 'ENRICH_REQUIRED' }))
  })

  it('explicit parse manifests win over disk and avoid manifest reads', () => {
    const cwd = project({ name: 'disk-name', version: '1.0.0' })
    const read = vi.spyOn(fs, 'readFileSync')
    const graph = parse(pnpm, 'pnpm-v9', { cwd, manifests: { '': { name: 'explicit', version: '4.5.6' } } })
    expect(JSON.parse(stringify(graph, 'npm-3'))).toMatchObject({ name: 'explicit', version: '4.5.6' })
    expect(read.mock.calls.filter(([file]) => String(file).endsWith('package.json'))).toHaveLength(0)
  })

  it('native npm root fields retain authority over a different disk manifest', () => {
    const cwd = project({ name: 'disk-name', version: '1.0.0' })
    const input = JSON.stringify({ lockfileVersion: 3, name: 'native-top', version: '2.0.0', packages: { '': { name: 'native-entry', version: '3.0.0' } } })
    expect(JSON.parse(stringify(parse(input, 'npm-3', { cwd }), 'npm-3')))
      .toMatchObject({ name: 'native-top', version: '2.0.0', packages: { '': { name: 'native-entry', version: '3.0.0' } } })
  })

  it('parse without an explicit project root remains filesystem-independent', () => {
    const read = vi.spyOn(fs, 'readFileSync').mockImplementation(() => { throw new Error('unexpected filesystem read') })
    const graph = parse(pnpm, 'pnpm-v9')
    expect(() => stringify(graph, 'npm-3')).toThrow(expect.objectContaining({ code: 'ENRICH_REQUIRED' }))
    expect(read).not.toHaveBeenCalled()
  })

  it('stringify uses captured manifest evidence without rereading the project', () => {
    const cwd = project({ name: 'captured', version: '2.3.4' })
    const graph = parse(pnpm, 'pnpm-v9', { cwd })
    writeFileSync(join(cwd, 'package.json'), JSON.stringify({ name: 'changed', version: '9.0.0' }))
    const read = vi.spyOn(fs, 'readFileSync')
    expect(JSON.parse(stringify(graph, 'npm-3'))).toMatchObject({ name: 'captured', version: '2.3.4' })
    expect(read).not.toHaveBeenCalled()
  })

  it('convert discovers root identity through its existing manifest FileSource seam', async () => {
    const cwd = project({ name: 'wrong-host-name', version: '1.0.0' })
    const readFile = vi.fn(async () => JSON.stringify({ name: 'virtual-name', version: '2.3.4' }))
    const glob = vi.fn(async () => ['package.json'])
    const fs = { readFile, glob, realpath: async (path: string) => path }
    const output = JSON.parse(await convert(pnpm, { target: 'npm-3', cwd, fs }))
    expect(output).toMatchObject({ name: 'virtual-name', version: '2.3.4' })
    expect(readFile).toHaveBeenCalledExactlyOnceWith(join(cwd, 'package.json'))
    expect(glob).toHaveBeenCalledExactlyOnceWith(['package.json'], expect.objectContaining({ cwd }))
  })

  it('convert with cwd only reads a real named manifest', async () => {
    const cwd = project({ name: 'real-name', version: '2.3.4' })
    expect(JSON.parse(await convert(pnpm, { target: 'npm-3', cwd })))
      .toMatchObject({ name: 'real-name', version: '2.3.4' })
  })

  it('explicit convert manifest sources win over disk', async () => {
    const cwd = project({ name: 'disk-name', version: '1.0.0' })
    const output = JSON.parse(await convert(pnpm, {
      target: 'npm-3', cwd, sources: { manifests: { 'package.json': '{"name":"explicit","version":"4.5.6"}' } },
    }))
    expect(output).toMatchObject({ name: 'explicit', version: '4.5.6' })
  })

  it('convert never falls back to host manifest reads when its filesystem cannot read the root', async () => {
    const cwd = project({ name: 'host-must-not-leak' })
    const diagnostics: Diagnostic[] = []
    let error: unknown
    try {
      await convert(pnpm, {
        target: 'npm-3', cwd,
        fs: { realpath: async path => path, glob: async () => ['package.json'], readFile: async () => { throw new Error('unreadable') } },
        onDiagnostic: d => diagnostics.push(d),
      })
    } catch (caught) { error = caught }
    expect(error).toMatchObject({ code: 'ENRICH_REQUIRED' })
    // The unknown root name is why the call refused, so it rides the throw.
    expect((error as { diagnostics: Diagnostic[] }).diagnostics)
      .toContainEqual(expect.objectContaining({ code: 'NPM_ROOT_NAME_UNKNOWN' }))
    expect(diagnostics).not.toContainEqual(expect.objectContaining({ code: 'NPM_ROOT_NAME_UNKNOWN' }))
  })
})
