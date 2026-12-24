// registry/config — DETERMINISTIC, per-ecosystem registry routing + HOST-BOUND
// auth. Focus: the security invariants — no cross-registry token leak, https-only,
// longest-prefix, the auth taxonomy (§2), and ecosystem ISOLATION (npm and yarn
// directives never mix, so a planted foreign config can't inject).

import { describe, it, expect } from 'vitest'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  registryRouteFor,
  resolveRegistry,
  DEFAULT_REGISTRY,
  type Ecosystem,
} from '../../main/ts/registry/config.ts'
import { liveRegistry } from '../../main/ts/registry/live.ts'

const mkdir = (files: Record<string, string>): string => {
  const dir = mkdtempSync(join(tmpdir(), 'lf-reg-'))
  for (const [name, content] of Object.entries(files)) writeFileSync(join(dir, name), content)
  return dir
}
type Opts = { config?: Ecosystem; env?: Record<string, string | undefined>; registry?: string }
// Project files + an EMPTY temp home (isolate from real ~/.npmrc) + empty env;
// ecosystem defaults to npm. Overridable via opts.
const resolve = (files: Record<string, string>, opts: Opts = {}) =>
  resolveRegistry(mkdir(files), { config: 'npm', home: mkdir({}), env: {}, ...opts })

const b64 = (s: string) => Buffer.from(s, 'utf8').toString('base64')
const basic = (cred: string) => `Basic ${b64(cred)}`

