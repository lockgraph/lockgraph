#!/usr/bin/env node
// Rewrite relative `.ts` import/export specifiers to `.js` in the emitted
// declarations. tsc keeps the source `.ts` extensions (the project uses
// `allowImportingTsExtensions`); the shipped `.d.ts` must point at the emitted
// `.js`. Same post-process as google/zx's build-dts.
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { readFile, stat, unlink, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const DIST = 'dist'
const rewriteSpecifiers = source => source
  .replace(/(\bfrom\s*['"]\.[^'"]*)\.ts(['"])/g, '$1.js$2')
  .replace(/(\bimport\(['"]\.[^'"]*)\.ts(['"]\))/g, '$1.js$2')
const files = readdirSync(DIST, { recursive: true })
  .map(rel => rel.split('\\').join('/'))
let fixed = 0
for (const rel of files) {
  if (!rel.endsWith('.d.ts')) continue
  const path = `${DIST}/${rel}`
  const src = await readFile(path, 'utf8')
  const out = rewriteSpecifiers(src)
  if (out !== src) { await writeFile(path, out); fixed++ }
}
console.log(`fix-dts: rewrote .ts→.js specifiers in ${fixed} declaration files`)

// tsc emits declarations for every source file in the program, including
// implementation-only helpers that no published declaration can reach. Keep
// the package's declaration graph honest: start at package.json#exports type
// entries, follow relative declaration imports, and drop only files outside
// that transitive closure. Deep imports are denied by the exports map, so these
// files are not consumer surfaces; retaining them only inflates the tarball.
const pkg = JSON.parse(await readFile('package.json', 'utf8'))
const declarationFiles = files.filter(rel => rel.endsWith('.d.ts'))

// `tsconfig.dts.json` deliberately strips comments to keep the published type
// surface within its size budget. Preserve only the consumer-visible
// deprecations that are part of public compatibility contracts, and the
// entry-point docs added below.
const publicDeprecations = [
  {
    path: 'api/public/registry.d.ts',
    anchor: 'export type Ecosystem = RegistryConfigDialect;',
    marker: '/** @deprecated Use RegistryConfigDialect. The type is unchanged. */',
  },
  {
    path: 'enrich/refurbish.d.ts',
    anchor: 'export interface TarballSource extends NpmTarballSource {',
    marker: '/** @deprecated Pass RefurbishSources so npm tarballs and Yarn cache checksum evidence cannot be conflated. */',
  },
  {
    path: 'enrich/facade.d.ts',
    anchor: 'export declare function enrich(graph: Graph, sources: EnrichSources, options: Omit<EnrichOptions, \'sources\'>): Promise<EnrichResult>;',
    marker: '/** @deprecated Move sources into options.sources. */',
  },
  {
    path: 'convert/types.d.ts',
    anchor: '    readonly to: FormatId;',
    marker: '    /** @deprecated Use target. */',
  },
  {
    path: 'convert/types.d.ts',
    anchor: '    readonly targetVersion?: string;',
    marker: '    /** @deprecated Use target.managerVersion. */',
  },
  {
    path: 'completeness/types.d.ts',
    anchor: '    readonly target?: never;',
    marker: '    /** @deprecated Use target. */',
    replacement: '    readonly target?: never;\n    /** @deprecated Use target. */',
  },
  {
    path: 'completeness/types.d.ts',
    anchor: '    readonly targetVersion: string;',
    marker: '    /** @deprecated Use target.managerVersion. */',
  },
]
const countExact = (source, value) => source.split(value).length - 1
for (const deprecation of publicDeprecations) {
  const path = `${DIST}/${deprecation.path}`
  const source = await readFile(path, 'utf8')
  const markerCount = countExact(source, deprecation.marker)
  const anchorCount = countExact(source, deprecation.anchor)
  if (anchorCount !== 1 || markerCount > 1) {
    throw new Error(
      `fix-dts: expected one ${deprecation.path} anchor and at most one deprecation marker; found ${anchorCount} anchor(s), ${markerCount} marker(s)`,
    )
  }
  if (markerCount === 0) {
    const replacement = deprecation.replacement
      ?? `${deprecation.marker}\n${deprecation.anchor}`
    await writeFile(path, source.replace(deprecation.anchor, replacement))
  }
}

// Every runtime export of the package is a public entry point, and each one
// ships the doc comment its source declaration carries, so editors show it on
// hover. The comments are authored in the source; a second declaration emit
// that keeps comments supplies them, and only these are copied across. Each
// entry is the declaration file and the names it declares. The build fails
// when a runtime export is missing here or a declaration lacks its comment.
const entryPointDocs = [
  ['api/public/codecs.d.ts', ['detect', 'check', 'parse', 'stringify']],
  ['api/public/complete.d.ts', ['engines', 'license', 'selectConstrained', 'complete']],
  ['api/public/convert.d.ts', ['convert']],
  ['api/public/enrich.d.ts', ['enrich']],
  ['api/public/errors.d.ts', ['LockfileError']],
  ['api/public/frozen.d.ts', ['prepareFrozen', 'certifyFrozen']],
  ['api/public/modify.d.ts', ['modify']],
  ['api/public/optimize.d.ts', ['removeUnreachable']],
  ['api/public/refurbish.d.ts', ['refurbish']],
  ['api/public/registry.d.ts', ['resolveRegistry', 'liveRegistry', 'frozenRegistry', 'defaultFetch']],
  ['enrich/artifact-store.d.ts', ['lockgraphStore']],
  ['source/operations.d.ts', ['overrideSource', 'assertSource']],
  ['source/rules.d.ts', ['parseSourceRule']],
]
const runtimeExports = Object.keys(await import(pathToFileURL(resolve(DIST, 'index.js')).href)).sort()
const documentedExports = entryPointDocs.flatMap(([, names]) => names).sort()
const unlisted = runtimeExports.filter(name => !documentedExports.includes(name))
const notExported = documentedExports.filter(name => !runtimeExports.includes(name))
if (unlisted.length > 0 || notExported.length > 0) {
  throw new Error(
    `fix-dts: entry-point doc list differs from the runtime exports: unlisted [${unlisted}], not exported [${notExported}]`,
  )
}
// The `@see` links name the commit the package is built from, so a published
// version links to the API reference it shipped with. CI builds the release
// artifact at GITHUB_SHA, before the release step picks the version number, so
// the commit is known and the version is not. Any other build links to master.
const docsBase = 'https://github.com/lockgraph/lockgraph/blob/master/'
const docsRevision = /^[0-9a-f]{40}$/.test(process.env.GITHUB_SHA ?? '') ? process.env.GITHUB_SHA : 'master'
const pinDocsLinks = doc => doc.split(docsBase).join(`https://github.com/lockgraph/lockgraph/blob/${docsRevision}/`)
const commentedDist = mkdtempSync(join(tmpdir(), 'lockgraph-dts-'))
const entryDocsByPath = new Map()
try {
  const typescript = dirname(createRequire(import.meta.url).resolve('typescript/package.json'))
  const tsc = join(typescript, JSON.parse(await readFile(join(typescript, 'package.json'), 'utf8')).bin.tsc)
  execFileSync(process.execPath, [
    tsc, '-p', 'tsconfig.dts.json', '--removeComments', 'false', '--outDir', commentedDist,
  ], { stdio: 'inherit' })
  const declarationsOf = (source, names) => [...source.matchAll(
    new RegExp(`^export (?:declare (?:function|const|class)|interface) (${names.join('|')})\\b.*$`, 'gm'),
  )]
  for (const [rel, names] of entryPointDocs) {
    const commented = rewriteSpecifiers(await readFile(join(commentedDist, rel), 'utf8'))
    const path = `${DIST}/${rel}`
    let shipped = await readFile(path, 'utf8')
    const sources = declarationsOf(commented, names)
    const targets = declarationsOf(shipped, names)
    const undeclared = names.filter(name => !sources.some(match => match[1] === name))
    if (undeclared.length > 0) {
      throw new Error(`fix-dts: ${rel} declares no [${undeclared}]`)
    }
    if (sources.length !== targets.length
      || sources.some((match, index) => match[0] !== targets[index][0])) {
      throw new Error(`fix-dts: entry-point declarations of ${rel} differ between the two emits`)
    }
    // The doc is the run of lines directly above the declaration: a closing
    // ` */`, any ` *` lines, and the opening `/**` at the start of a line. Text
    // inside the comment, such as a `/**` glob, cannot end the scan early.
    const docs = sources.map(match => {
      const above = commented.slice(0, match.index).split('\n').slice(0, -1)
      let start = above.length - 1
      const single = /^\/\*\*.*\*\/$/.test(above[start] ?? '')
      if (!single) {
        if (above[start] !== ' */') start = -1
        else {
          start--
          while (start >= 0 && /^ \*( |$)/.test(above[start])) start--
          if (start >= 0 && above[start] !== '/**') start = -1
        }
      }
      if (start < 0) {
        throw new Error(`fix-dts: ${rel}: entry point lacks a doc comment: ${match[0]}`)
      }
      return pinDocsLinks(`${above.slice(start).join('\n')}\n`)
    })
    for (let index = targets.length - 1; index >= 0; index--) {
      const at = targets[index].index
      shipped = shipped.slice(0, at) + docs[index] + shipped.slice(at)
    }
    await writeFile(path, shipped)
    entryDocsByPath.set(rel, docs.map(doc => doc.trim()))
  }
} finally {
  rmSync(commentedDist, { recursive: true, force: true })
}
const entryDocCount = [...entryDocsByPath.values()].reduce((sum, docs) => sum + docs.length, 0)
console.log(`fix-dts: documented ${runtimeExports.length} entry points with ${entryDocCount} doc comments, linked at ${docsRevision}`)

const expectedByPath = new Map()
for (const [rel, docs] of entryDocsByPath) expectedByPath.set(rel, [...docs])
for (const deprecation of publicDeprecations) {
  const expected = expectedByPath.get(deprecation.path) ?? []
  expected.push(deprecation.marker.trim())
  expectedByPath.set(deprecation.path, expected)
}
let declarationJsdocCount = 0
for (const rel of declarationFiles) {
  const source = await readFile(`${DIST}/${rel}`, 'utf8')
  const comments = (source.match(/\/\*\*[\s\S]*?\*\//g) ?? []).map(comment => comment.trim())
  declarationJsdocCount += comments.length
  const expected = [...expectedByPath.get(rel) ?? []].sort()
  comments.sort()
  if (comments.length !== expected.length
    || comments.some((comment, index) => comment !== expected[index])) {
    throw new Error(`fix-dts: declaration JSDoc set differs from the public contract in ${rel}`)
  }
}
if (declarationJsdocCount !== publicDeprecations.length + entryDocCount) {
  throw new Error(
    `fix-dts: expected exactly ${publicDeprecations.length + entryDocCount} declaration JSDoc comments, found ${declarationJsdocCount}`,
  )
}
console.log(`fix-dts: preserved ${publicDeprecations.length} public deprecation annotations`)

const publicEntries = new Set()
const deniedExports = Object.entries(pkg.exports)
  .filter(([, target]) => target === null)
  .map(([specifier]) => specifier)
const matchesExportPattern = (pattern, specifier) => {
  if (!pattern.includes('*')) return pattern === specifier
  const [prefix, suffix] = pattern.split('*')
  return specifier.startsWith(prefix) && specifier.endsWith(suffix)
}

for (const [exportPattern, target] of Object.entries(pkg.exports)) {
  const pattern = target?.types
  if (typeof pattern !== 'string') continue
  const rel = pattern.replace(/^\.\/dist\//, '')
  if (!rel.includes('*')) {
    publicEntries.add(resolve(DIST, rel))
    continue
  }
  let matched = false
  const [prefix, suffix] = rel.split('*')
  for (const candidate of declarationFiles) {
    if (candidate.startsWith(prefix) && candidate.endsWith(suffix)) {
      const wildcard = candidate.slice(prefix.length, candidate.length - suffix.length)
      const specifier = exportPattern.replace('*', wildcard)
      if (deniedExports.some(denied => matchesExportPattern(denied, specifier))) continue
      publicEntries.add(resolve(DIST, candidate))
      matched = true
    }
  }
  if (!matched) throw new Error(`fix-dts: export ${exportPattern} matched no declarations`)
}

const reachable = new Set()
const pending = [...publicEntries].sort()
while (pending.length > 0) {
  const path = pending.shift()
  if (reachable.has(path)) continue
  reachable.add(path)
  const source = await readFile(path, 'utf8')
  const specifiers = [
    ...source.matchAll(/\bfrom\s*['"]([^'"]+)['"]/g),
    ...source.matchAll(/\bimport\s*['"]([^'"]+)['"]/g),
    ...source.matchAll(/\bimport\(['"]([^'"]+)['"]\)/g),
  ].map(match => match[1]).filter(specifier => specifier.startsWith('.'))
  for (const specifier of specifiers) {
    const dependency = resolve(
      dirname(path),
      specifier.endsWith('.js') ? `${specifier.slice(0, -3)}.d.ts` : specifier,
    )
    if (!reachable.has(dependency)) pending.push(dependency)
  }
  pending.sort()
}

let pruned = 0
let prunedBytes = 0
for (const rel of declarationFiles) {
  const path = resolve(DIST, rel)
  if (reachable.has(path)) continue
  prunedBytes += (await stat(path)).size
  await unlink(path)
  pruned++
}
console.log(`fix-dts: pruned ${pruned} unreachable declaration files (${prunedBytes} bytes)`)
