import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

// GitHub's dependency graph reads these files anywhere in the repository except in
// folders named for vendored code, and raises Dependabot alerts for what they list.
const SCANNED = new Set([
  'package.json', 'package-lock.json', 'npm-shrinkwrap.json', 'yarn.lock', 'pnpm-lock.yaml', 'bun.lock', 'deno.lock',
])

function scannedFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) return entry.name === 'vendor' ? [] : scannedFiles(path)
    return SCANNED.has(entry.name) ? [path] : []
  })
}

describe('src/test', () => {
  it('keeps every manifest and lockfile under a vendor folder', () => {
    expect(scannedFiles('src/test')).toEqual([])
  })
})
