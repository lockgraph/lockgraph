import { describe, expect, it } from 'vitest'
import { trimTrailing } from '../../main/ts/recipe/trim-trailing.ts'

describe('trimTrailing', () => {
  it('removes only the trailing run of the given character', () => {
    expect(trimTrailing('https://a//b///', '/')).toBe('https://a//b')
    expect(trimTrailing('a.b..', '.')).toBe('a.b')
    expect(trimTrailing('a.b..', '/')).toBe('a.b..')
    expect(trimTrailing('///', '/')).toBe('')
    expect(trimTrailing('', '/')).toBe('')
  })

  it('reads a long inner run once', () => {
    const value = `a${'/'.repeat(200_000)}b`
    const start = performance.now()
    expect(trimTrailing(value, '/')).toBe(value)
    expect(performance.now() - start).toBeLessThan(1000)
  })
})
