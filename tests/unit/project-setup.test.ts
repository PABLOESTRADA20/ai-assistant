import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
import {
  copyEnvExamples,
  parseEnvContent,
  runSetup,
  validateEnv,
} from '../../scripts/dev/setup.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(here, '../..')
const tempDirs: string[] = []

function makeTempDir(): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'aria-setup-'))
  tempDirs.push(dir)
  return dir
}

function read(file: string): string {
  return readFileSync(path.join(root, file), 'utf8')
}

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

describe('estructura del repositorio (Fase 7)', () => {
  it('aplana la app en la raíz y conserva mobile/, .github/ y scripts/', () => {
    for (const file of [
      'package.json',
      'README.md',
      '.env.example',
      '.dev.vars.example',
      'next.config.js',
      'app/page.tsx',
      'mobile/README.md',
      '.github/workflows/ci.yml',
      'scripts/ci/next-wasm.cjs',
    ]) {
      expect(existsSync(path.join(root, file)), file).toBe(true)
    }
    expect(existsSync(path.join(root, 'ai-assistant'))).toBe(false)
    expect(existsSync(path.join(root, 'ai-assistant/package.json'))).toBe(false)
  })

  it('organiza scripts/ solo en dev, db, training y ci', () => {
    const dirs = [
      'scripts/dev',
      'scripts/db',
      'scripts/training',
      'scripts/ci',
    ]
    for (const dir of dirs) {
      expect(existsSync(path.join(root, dir)), dir).toBe(true)
    }
    for (const file of [
      'scripts/dev/setup.mjs',
      'scripts/dev/register-pg-adapter.mjs',
      'scripts/dev/wasm-module-hook.mjs',
      'scripts/ci/next-wasm.cjs',
      'scripts/ci/patch-opennext-wasm.mjs',
      'scripts/db/test-migrate.mjs',
      'scripts/training/lib/worktree.ts',
    ]) {
      expect(existsSync(path.join(root, file)), file).toBe(true)
    }
    for (const file of [
      'scripts/next-wasm.cjs',
      'scripts/patch-opennext-wasm.mjs',
      'scripts/setup.mjs',
      'scripts/lib/worktree.ts',
    ]) {
      expect(existsSync(path.join(root, file)), file).toBe(false)
    }
  })

  it('mantiene npm run setup y todos los scripts apuntando a archivos existentes', () => {
    const packageJson = JSON.parse(read('package.json')) as {
      scripts: Record<string, string>
    }
    expect(packageJson.scripts.setup).toBe('node scripts/dev/setup.mjs')

    for (const [name, command] of Object.entries(packageJson.scripts)) {
      const matches = command.matchAll(
        /(?:\.\/)?((?:scripts|training|local-agent)\/[\w./-]+\.(?:ts|mjs|cjs|js))/g,
      )
      for (const match of matches) {
        expect(existsSync(path.join(root, match[1])), `${name}: ${match[1]}`).toBe(
          true,
        )
      }
    }
  })

  it('CI, deploy, Dependabot y el build de escritorio ya no usan ai-assistant/', () => {
    const ci = read('.github/workflows/ci.yml')
    const deploy = read('.github/workflows/deploy.yml')
    const dependabot = read('.github/dependabot.yml')
    const desktop = read('.github/workflows/flutter-desktop.yml')
    for (const [name, text] of Object.entries({ ci, deploy, dependabot })) {
      expect(text, name).not.toContain('ai-assistant/')
      expect(text, name).not.toContain('./ai-assistant')
    }
    expect(ci).toContain('cache-dependency-path: package-lock.json')
    expect(deploy).toContain('cache-dependency-path: package-lock.json')
    expect(dependabot).toContain('directory: /')
    expect(desktop).toContain('public/desktop')
    expect(desktop).not.toContain('ai-assistant/public/desktop')
  })

  it('el README raíz tiene el inicio rápido en 5 pasos con npm run setup', () => {
    const readme = read('README.md')
    expect(existsSync(path.join(root, 'ai-assistant/README.md'))).toBe(false)
    expect(readme).toContain('## Inicio rápido')
    expect(readme).toContain('npm run setup')
    expect(readme).toContain('### 1. ')
    expect(readme).toContain('### 5. ')
  })

  it('mantiene en el .gitignore raíz las reglas de secretos y datos locales', () => {
    const gitignore = read('.gitignore')
    for (const rule of [
      '.env',
      '.dev.vars',
      '/local-agent/.env',
      '/local-agent/.aria-local-token',
      '/data/lora/',
      '/data/traces/',
      '/.tmp/',
      '/node_modules',
    ]) {
      expect(gitignore).toContain(rule)
    }
  })
})

