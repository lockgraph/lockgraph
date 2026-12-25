// pnpm's own lockfile YAML reader, loaded out of a vendored pnpm bundle without
// running its CLI. pnpm reads `pnpm-lock.yaml` in `_read` with
// `js_yaml_1.default.load(lockfileRawContent)`, where `js_yaml_1` is bound to one of
// the bundle's `require_<name>()` factories: the @zkochan/js-yaml fork up to pnpm 10.34.9,
// stock js-yaml since 10.34.10, which writes the lock through its own `lockfileYamlDump`
// (`require_lockfileYamlDump()`). The bundle is
// esbuild CommonJS that starts the CLI with a final top-level `(async () => {`; the
// factory is called just before it, and the module returns there (a top-level
// `return` is legal in CommonJS). pnpm 12 ships a native binary with no JS bundle;
// it reads the same v9 lockfile format as pnpm 10.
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

// What pnpm passes to the js-yaml fork's `dump` (`LOCKFILE_YAML_FORMAT` in the bundle).
const LOCKFILE_YAML_FORMAT = { blankLines: true, lineWidth: -1, noCompatMode: true, noRefs: true, sortKeys: false }

const cache = new Map()
module.exports = function pnpmYamlLoad(alias) {
  if (cache.has(alias)) return cache.get(alias)
  const bin = path.join(packageDir(alias), 'dist/pnpm.cjs')
  const source = fs.readFileSync(bin, 'utf8').replace(/^#!.*\n/, '')
  const read = source.indexOf('async function _read(')
  if (read < 0 || !/js_yaml_1\.default\.load\(lockfileRawContent/.test(source.slice(read, read + 4000))) {
    throw new Error(`${alias}: _read does not load the lockfile through js_yaml_1`)
  }
  let factory
  for (const match of source.slice(0, read).matchAll(/js_yaml_1 = __importDefault\d*\((require_[\w$]+)\(\)\)/g)) factory = match[1]
  const entry = source.lastIndexOf('\n(async () => {')
  if (factory === undefined || entry < 0) throw new Error(`${alias}: yaml factory or CLI entry not found`)
  const writer = /\bvar (require_lockfileYamlDump\w*) = /.exec(source)?.[1]
  const hook = `\nglobalThis.__lockgraphPnpmYaml = [${factory}(), ${writer === undefined ? 'undefined' : `${writer}()`}];\nif (globalThis.__lockgraphParserOnly) return;`
  const patched = source.slice(0, entry) + hook + source.slice(entry)
  globalThis.__lockgraphParserOnly = true
  const m = new Module(bin, module)
  m.filename = bin
  m.paths = Module._nodeModulePaths(path.dirname(bin))
  try { m._compile(patched, bin) } finally { delete globalThis.__lockgraphParserOnly }
  const [yaml, writerModule] = globalThis.__lockgraphPnpmYaml
  delete globalThis.__lockgraphPnpmYaml
  const load = yaml?.load ?? yaml?.default?.load
  const yamlDump = yaml?.dump ?? yaml?.default?.dump
  if (typeof load !== 'function') throw new Error(`${alias}: yaml module has no load`)
  // `dump` writes a document as pnpm writes `pnpm-lock.yaml`: an oracle for how pnpm
  // lays it out and spells a scalar.
  const dump = writerModule === undefined
    ? value => yamlDump(value, LOCKFILE_YAML_FORMAT)
    : value => writerModule.lockfileYamlDump(value)
  const result = { load: text => load(text), dump, factory, version: require(path.join(path.dirname(bin), '../package.json')).version }
  cache.set(alias, result)
  return result
}
