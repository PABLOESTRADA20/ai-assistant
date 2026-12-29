import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const here = path.dirname(fileURLToPath(import.meta.url))
const appRoot = path.resolve(here, '../..')
const repoRoot = path.resolve(appRoot, '..')

const packageJson = JSON.parse(
  readFileSync(path.join(appRoot, 'package.json'), 'utf8'),
) as { scripts: Record<string, string> }
const deployWorkflow = readFileSync(
  path.join(repoRoot, '.github', 'workflows', 'deploy.yml'),
  'utf8',
)
const ciWorkflow = readFileSync(
  path.join(repoRoot, '.github', 'workflows', 'ci.yml'),
  'utf8',
)
const wranglerConfig = readFileSync(
  path.join(appRoot, 'wrangler.jsonc'),
  'utf8',
)
const workerEntry = readFileSync(
  path.join(appRoot, 'worker-entry.mjs'),
  'utf8',
)

describe('scripts de build para Workers', () => {
  it('centraliza el build de OpenNext en build:worker sin banderas de versión', () => {
    const build = packageJson.scripts['build:worker']
    expect(build).toBeDefined()
    expect(build).not.toContain('--dangerouslyUseUnsupportedNextVersion')
    expect(build).toContain('scripts/patch-opennext-wasm.mjs')
  })

  it('preview, deploy y upload reutilizan build:worker', () => {
    for (const script of ['preview', 'deploy', 'upload']) {
      expect(packageJson.scripts[script], script).toContain('npm run build:worker')
    }
  })

  it('el workflow de deploy usa el mismo build en vez de invocar OpenNext directo', () => {
    expect(deployWorkflow).toContain('run: npm run build:worker')
    expect(deployWorkflow).not.toContain('run: npx opennextjs-cloudflare build')
  })

  it('el deploy falla cerrado si falta la clave de Basic Auth o tiene menos de 12 caracteres', () => {
    expect(deployWorkflow).toContain('ARIA_BASIC_AUTH_PASSWORD: ${{ secrets.ARIA_BASIC_AUTH_PASSWORD }}')
    expect(deployWorkflow).toContain('if [ -z "$ARIA_BASIC_AUTH_PASSWORD" ]')
    expect(deployWorkflow).toContain('if [ ${#ARIA_BASIC_AUTH_PASSWORD} -lt 12 ]')
    expect(deployWorkflow).toContain('exit 1')
    expect(deployWorkflow).toContain('SECRET_ARIA_BASIC_AUTH_PASSWORD: ${{ secrets.ARIA_BASIC_AUTH_PASSWORD }}')
    expect(deployWorkflow).toContain('put ARIA_BASIC_AUTH_PASSWORD "$SECRET_ARIA_BASIC_AUTH_PASSWORD"')
    expect(deployWorkflow).not.toContain('CLOUDFLARE_ACCESS_ENABLED')
  })

  it('deploy y CI ya no exigen ni publican ARIA_ACCESS_TOKEN', () => {
    expect(deployWorkflow).not.toContain('ARIA_ACCESS_TOKEN')
    expect(ciWorkflow).not.toContain('ARIA_ACCESS_TOKEN')
    expect(ciWorkflow).not.toContain('Authorization: Bearer')
  })
})

describe('Basic Auth en el Worker', () => {
  it('Wrangler usa el wrapper propio y manda todos los assets por el Worker', () => {
    expect(wranglerConfig).toContain('"main": "worker-entry.mjs"')
    expect(wranglerConfig).toContain('"run_worker_first": true')
    expect(wranglerConfig).toContain('"html_handling": "none"')
    expect(wranglerConfig).toContain('"not_found_handling": "none"')
  })

  it('el wrapper exige Basic Auth antes de llamar a OpenNext', () => {
    const guardIndex = workerEntry.indexOf('basicAuthGuard(request, env.ARIA_BASIC_AUTH_PASSWORD)')
    const rateLimitIndex = workerEntry.indexOf(
      'rateLimitFailedBasicAuth(request, denied, env.AUTH_RATE_LIMITER)',
    )
    const delegateIndex = workerEntry.indexOf('openNextWorker.fetch(request, env, ctx)')
    expect(guardIndex).toBeGreaterThan(-1)
    expect(rateLimitIndex).toBeGreaterThan(guardIndex)
    expect(delegateIndex).toBeGreaterThan(rateLimitIndex)
  })

  it('declara el binding nativo para limitar intentos fallidos de Basic Auth', () => {
    expect(wranglerConfig).toContain('"name": "AUTH_RATE_LIMITER"')
    expect(wranglerConfig).toContain('"namespace_id": "1003"')
  })
})
