// Berry's own `parseSyml` (@yarnpkg/parsers), loaded out of a vendored yarn binary
// without running its CLI. Three bundle shapes are in use:
//   yarn 2.x  webpack 5: `module.exports=(()=>{var e={…};…;return r(ENTRY)})()`; the
//             parsers live in one numbered module (`r.d(t,{…parseSyml:()=>…})`).
//             The bootstrap is made to return its require function instead.
//   yarn 3.x  esbuild, eager: `var NS={};EXPORT(NS,{…parseSyml:()=>FN})`, and
//             `function FN(r){return HELPER(r)}` with HELPER already assigned. A hook
//             is injected after FN, and the top-level arrow function returns there.
//   yarn 4.x  esbuild, lazy: the same namespace, but HELPER is set up by a module
//             initializer `INIT=ESM(()=>{…})` declared just before NS; the hook
//             calls INIT first and is injected before NS.
// In every shape the CLI never starts.
const fs = require('node:fs')
const Module = require('node:module')
const path = require('node:path')

// The vendored package directory, found on disk: some PM packages declare an
// `exports` map that refuses a subpath require.resolve.
function packageDir(alias) {
  let dir = process.env.LOCKGRAPH_ROOT ?? process.cwd()
  for (;;) {
    const candidate = path.join(dir, 'node_modules', alias)
    if (fs.existsSync(path.join(candidate, 'package.json'))) return candidate
    const parent = path.dirname(dir)
    if (parent === dir) throw new Error(`${alias}: not installed`)
    dir = parent
  }
}

function compile(bin, source) {
  const m = new Module(bin, module)
  m.filename = bin
  m.paths = Module._nodeModulePaths(path.dirname(bin))
  m._compile(source, bin)
  return m.exports
}

function viaWebpack(bin, source) {
  const entry = /(,|;)([\w$]+)\((\d+)\)\}\)\(\);?\s*$/
  const id = /(\d+):\([\w$]+,[\w$]+,[\w$]+\)=>\{"use strict";[\w$]+\.r\([\w$]+\),[\w$]+\.d\([\w$]+,\{[^}]*parseSyml:/.exec(source)
  if (!entry.test(source) || id === null) return undefined
  const req = compile(bin, source.replace(entry, '$1$2})();'))
  return req(Number(id[1])).parseSyml
}

function viaEsbuild(bin, source) {
  const ns = /var ([\w$]+)=\{\};[\w$]+\(\1,\{[^}]*?parseSyml:\(\)=>([\w$]+)/.exec(source)
  if (ns === null) return undefined
  const fn = ns[2]
  const def = /function ([\w$]+)\([\w$]+\)\{return [\w$]+\([\w$]+\)\}/g
  let fnDef
  for (const match of source.matchAll(def)) if (match[1] === fn) { fnDef = match; break }
  if (fnDef === undefined) throw new Error(`${bin}: parseSyml function ${fn} not found`)
  const init = /([\w$]+)=([\w$]+)\(\(\)=>\{/g
  init.lastIndex = fnDef.index
  const lazy = init.exec(source)
  const hook = (initCall) =>
    `globalThis.__lockgraphBerryParseSyml=(t)=>{${initCall}return ${fn}(t)};if(globalThis.__lockgraphParserOnly)return;`
  const patched = lazy !== null && lazy.index < ns.index
    ? source.slice(0, ns.index) + hook(`${lazy[1]}();`) + source.slice(ns.index)
    : source.slice(0, fnDef.index + fnDef[0].length) + hook('') + source.slice(fnDef.index + fnDef[0].length)
  globalThis.__lockgraphParserOnly = true
  try { compile(bin, patched) } finally { delete globalThis.__lockgraphParserOnly }
  const parse = globalThis.__lockgraphBerryParseSyml
  delete globalThis.__lockgraphBerryParseSyml
  return parse
}

const cache = new Map()
module.exports = function berryParseSyml(alias) {
  if (cache.has(alias)) return cache.get(alias)
  const bin = path.join(packageDir(alias), 'bin/yarn.js')
  const source = fs.readFileSync(bin, 'utf8').replace(/^#!.*\n/, '')
  const parse = viaWebpack(bin, source) ?? viaEsbuild(bin, source)
  if (typeof parse !== 'function') throw new Error(`${alias}: parseSyml could not be loaded`)
  const result = { parse, version: require(path.join(path.dirname(bin), '../package.json')).version }
  cache.set(alias, result)
  return result
}