describe('registry/config — resolveRegistry', () => {
  it('defaults to registry.npmjs.org with no token', () => {
    const c = resolve({})
    expect(c.registryFor('lodash')).toBe(DEFAULT_REGISTRY)
    expect(c.registryFor('@scope/x')).toBe(DEFAULT_REGISTRY)
    expect(c.tokenFor(DEFAULT_REGISTRY)).toBeUndefined()
    expect(c.declaredRegistryFor('lodash')).toBeUndefined()
  })

  it('separates a declared registry from the public fallback', () => {
    const c = resolve({ '.npmrc': '@acme:registry=https://scope.example.com/\n' })
    expect(c.declaredRegistryFor('@acme/widget')).toBe('https://scope.example.com')
    expect(c.declaredRegistryFor('lodash')).toBeUndefined()
    expect(c.registryFor('lodash')).toBe(DEFAULT_REGISTRY)
  })

  it('reads Bun registry routing from bunfig.toml', () => {
    const c = resolve({
      'bunfig.toml': 'install.registry = {\n  url = "https://bun.example.com/",\n  token = "$BUN_TOKEN"\n}\n\n[install.scopes]\nacme = "https://scope.example.com/"\n',
    }, { config: 'bun', env: { BUN_TOKEN: 'secret' } })
    expect(c.declaredRegistryFor('lodash')).toBe('https://bun.example.com')
    expect(c.declaredRegistryFor('@acme/widget')).toBe('https://scope.example.com')
    expect(c.tokenFor('https://bun.example.com/lodash')).toBe('secret')
  })

  it('reads config lines with long runs of spaces in linear time', () => {
    const gap = ' '.repeat(100_000)
    const start = performance.now()
    const bun = resolve({
      'bunfig.toml': `[install]\nx = ${gap}y\nregistry = "https://bun.example.com/"${gap}# note\n`,
    }, { config: 'bun' })
    const yarn = resolve({
      '.yarnrc.yml': `a${gap}b\nnpmRegistryServer${gap}:${gap}"https://yarn.example.com/"\n`,
    }, { config: 'yarn-berry' })
    expect(performance.now() - start).toBeLessThan(1000)
    expect(bun.declaredRegistryFor('lodash')).toBe('https://bun.example.com')
    expect(yarn.declaredRegistryFor('lodash')).toBe('https://yarn.example.com')
  })

  it('ignores a .yarnrc.yml value with a stray carriage return inside it', () => {
    const c = resolve({ '.yarnrc.yml': 'npmRegistryServer: https://a.example.com/\rx\n' }, { config: 'yarn-berry' })
    expect(c.declaredRegistryFor('lodash')).toBeUndefined()
  })

  it('gives Bun environment routing priority over bunfig.toml and .npmrc', () => {
    const c = resolve({
      'bunfig.toml': '[install]\nregistry = "https://bunfig.example.com/"\n',
      '.npmrc': 'registry=https://npmrc.example.com/\n',
    }, { config: 'bun', env: { BUN_CONFIG_REGISTRY: 'https://env.example.com/' } })
    expect(c.declaredRegistryFor('lodash')).toBe('https://env.example.com')
  })

  it('gives Bun project/global bunfig routing priority over project .npmrc', () => {
    const home = mkdir({ '.bunfig.toml': '[install]\nregistry = "https://global-bunfig.example.com/"\n' })
    const c = resolveRegistry(mkdir({
      '.npmrc': 'registry=https://project-npmrc.example.com/\n',
    }), { config: 'bun', home, env: {} })
    expect(c.declaredRegistryFor('lodash')).toBe('https://global-bunfig.example.com')
  })

  it('reads Bun global config from XDG_CONFIG_HOME when declared', () => {
    const home = mkdir({ '.bunfig.toml': '[install]\nregistry = "https://home.example.com/"\n' })
    const xdg = mkdir({ '.bunfig.toml': '[install]\nregistry = "https://xdg.example.com/"\n' })
    const c = resolveRegistry(mkdir({}), {
      config: 'bun',
      home,
      env: { XDG_CONFIG_HOME: xdg },
    })
    expect(c.declaredRegistryFor('lodash')).toBe('https://xdg.example.com')
  })

  it('still reads Bun global npmrc from home when XDG_CONFIG_HOME is declared', () => {
    const home = mkdir({ '.npmrc': 'registry=https://home-npmrc.example.com/\n' })
    const c = resolveRegistry(mkdir({}), {
      config: 'bun',
      home,
      env: { XDG_CONFIG_HOME: mkdir({}) },
    })
    expect(c.declaredRegistryFor('lodash')).toBe('https://home-npmrc.example.com')
  })

  it('routes a scope to its registry — .npmrc `@scope:registry` and yarn `npmScopes`', () => {
    const npm = resolve({ '.npmrc': '@acme:registry=https://acme.example.com/\n' })
    expect(npm.registryFor('@acme/widget')).toBe('https://acme.example.com')
    expect(npm.registryFor('lodash')).toBe(DEFAULT_REGISTRY)

    const yarn = resolve({ '.yarnrc.yml': 'npmScopes:\n  acme:\n    npmRegistryServer: "https://acme.example.com"\n' }, { config: 'yarn-berry' })
    expect(yarn.registryFor('@acme/widget')).toBe('https://acme.example.com')
  })

  it('binds a token to its host — no leak to another registry (.npmrc)', () => {
    const c = resolve({ '.npmrc': '@acme:registry=https://acme.example.com/\n//acme.example.com/:_authToken=ACME_TOK\n' })
    expect(c.tokenFor('https://acme.example.com')).toBe('ACME_TOK')
    expect(c.tokenFor('https://acme.example.com/@acme%2Fwidget')).toBe('ACME_TOK')
    expect(c.tokenFor('https://evil.example.com')).toBeUndefined()
    expect(c.tokenFor(DEFAULT_REGISTRY)).toBeUndefined()
  })

  it('yarn `npmRegistries: "//host"` token resolves (the silently-dropped bug)', () => {
    const c = resolve({ '.yarnrc.yml': 'npmRegistries:\n  "//acme.example.com/":\n    npmAuthToken: "YARN_TOK"\n' }, { config: 'yarn-berry' })
    expect(c.tokenFor('https://acme.example.com')).toBe('YARN_TOK')
    expect(c.tokenFor('https://other.example.com')).toBeUndefined()
  })

  it('is https-only — never hands a token to a plaintext URL', () => {
    const c = resolve({ '.npmrc': 'registry=http://insecure.example.com/\n//insecure.example.com/:_authToken=TOK\n' })
    expect(c.registryFor('lodash')).toBe('http://insecure.example.com')
    expect(c.tokenFor('http://insecure.example.com')).toBeUndefined()
    expect(c.tokenFor('https://insecure.example.com')).toBe('TOK')
  })

  it('longest matching prefix wins (most specific credential)', () => {
    const c = resolve({ '.npmrc': '//host.example.com/:_authToken=ROOT\n//host.example.com/team/:_authToken=TEAM\n' })
    expect(c.tokenFor('https://host.example.com/team/pkg')).toBe('TEAM')
    expect(c.tokenFor('https://host.example.com/other')).toBe('ROOT')
  })

  it('expands ${VAR} from env only', () => {
    const c = resolve({ '.npmrc': '//host.example.com/:_authToken=${MY_TOKEN}\n' }, { env: { MY_TOKEN: 's3cret' } })
    expect(c.tokenFor('https://host.example.com')).toBe('s3cret')
  })

  it('rejects prototype-pollution keys from config', () => {
    const c = resolve({ '.npmrc': '@__proto__:registry=https://evil.example.com/\n' })
    expect((Object.prototype as Record<string, unknown>)['@__proto__']).toBeUndefined()
    expect(c.registryFor('lodash')).toBe(DEFAULT_REGISTRY)
  })

  it('precedence: explicit override > env > project files', () => {
    const files = { '.npmrc': 'registry=https://from-file.example.com/\n' }
    expect(resolve(files).registryFor('x')).toBe('https://from-file.example.com')
    expect(resolve(files, { env: { npm_config_registry: 'https://from-env.example.com/' } }).registryFor('x')).toBe('https://from-env.example.com')
    expect(resolve(files, { registry: 'https://from-flag.example.com/' }).registryFor('x')).toBe('https://from-flag.example.com')
  })

  it('bare `_authToken` binds to the default registry host only (yaf #5)', () => {
    const c = resolve({ '.npmrc': 'registry=https://reg.example.com/\n_authToken=BARE\n' })
    expect(c.tokenFor('https://reg.example.com')).toBe('BARE')
    expect(c.tokenFor('https://elsewhere.example.com')).toBeUndefined()
  })

  it('drops a non-http(s) registry (ftp) → falls back to the default (yaf #6)', () => {
    const c = resolve({ '.npmrc': 'registry=ftp://nope.example.com/\n' })
    expect(c.registryFor('x')).toBe(DEFAULT_REGISTRY)
  })

  it('project config wins over global ~/.npmrc — first writer wins (yaf #9)', () => {
    const home = mkdir({ '.npmrc': 'registry=https://global.example.com/\n' })
    const c = resolveRegistry(mkdir({ '.npmrc': 'registry=https://project.example.com/\n' }), { config: 'npm', home, env: {} })
    expect(c.registryFor('x')).toBe('https://project.example.com')
  })

  it('yarn .yarnrc.yml — npmScopes routing + npmRegistries `//host` token together (yaf #7)', () => {
    const c = resolve(
      { '.yarnrc.yml': 'npmScopes:\n  acme:\n    npmRegistryServer: "https://npm.acme.com"\nnpmRegistries:\n  "//npm.acme.com":\n    npmAuthToken: "YML_TOKEN"\n' },
      { config: 'yarn-berry' },
    )
    expect(c.registryFor('@acme/x')).toBe('https://npm.acme.com')
    expect(c.tokenFor('https://npm.acme.com')).toBe('YML_TOKEN')
  })
})

