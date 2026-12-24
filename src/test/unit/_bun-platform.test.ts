import { describe, expect, it } from 'vitest'

import { platformListOf } from '../../main/ts/formats/_bun-platform.ts'

// Each expectation is what bun 1.3.14 and 1.4.5 wrote for a manifest with that list.
describe('platformListOf', () => {
  it.each([
    [['linux'], 'linux'],
    [['darwin', 'linux'], ['linux', 'darwin']],
    [['!win32'], '!win32'],
    [['!win32', '!aix'], ['!aix', '!win32']],
    [['win32', 'linux', 'darwin', 'freebsd'], ['!aix', '!sunos', '!android', '!openbsd']],
  ])('writes os %j as the shorter list, in bun order', (declared, expected) => {
    expect(platformListOf('os', declared)).toEqual(expected)
  })

  it.each([
    [['x32', 'ppc', 'mips', 's390', 'mipsel'], ['ppc', 'x32', 'mips', 's390', 'mipsel']],
    [['!x32', '!ppc', '!mips', '!s390', '!mipsel', '!ia32'], ['arm', 'x64', 'arm64', 'ppc64', 's390x']],
  ])('writes cpu %j as the shorter list, in bun order', (declared, expected) => {
    expect(platformListOf('cpu', declared)).toEqual(expected)
  })

  it('lets an exclusion win over the same name', () => {
    expect(platformListOf('os', ['linux', '!linux'])).toBe('none')
    expect(platformListOf('os', ['linux', '!win32'])).toBe('linux')
  })

  it('ignores a name bun does not know', () => {
    expect(platformListOf('os', ['foo', 'linux'])).toBe('linux')
    expect(platformListOf('os', ['!foo', '!linux'])).toBe('!linux')
    expect(platformListOf('os', ['!foo'])).toBeUndefined()
  })

  it('writes none when no known platform is left', () => {
    expect(platformListOf('os', ['openharmony'])).toBe('none')
    expect(platformListOf('cpu', ['wasm32'])).toBe('none')
  })

  it('reads any as every platform when nothing else is named', () => {
    expect(platformListOf('cpu', ['any'])).toBeUndefined()
    expect(platformListOf('os', ['any', '!linux'])).toBe('!linux')
    expect(platformListOf('os', ['any', 'linux'])).toBe('linux')
  })

  it('names a single libc and omits a list of both', () => {
    expect(platformListOf('libc', ['glibc'])).toBe('glibc')
    expect(platformListOf('libc', ['musl', 'glibc'])).toBeUndefined()
  })

  it('writes nothing for a missing or empty list', () => {
    expect(platformListOf('os', undefined)).toBeUndefined()
    expect(platformListOf('os', [])).toBeUndefined()
  })
})
