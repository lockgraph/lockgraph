// yarn 1's own lockfile parser, loaded out of the vendored pm-yarn-1 bundle without
// running the CLI: the webpack bootstrap returns its require function instead of
// executing the entry module, and only the module that defines `parse(str, fileLoc)`
// (yarn's src/lockfile/parse.js, re-exported by src/lockfile/index.js) is required.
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
const bin = path.join(packageDir('pm-yarn-1'), 'lib/cli.js')
let source = fs.readFileSync(bin, 'utf8').replace(/^#!.*\n/, '')
const entry = /return __webpack_require__\(__webpack_require__\.s = (\d+)\);/
if (!entry.test(source)) throw new Error('yarn 1 bundle: webpack entry call not found')
source = source.replace(entry, 'return __webpack_require__;')
const m = new Module(bin, module)
m.filename = bin
m.paths = Module._nodeModulePaths(path.dirname(bin))
m._compile(source, bin)
const req = m.exports
// The module whose body defines `function parse(str, fileLoc)`.
const at = source.indexOf('function parse(str, fileLoc)')
let id
for (const match of source.matchAll(/^\/\* (\d+) \*\/\n\/\*\*\*\/ \(function/gm)) {
  if (match.index > at) break
  id = Number(match[1])
}
const mod = req(id)
const parse = mod.parse ?? mod.default
if (typeof parse !== 'function') throw new Error(`yarn 1 bundle: module ${id} exports no parse`)
module.exports = { parse, moduleId: id, version: require(path.join(path.dirname(bin), '../package.json')).version }