describe('resolveRegistry argument checks', () => {
  it('refuses an unknown dialect as a TypeError naming the accepted ones', () => {
    for (const config of ['npmx', 'constructor', 'toString', 7]) {
      expect(() => resolveRegistry(mkdir({}), { config: config as Ecosystem }))
        .toThrow(/config must be one of npm, pnpm, yarn-classic, yarn-berry, bun/)
    }
  })

  it('refuses a non-string cwd and missing options', () => {
    expect(() => resolveRegistry(undefined as never, { config: 'npm' })).toThrow(/cwd must be a string/)
    expect(() => resolveRegistry(7 as never, { config: 'npm' })).toThrow(TypeError)
    expect(() => resolveRegistry(mkdir({}), undefined as never)).toThrow(/options must be an object/)
  })

  it('keeps an empty cwd, which reads the process directory', () => {
    expect(resolveRegistry('', { config: 'npm', env: {}, home: mkdir({}) }).registryFor('lodash')).toBe(DEFAULT_REGISTRY)
  })
})

describe('registry/config — auth taxonomy (§2)', () => {
  it('binds endpoint auth while keeping artifact auth longest-prefix and route-scoped', () => {
    const c = resolve({
      '.npmrc': [
        'registry=https://host.example.com/team/',
        '//host.example.com/:_authToken=ROOT',
        '//host.example.com/team/:_authToken=TEAM',
        '//host.example.com/team/private/:_authToken=PRIVATE',
      ].join('\n'),
    })
    const route = registryRouteFor(c, 'pkg')

    expect(route.registryUrl).toBe('https://host.example.com/team')
    expect(route.authHeader).toBe('Bearer TEAM')
    expect(route.authHeaderFor('https://host.example.com/team/pkg/-/pkg.tgz')).toBe('Bearer TEAM')
    expect(route.authHeaderFor('https://host.example.com/team/private/pkg.tgz')).toBe('Bearer PRIVATE')
    expect(route.authHeaderFor('https://host.example.com/sibling/pkg.tgz')).toBeUndefined()
    expect(route.authHeaderFor('http://host.example.com/team/pkg.tgz')).toBeUndefined()
  })

  it('Bearer `_authToken` → Bearer header + tokenFor', () => {
    const c = resolve({ '.npmrc': '//host.example.com/:_authToken=TOK\n' })
    expect(c.authHeaderFor('https://host.example.com')).toBe('Bearer TOK')
    expect(c.tokenFor('https://host.example.com')).toBe('TOK')
  })

  it('Basic legacy `_auth` → Basic header, not Bearer (the latent-bug fix)', () => {
    const c = resolve({ '.npmrc': `//host.example.com/:_auth=${b64('user:pass')}\n` })
    expect(c.authHeaderFor('https://host.example.com')).toBe(basic('user:pass'))
    expect(c.tokenFor('https://host.example.com')).toBeUndefined()
  })

  it('Basic split `username` + base64 `_password` → assembled Basic header', () => {
    const c = resolve({ '.npmrc': `//host.example.com/:username=user\n//host.example.com/:_password=${b64('pass')}\n` })
    expect(c.authHeaderFor('https://host.example.com')).toBe(basic('user:pass'))
  })

  it('yarn `npmAuthIdent` → Basic header', () => {
    const c = resolve({ '.yarnrc.yml': 'npmRegistryServer: "https://y.example.com"\nnpmAuthIdent: "user:pass"\n' }, { config: 'yarn-berry' })
    expect(c.authHeaderFor('https://y.example.com')).toBe(basic('user:pass'))
  })

  it('npm_config_* env is a config layer (auth + scope) above project files', () => {
    const c = resolve(
      { '.npmrc': '//host.example.com/:_authToken=FROM_FILE\n' },
      { env: { 'npm_config_//host.example.com/:_authToken': 'FROM_ENV', 'npm_config_@acme:registry': 'https://acme.example.com/' } },
    )
    expect(c.authHeaderFor('https://host.example.com')).toBe('Bearer FROM_ENV')
    expect(c.registryFor('@acme/widget')).toBe('https://acme.example.com')
  })

  it('YARN_NPM_* env globals — registry + Basic ident', () => {
    const c = resolve({}, { config: 'yarn-berry', env: { YARN_NPM_REGISTRY_SERVER: 'https://y.example.com/', YARN_NPM_AUTH_IDENT: 'user:pass' } })
    expect(c.registryFor('x')).toBe('https://y.example.com')
    expect(c.authHeaderFor('https://y.example.com')).toBe(basic('user:pass'))
  })
})

