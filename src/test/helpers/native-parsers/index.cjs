// Each package manager's OWN lockfile reader, loaded in-process from the vendored
// `pm-*` binaries (the same builds the frozen-install oracles run). lockgraph's
// reparse check is more lenient than these: 0.9.2 wrote `7zip-bin` bare in yarn 1
// locks, which lockgraph read back fine and yarn refused with `Unknown token`. A
// format whose PM has no extractable reader maps to `undefined`: bun parses
// `bun.lock` and pnpm 12 its v13 lock natively, and the lockgraph format has no PM
// reader. `pnpm-v13-native-oracle.test.ts` runs pnpm 12 itself on v13 locks.
const yarnClassic = require('./yarn-classic.cjs')
const yarnBerry = require('./yarn-berry.cjs')
const pnpm = require('./pnpm.cjs')

// The writer of each format, as in the frozen-oracle matrix.
const BERRY_WRITER = {
  'yarn-berry-v4': 'pm-yarn-2',
  'yarn-berry-v5': 'pm-yarn-berry-v5',
  'yarn-berry-v6': 'pm-yarn-berry-v6',
  'yarn-berry-v7': 'pm-yarn-berry-v7',
  'yarn-berry-v8': 'pm-yarn-berry-v8',
  'yarn-berry-v9': 'pm-yarn-berry-v9',
  'yarn-berry-v10': 'pm-yarn-berry-v10',
}
const PNPM_WRITER = { 'pnpm-v5': 'pm-pnpm-6', 'pnpm-v6': 'pm-pnpm-8', 'pnpm-v9': 'pm-pnpm-10' }

/** `{ pm, read(text) }` for a format, or `undefined` when no PM reader is available. */
function nativeReader(format) {
  if (format === 'yarn-classic') {
    return {
      pm: `yarn@${yarnClassic.version}`,
      // yarn reports a merge-conflicted lock as `type: 'merge' | 'conflict'`; only a
      // clean `success` is a lock it reads as written.
      read(text) {
        const result = yarnClassic.parse(text, 'yarn.lock')
        if (result.type !== 'success') throw new Error(`yarn 1 parse result: ${result.type}`)
        return result.object
      },
    }
  }
  if (BERRY_WRITER[format] !== undefined) {
    const { parse, version } = yarnBerry(BERRY_WRITER[format])
    return { pm: `yarn@${version}`, read: text => parse(text) }
  }
  if (PNPM_WRITER[format] !== undefined) {
    const { load, version } = pnpm(PNPM_WRITER[format])
    return { pm: `pnpm@${version}`, read: text => load(text) }
  }
  if (format.startsWith('npm-') || format.startsWith('deno-')) {
    return { pm: 'JSON.parse', read: text => JSON.parse(text) }
  }
  return undefined
}

module.exports = { nativeReader }
