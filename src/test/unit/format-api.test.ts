import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import type { Graph } from '../../main/ts/graph.ts'
import { LockfileError } from '../../main/ts/api/errors.ts'
import {
  check,
  debugSnapshotDelta,
  detect,
  isFormatId,
  parse,
  stringify,
} from '../../main/ts/api/format-api.ts'

import {
  complete as publicComplete,
  convert as publicConvert,
  LockfileError as PublicLockfileError,
  modify as publicModify,
  parse as publicParse,
  stringify as publicStringify,
} from '../../main/ts/index.ts'

const LOCKFILES = 'src/test/resources/fixtures/lockfiles/deps-with-scopes'
const pnpmLock = readFileSync(`${LOCKFILES}/pnpm-v9.lock`, 'utf8')
const npmLock = readFileSync(`${LOCKFILES}/npm-3.lock`, 'utf8')

const ids = (graph: Graph): string[] => [...graph.nodes()].map(node => node.id).sort()

function parseError(input: string): LockfileError {
  let error: unknown
  try { parse(input) } catch (caught) { error = caught }
  expect(error).toBeInstanceOf(LockfileError)
  return error as LockfileError
}

describe('isFormatId', () => {
  it('accepts every shipped id', () => {
    for (const id of ['npm-1', 'npm-3', 'pnpm-v9', 'yarn-classic', 'deno-v5', 'lockgraph']) {
      expect(isFormatId(id)).toBe(true)
    }
  })

  it('rejects a lockfile body, which is what makes argument order decidable', () => {
    expect(isFormatId(pnpmLock)).toBe(false)
    expect(isFormatId(npmLock)).toBe(false)
    expect(isFormatId('npm')).toBe(false)
    expect(isFormatId(undefined)).toBe(false)
    expect(isFormatId({ format: 'npm-3' })).toBe(false)
  })
})

describe('parse', () => {
  it('takes the input first with the format second', () => {
    expect([...parse(pnpmLock, 'pnpm-v9').nodes()].length).toBeGreaterThan(0)
  })

  it('takes the format from an options bag', () => {
    expect([...parse(pnpmLock, { format: 'pnpm-v9' }).nodes()].length).toBeGreaterThan(0)
  })

  it('detects the format when none is given', () => {
    expect(detect(pnpmLock)).toBe('pnpm-v9')
    expect(ids(parse(pnpmLock))).toEqual(ids(parse(pnpmLock, 'pnpm-v9')))
  })

  it('still accepts the format-first order', () => {
    expect(ids(parse('pnpm-v9', pnpmLock))).toEqual(ids(parse(pnpmLock, 'pnpm-v9')))
  })

  it('passes options through in either order', () => {
    const seen: string[] = []
    parse(pnpmLock, 'pnpm-v9', { onDiagnostic: d => seen.push(d.code) })
    const legacy: string[] = []
    parse('pnpm-v9', pnpmLock, { onDiagnostic: d => legacy.push(d.code) })
    expect(seen).toEqual(legacy)
  })

  it('keeps options and format separate when both ride the bag', () => {
    const seen: string[] = []
    const graph = parse(pnpmLock, { format: 'pnpm-v9', onDiagnostic: d => seen.push(d.code) })
    expect([...graph.nodes()].length).toBeGreaterThan(0)
  })

  it('refuses when the format is neither given nor detectable', () => {
    const error = parseError('not a lockfile at all')
    expect(error.code).toBe('FORMAT_DETECT_FAILED')
    expect(error.message).toContain('pass it explicitly')
  })

  it('names a pre-npm-5 shrinkwrap with no integrity instead of treating it as junk', () => {
    const error = parseError(JSON.stringify({
      name: 'legacy-shrinkwrap',
      version: '1.0.0',
      dependencies: {
        dep: {
          version: '1.0.0',
          from: 'dep@1.0.0',
          resolved: 'https://registry.npmjs.org/dep/-/dep-1.0.0.tgz',
        },
      },
    }))

    expect(error.code).toBe('FORMAT_DETECT_FAILED')
    expect(error.diagnostics).toEqual([
      expect.objectContaining({
        code: 'NPM_SHRINKWRAP_PRE_LOCKFILE_VERSION',
        severity: 'error',
        message: expect.stringMatching(/pre-npm-5 shrinkwrap.*integrity.*refus/i),
      }),
    ])
  })

  it.each([
    {
      lockfileVersion: 2,
      input: { lockfileVersion: 2, requires: true, packages: {} },
    },
    {
      lockfileVersion: 3,
      input: { lockfileVersion: 3, requires: true },
    },
  ])('names a malformed npm-v$lockfileVersion lock with no packages root', ({
    lockfileVersion,
    input,
  }) => {
    const error = parseError(JSON.stringify(input))

    expect(error.code).toBe('FORMAT_DETECT_FAILED')
    expect(error.diagnostics).toEqual([
      expect.objectContaining({
        code: 'NPM_LOCKFILE_STRUCTURE_MISSING',
        severity: 'error',
        message: expect.stringMatching(
          new RegExp(`lockfileVersion ${lockfileVersion}.*packages.*root`, 'i'),
        ),
      }),
    ])
  })

  it('does not name an integrity-bearing pre-version object as the legacy corpus shape', () => {
    const error = parseError(JSON.stringify({
      dependencies: {
        dep: {
          version: '1.0.0',
          integrity: 'sha512-AAAA',
        },
      },
    }))
    expect(error.diagnostics).toEqual([])
  })

  it('does not name an arbitrary object as the legacy corpus shape', () => {
    expect(parseError(JSON.stringify({ name: 'not-a-lockfile' })).diagnostics).toEqual([])
  })

  it('detects and parses a producer-valid dependency-free npm-v2 lock', () => {
    const input = JSON.stringify({
      name: 'empty-project',
      version: '1.0.0',
      lockfileVersion: 2,
      requires: true,
      packages: {
        '': { name: 'empty-project', version: '1.0.0' },
      },
    })
    expect(detect(input)).toBe('npm-2')
    expect([...parse(input).nodes()].map(node => node.id)).toEqual(['empty-project@1.0.0'])
  })
})