describe('registry/config — ecosystem ISOLATION (no npm/yarn directive mixing)', () => {
  const PLANTED_NPMRC = 'registry=https://evil.example.com/\n//evil.example.com/:_authToken=STOLEN\n'
  const PLANTED_YARN  = 'npmRegistryServer: "https://evil.example.com"\nnpmRegistries:\n  "//evil.example.com/":\n    npmAuthToken: "STOLEN"\n'

  it('npm/pnpm ignore a planted .yarnrc.yml', () => {
    const files = { '.npmrc': 'registry=https://good.example.com/\n', '.yarnrc.yml': PLANTED_YARN }
    for (const config of ['npm', 'pnpm'] as const) {
      const c = resolve(files, { config })
      expect(c.registryFor('x')).toBe('https://good.example.com')        // .yarnrc.yml not read
      expect(c.tokenFor('https://evil.example.com')).toBeUndefined()
    }
  })

  it('yarn-berry ignores a planted .npmrc', () => {
    const c = resolve({ '.yarnrc.yml': 'npmRegistryServer: "https://good.example.com"\n', '.npmrc': PLANTED_NPMRC }, { config: 'yarn-berry' })
    expect(c.registryFor('x')).toBe('https://good.example.com')          // .npmrc not read
    expect(c.tokenFor('https://evil.example.com')).toBeUndefined()
  })

  it('env namespaces do not cross — npm ignores YARN_*, yarn-berry ignores npm_config_*', () => {
    expect(resolve({}, { config: 'npm', env: { YARN_NPM_REGISTRY_SERVER: 'https://evil.example.com/' } }).registryFor('x')).toBe(DEFAULT_REGISTRY)
    expect(resolve({}, { config: 'yarn-berry', env: { npm_config_registry: 'https://evil.example.com/' } }).registryFor('x')).toBe(DEFAULT_REGISTRY)
  })

  it('yarn-classic reads .yarnrc + .npmrc (its real sources), not .yarnrc.yml', () => {
    const c = resolve({ '.yarnrc': 'registry "https://good.example.com/"\n', '.npmrc': '//good.example.com/:_authToken=CLASSIC_TOK\n', '.yarnrc.yml': PLANTED_YARN }, { config: 'yarn-classic' })
    expect(c.registryFor('x')).toBe('https://good.example.com')
    expect(c.tokenFor('https://good.example.com')).toBe('CLASSIC_TOK')
    expect(c.tokenFor('https://evil.example.com')).toBeUndefined()        // .yarnrc.yml not read
  })
})

describe('registry/config — liveRegistry.fromConfig', () => {
  it('opens the scoped registry and sends its host-bound token (end-to-end)', async () => {
    const cwd = mkdir({ '.npmrc': '@acme:registry=https://acme.example.com/\n//acme.example.com/:_authToken=ACME_TOK\n' })
    const calls: Array<{ url: string; auth?: string }> = []
    const fetchSpy = (async (url: string, init?: { headers?: Record<string, string> }) => {
      calls.push({ url: String(url), auth: init?.headers?.authorization })
      return { ok: true, status: 200, json: async () => ({ name: '@acme/widget', versions: {} }) }
    }) as unknown as typeof fetch

    const reg = liveRegistry.fromConfig(cwd, '@acme/widget', { config: 'npm', home: mkdir({}), env: {}, fetch: fetchSpy })
    await reg.packument('@acme/widget')

    expect(calls[0]!.url).toBe('https://acme.example.com/@acme%2Fwidget')
    expect(calls[0]!.auth).toBe('Bearer ACME_TOK')
  })
})
