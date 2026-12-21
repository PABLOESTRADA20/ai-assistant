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

  it('el deploy falla cerrado si Cloudflare Access no está confirmado', () => {
    expect(deployWorkflow).toContain('CLOUDFLARE_ACCESS_ENABLED: ${{ vars.CLOUDFLARE_ACCESS_ENABLED }}')
    expect(deployWorkflow).toContain('if [ "$CLOUDFLARE_ACCESS_ENABLED" != "true" ]; then')
    expect(deployWorkflow).toContain('exit 1')
  })

  it('deploy y CI ya no exigen ni publican ARIA_ACCESS_TOKEN', () => {
    expect(deployWorkflow).not.toContain('ARIA_ACCESS_TOKEN')
    expect(ciWorkflow).not.toContain('ARIA_ACCESS_TOKEN')
    expect(ciWorkflow).not.toContain('Authorization: Bearer')
  })
})