describe('stringify', () => {
  const graph = parse(pnpmLock, 'pnpm-v9', { manifests: { '': { name: 'format-api-case' } } })

  it('takes the graph first with the format second', () => {
    expect(stringify(graph, 'npm-3')).toBe(stringify('npm-3', graph))
  })

  it('takes the format from an options bag', () => {
    expect(stringify(graph, { format: 'npm-3' })).toBe(stringify('npm-3', graph))
  })

  it('passes options through in either order', () => {
    expect(stringify(graph, 'npm-3', { lineEnding: 'crlf' }))
      .toBe(stringify('npm-3', graph, { lineEnding: 'crlf' }))
    expect(stringify(graph, { format: 'npm-3', lineEnding: 'crlf' }))
      .toBe(stringify('npm-3', graph, { lineEnding: 'crlf' }))
  })

  it('names a node no root or workspace reaches, in place of the generic mismatch', async () => {
    // `modify` rewires a's declaration to foo@2 and strands foo@1, which it reports in
    // `frontier.orphaned`; yarn 1 drops an entry nothing requests, so the output can't
    // carry it. The refusal must say which node, and `complete` must clear it.
    const lock = '# THIS IS AN AUTOGENERATED FILE. DO NOT EDIT THIS FILE DIRECTLY.\n# yarn lockfile v1\n\n\n'
      + 'bar@^1.0.0:\n  version "1.0.0"\n  resolved "https://registry.yarnpkg.com/bar/-/bar-1.0.0.tgz#0000000000000000000000000000000000000001"\n  dependencies:\n    foo "^2.0.0"\n\n'
      + 'foo@^1.0.0:\n  version "1.0.0"\n  resolved "https://registry.yarnpkg.com/foo/-/foo-1.0.0.tgz#0000000000000000000000000000000000000002"\n\n'
      + 'foo@^2.0.0:\n  version "2.0.0"\n  resolved "https://registry.yarnpkg.com/foo/-/foo-2.0.0.tgz#0000000000000000000000000000000000000003"\n'
    const manifests = {
      '': { name: 'root', version: '1.0.0', private: true, workspaces: ['a'] },
      a: { name: 'a', version: '1.0.0', dependencies: { foo: '^1.0.0', bar: '^1.0.0' } },
    }
    const bumped = await publicModify(
      publicParse(lock, 'yarn-classic', { manifests }),
      { kind: 'replaceRange', parent: 'a@1.0.0', name: 'foo', from: '^1.0.0', to: '^2.0.0' },
      { target: 'yarn-classic' },
    )
    expect([...bumped.frontier.orphaned]).toEqual(['foo@1.0.0'])

    let error: unknown
    try { publicStringify(bumped.graph, 'yarn-classic') } catch (caught) { error = caught }
    expect(error).toBeInstanceOf(PublicLockfileError)
    expect((error as PublicLockfileError).losses?.map(loss => [loss.feature, loss.subject]))
      .toEqual([['unreachable-node', 'foo@1.0.0']])
    expect((error as Error).message).toContain('unreachable-node')

    const pruned = await publicComplete(bumped.graph, { target: 'yarn-classic', seed: bumped.frontier, pruneOrphans: true })
    expect(pruned.removed).toEqual(['foo@1.0.0'])
    expect(publicStringify(pruned.graph, 'yarn-classic')).not.toContain('foo@^1.0.0')
  })

  it('refuses without a target format, which cannot be inferred from a graph', () => {
    let error: unknown
    try { stringify(graph) } catch (caught) { error = caught }
    expect(error).toBeInstanceOf(LockfileError)
    expect((error as LockfileError).code).toBe('INVALID_INPUT')
    expect((error as Error).message).toContain('target format is required')
  })
})