describe('.env.example y npm run setup', () => {
  it('alinea las claves de .env.example y .dev.vars.example sin secretos reales', () => {
    const envExample = read('.env.example')
    const devVarsExample = read('.dev.vars.example')
    expect(Object.keys(parseEnvContent(envExample))).toEqual(
      Object.keys(parseEnvContent(devVarsExample)),
    )
    expect(envExample).toContain('DATABASE_URL=')
    expect(envExample).toContain('GROQ_API_KEY=')
    expect(envExample).toContain('EMAIL_ALLOWED_TO=')
    expect(envExample).not.toMatch(/gsk_[A-Za-z0-9]{10,}/)
    expect(envExample).not.toMatch(/re_[A-Za-z0-9]{10,}/)
  })

  it('copia los ejemplos faltantes sin pisar archivos existentes', () => {
    const dir = makeTempDir()
    writeFileSync(path.join(dir, '.env.example'), 'A=1\n')
    writeFileSync(path.join(dir, '.dev.vars.example'), 'A=1\n')
    mkdirSync(path.join(dir, 'local-agent'))
    writeFileSync(path.join(dir, 'local-agent', '.env.example'), 'B=2\n')

    const first = copyEnvExamples({ cwd: dir })
    expect(first.copied.map((item) => item.to).sort()).toEqual([
      '.dev.vars',
      '.env',
      '.env.local',
      'local-agent/.env',
    ])
    expect(first.existing).toEqual([])
    expect(first.missingExamples).toEqual([])

    writeFileSync(path.join(dir, '.env.local'), 'CUSTOM=keep\n')
    const second = copyEnvExamples({ cwd: dir })
    expect(second.copied).toEqual([])
    expect(second.existing).toContain('.env.local')
    expect(readFileSync(path.join(dir, '.env.local'), 'utf8')).toBe('CUSTOM=keep\n')
  })

  it('avisa de ejemplos faltantes sin fallar en copyEnvExamples', () => {
    const dir = makeTempDir()
    writeFileSync(path.join(dir, '.env.example'), 'A=1\n')
    const result = copyEnvExamples({ cwd: dir })
    expect(result.missingExamples).toEqual(['.dev.vars.example', 'local-agent/.env.example'])
    expect(result.copied.map((item) => item.to).sort()).toEqual(['.env', '.env.local'])
  })

  it('valida variables mínimas y longitudes sin exponer valores', () => {
    const missing = validateEnv({})
    expect(missing.ok).toBe(false)
    expect(missing.missing).toEqual([
      'DATABASE_URL',
      'GROQ_API_KEY',
      'CLOUDFLARE_ACCOUNT_ID',
      'CLOUDFLARE_API_TOKEN',
    ])
    expect(missing.errors).toEqual([])

    const short = validateEnv({
      DATABASE_URL: 'secret-db',
      GROQ_API_KEY: 'secret-groq',
      CLOUDFLARE_ACCOUNT_ID: 'secret-account',
      CLOUDFLARE_API_TOKEN: 'secret-token',
      ARIA_BASIC_AUTH_PASSWORD: 'corta',
    })
    expect(short.ok).toBe(false)
    expect(short.errors.some((message) => message.includes('12'))).toBe(true)
    expect(JSON.stringify(short)).not.toContain('secret-')

    const ok = validateEnv({
      DATABASE_URL: 'secret-db',
      GROQ_API_KEY: 'secret-groq',
      CLOUDFLARE_ACCOUNT_ID: 'secret-account',
      CLOUDFLARE_API_TOKEN: 'secret-token',
      ARIA_BASIC_AUTH_PASSWORD: 'suficientemente-larga',
      RESEND_API_KEY: 'secret-resend',
    })
    expect(ok.ok).toBe(true)
    expect(ok.warnings.some((message) => message.includes('EMAIL_ALLOWED_TO'))).toBe(true)
    expect(JSON.stringify(ok)).not.toContain('secret-')
  })

  it('runSetup crea los .env faltantes e imprime solo nombres, nunca valores', () => {
    const dir = makeTempDir()
    writeFileSync(
      path.join(dir, '.env.example'),
      'DATABASE_URL=\nGROQ_API_KEY=\nCLOUDFLARE_ACCOUNT_ID=\nCLOUDFLARE_API_TOKEN=\n',
    )
    writeFileSync(path.join(dir, '.dev.vars.example'), 'DATABASE_URL=\n')
    mkdirSync(path.join(dir, 'local-agent'))
    writeFileSync(path.join(dir, 'local-agent', '.env.example'), 'X=1\n')

    const logs: string[] = []
    const errors: string[] = []
    const result = runSetup({
      cwd: dir,
      env: {
        DATABASE_URL: 'VALOR_SECRETO_DB',
        GROQ_API_KEY: 'VALOR_SECRETO_GROQ',
        CLOUDFLARE_ACCOUNT_ID: 'VALOR_SECRETO_ACCOUNT',
        CLOUDFLARE_API_TOKEN: 'VALOR_SECRETO_TOKEN',
      },
      log: (line) => logs.push(line),
      error: (line) => errors.push(line),
    })
    expect(result.ok).toBe(true)
    expect(errors).toEqual([])
    expect(logs.join('\n')).toContain('OK GROQ_API_KEY')
    expect(logs.join('\n')).not.toContain('VALOR_SECRETO')
    expect(existsSync(path.join(dir, '.env.local'))).toBe(true)
    expect(existsSync(path.join(dir, '.dev.vars'))).toBe(true)
    expect(existsSync(path.join(dir, 'local-agent/.env'))).toBe(true)
  })

  it('parsea comillas, export y comentarios sin expandir variables', () => {
    const parsed = parseEnvContent(
      '# comentario\nA=1\nexport B="dos"\nC=\'tres\'\nD=sin comillas\n',
    )
    expect(parsed).toEqual({ A: '1', B: 'dos', C: 'tres', D: 'sin comillas' })
  })
})
