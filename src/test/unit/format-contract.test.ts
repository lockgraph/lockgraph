import { describe, expect, it } from 'vitest'
import { unknownFormatError } from '../../main/ts/api/format-contract.ts'
import { parse, stringify } from '../../main/ts/index.ts'

describe('unknownFormatError', () => {
  it('quotes a value that could be a format id', () => {
    expect(unknownFormatError('pnpm9')).toMatchObject({ code: 'FORMAT_MISMATCH', message: 'unknown format id "pnpm9"' })
  })

  it('describes lockfile text by its length instead of quoting it', () => {
    const text = 'lockfileVersion: 9.0\n# https://u:SECRET@registry.example/\n'
    expect(unknownFormatError(text).message).toBe(`unknown format id (a string of ${text.length} characters, not a format id)`)
    expect(unknownFormatError(undefined).message).toBe('unknown format id (undefined)')
  })

  it('keeps a lock passed as the target out of the stringify error', () => {
    const graph = parse('{"name":"a","version":"1.0.0","lockfileVersion":3,"packages":{"":{"name":"a","version":"1.0.0"}}}', 'npm-3')
    const text = 'lockfileVersion: 9.0\n# https://u:SECRET@registry.example/\n'
    expect(() => stringify(graph, text as never)).toThrow(expect.objectContaining({ code: 'FORMAT_MISMATCH' }))
    expect(() => stringify(graph, text as never)).not.toThrow(/SECRET/)
  })
})