describe('settleDiagnostics', () => {
  // ERRORS/API contract: a refusal carries everything the operation emitted, and the
  // observer receives non-fatal findings only — fatal ones ride the throw.
  const refusing = () => publicParse(pnpmLock, 'pnpm-v9', { manifests: { '': { name: 'format-api-case' } } })

  it('puts the projection diagnostics of a strict stringify refusal on the error', () => {
    const observed: Array<{ severity: string, message: string }> = []
    let error: unknown
    try {
      publicStringify(refusing(), 'yarn-berry-v10', { onDiagnostic: diagnostic => observed.push(diagnostic) })
    } catch (caught) { error = caught }

    expect(error).toBeInstanceOf(PublicLockfileError)
    const refusal = error as PublicLockfileError
    expect(refusal.losses?.length).toBeGreaterThan(0)
    expect(refusal.diagnostics.some(diagnostic => diagnostic.severity === 'error')).toBe(true)
    expect(observed.map(diagnostic => diagnostic.severity)).not.toContain('error')
    // A loss that blocks the call was not accepted, so neither channel says it was.
    const accepted = (message: string) => message.startsWith('accepted berry-checksum projection loss')
    expect(observed.some(diagnostic => accepted(diagnostic.message))).toBe(false)
    expect(refusal.diagnostics.some(diagnostic => accepted(diagnostic.message))).toBe(false)
  })

  it('puts the projection diagnostics of a strict convert refusal on the error', async () => {
    const observed: string[] = []
    let error: unknown
    try {
      await publicConvert(npmLock, { target: 'yarn-berry-v10', onDiagnostic: diagnostic => observed.push(diagnostic.severity) })
    } catch (caught) { error = caught }

    expect(error).toBeInstanceOf(PublicLockfileError)
    expect((error as PublicLockfileError).diagnostics.some(diagnostic => diagnostic.severity === 'error')).toBe(true)
    expect(observed).not.toContain('error')
  })

  it('puts a convert refusal raised before projection on the error, not the observer', async () => {
    // deno.lock does not encode dev/production scope, so a cross-family convert
    // without the sibling manifest refuses before anything is emitted.
    const lock = `${JSON.stringify({
      version: '5',
      specifiers: { 'npm:left-pad@1': '1.3.0' },
      npm: { 'left-pad@1.3.0': { integrity: `sha512-${Buffer.alloc(64, 'a').toString('base64')}` } },
      workspace: { dependencies: ['npm:left-pad@1'] },
    }, null, 2)}\n`
    const observed: string[] = []
    let error: unknown
    try {
      await publicConvert(lock, { target: 'npm-3', onDiagnostic: diagnostic => observed.push(diagnostic.code) })
    } catch (caught) { error = caught }

    expect(error).toMatchObject({ code: 'INVALID_INPUT' })
    expect((error as PublicLockfileError).diagnostics.map(diagnostic => diagnostic.code)).toContain('DENO_MANIFEST_REQUIRED')
    expect(observed).not.toContain('DENO_MANIFEST_REQUIRED')
  })

  it('still delivers every diagnostic to the observer when strict is off', () => {
    const observed: string[] = []
    publicStringify(refusing(), 'yarn-berry-v10', { strict: false, onDiagnostic: diagnostic => observed.push(diagnostic.code) })

    expect(observed).toContain('PROJECTION_LOSS')
  })
})

