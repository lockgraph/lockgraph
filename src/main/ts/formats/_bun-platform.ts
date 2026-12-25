// How bun spells a package's `os`, `cpu` and `libc` in its text lock.
//
// bun keeps each field as a set over the platforms it knows and writes the shorter
// of the two lists: the members, or the others with `!`. A name it does not know
// counts for nothing. The names stand in the order bun writes them.

const KNOWN = {
  os: ['aix', 'linux', 'sunos', 'win32', 'darwin', 'android', 'freebsd', 'openbsd'],
  cpu: ['arm', 'ppc', 'x32', 'x64', 'ia32', 'mips', 's390', 'arm64', 'ppc64', 's390x', 'mipsel'],
  libc: ['musl', 'glibc'],
} as const

export type PlatformKey = keyof typeof KNOWN

/** The value bun writes for a manifest's list, or `undefined` when it writes no field. */
export function platformListOf(
  key: PlatformKey,
  declared: readonly string[] | undefined,
): string | string[] | undefined {
  if (declared === undefined || declared.length === 0) return undefined
  const known: readonly string[] = KNOWN[key]
  const excluded = new Set(declared.filter(name => name.startsWith('!')).map(name => name.slice(1)))
  const listed = declared.filter(name => !name.startsWith('!'))
  const named = new Set(listed.filter(name => known.includes(name)))
  const excludes = known.some(name => excluded.has(name))
  const startsFull = named.size === 0 && (excludes || listed.length === 0 || listed.includes('any'))
  const included = known.filter(name => (startsFull || named.has(name)) && !excluded.has(name))
  const others = known.filter(name => !included.includes(name))
  if (others.length === 0) return undefined
  if (included.length === 0) return 'none'
  // `libc` has two members, and bun names the one it wants.
  const written = key === 'libc' || others.length > included.length ? included : others.map(name => `!${name}`)
  return written.length === 1 ? written[0] : written
}
