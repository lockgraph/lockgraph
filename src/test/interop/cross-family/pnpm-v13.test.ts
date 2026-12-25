import { CONTRACTS } from '../_matrix.ts'
import { runIntraFamily } from '../intra-family/_runner.ts'

const isForeign = (format: string): boolean => !format.startsWith('pnpm-v') && !format.startsWith('deno-v')

const contracts = CONTRACTS.filter(({ from, to }) =>
  (from === 'pnpm-v13' && isForeign(to)) || (to === 'pnpm-v13' && isForeign(from)))

runIntraFamily('interop: pnpm-v13 <-> every other package manager', contracts)