describe('check', () => {
  it('takes the input first with the format second', () => {
    expect(check(pnpmLock, 'pnpm-v9')).toBe(true)
    expect(check(pnpmLock, 'npm-3')).toBe(false)
  })

  it('still accepts the format-first order', () => {
    expect(check('pnpm-v9', pnpmLock)).toBe(true)
    expect(check('npm-3', pnpmLock)).toBe(false)
  })
})

describe('round trip', () => {
  it('reads and writes through the input-first pair', () => {
    const out = stringify(parse(pnpmLock, { manifests: { '': { name: 'format-api-case' } } }), 'npm-3')
    expect(detect(out)).toBe('npm-3')
    expect(ids(parse(out))).toEqual(ids(parse(out, 'npm-3')))
  })
})

describe('debugSnapshotDelta', () => {
  const left = JSON.stringify({ nodes: [], edges: [], roots: [], tarballs: [['a@1', { keep: 1 }]] })
  const right = JSON.stringify({ nodes: [], edges: [], roots: [], tarballs: [['a@1', {}]] })

  const capture = (fn: () => void): string => {
    const write = process.stderr.write.bind(process.stderr)
    let out = ''
    process.stderr.write = ((chunk: string) => { out += chunk; return true }) as typeof write
    try { fn() } finally { process.stderr.write = write }
    return out
  }

  it('prints nothing unless LOCKGRAPH_DEBUG_SNAPSHOT is set', () => {
    const before = process.env.LOCKGRAPH_DEBUG_SNAPSHOT
    delete process.env.LOCKGRAPH_DEBUG_SNAPSHOT
    try {
      expect(capture(() => { debugSnapshotDelta(left, right) })).toBe('')
    } finally {
      if (before !== undefined) process.env.LOCKGRAPH_DEBUG_SNAPSHOT = before
    }
  })

  it('names the differing section and both sides when it is set', () => {
    const before = process.env.LOCKGRAPH_DEBUG_SNAPSHOT
    process.env.LOCKGRAPH_DEBUG_SNAPSHOT = '1'
    try {
      const out = capture(() => { debugSnapshotDelta(left, right) })
      expect(out).toContain('tarballs differ')
      expect(out).toContain('canonical ["a@1",{"keep":1}]')
      expect(out).toContain('reparsed  ["a@1",{}]')
      // Sections that agree stay quiet — the point is to name the one that moved.
      expect(out).not.toContain('nodes differ')
    } finally {
      if (before === undefined) delete process.env.LOCKGRAPH_DEBUG_SNAPSHOT
      else process.env.LOCKGRAPH_DEBUG_SNAPSHOT = before
    }
  })

  it('stays silent on unparseable input rather than throwing inside a diagnostic', () => {
    const before = process.env.LOCKGRAPH_DEBUG_SNAPSHOT
    process.env.LOCKGRAPH_DEBUG_SNAPSHOT = '1'
    try {
      expect(capture(() => { debugSnapshotDelta('not json', right) })).toBe('')
    } finally {
      if (before === undefined) delete process.env.LOCKGRAPH_DEBUG_SNAPSHOT
      else process.env.LOCKGRAPH_DEBUG_SNAPSHOT = before
    }
  })
})
