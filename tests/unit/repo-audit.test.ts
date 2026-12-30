import { describe, expect, it } from 'vitest'
import {
  AUDIT_FOCUSES,
  AUDIT_LIMITS,
  AUDIT_NOTE,
  auditEvidenceFromTree,
  buildRepoAuditResponse,
  compactManifest,
  detectRepoSignals,
  filterAuditPaths,
  filterAuditTree,
  normalizeAuditFocus,
  pickManifests,
} from '@/app/lib/repo-audit'
import { estimateTokens } from '@/app/lib/tokens'

describe('repo-audit (módulo puro)', () => {
  it('normaliza focos canónicos y sinónimos ES/EN; rechaza desconocidos', () => {
    expect(normalizeAuditFocus('seguridad')).toBe('seguridad')
    expect(normalizeAuditFocus('  DEUDA  ')).toBe('deuda')
    expect(normalizeAuditFocus('vulnerabilidades')).toBe('seguridad')
    expect(normalizeAuditFocus('performance')).toBe('rendimiento')
    expect(normalizeAuditFocus('cobertura de tests')).toBe('tests')
    expect(normalizeAuditFocus('accesibilidad')).toBe('ux')
    expect(normalizeAuditFocus('arquitectura')).toBe('arquitectura')
    expect(normalizeAuditFocus('refactor')).toBe('deuda')
    expect(normalizeAuditFocus('no existe')).toBeNull()
    expect(normalizeAuditFocus(null)).toBeNull()
    expect(normalizeAuditFocus(42)).toBeNull()
    expect(AUDIT_FOCUSES).toContain('general')
  })

  it('filtra dependencias, binarios, lockfiles y duplicados', () => {
    const paths = [
      'README.md',
      'src/app.ts',
      'src/app.ts',
      'node_modules/foo/index.js',
      'dist/bundle.js',
      'public/logo.png',
      'assets/font.woff2',
      'package-lock.json',
      'yarn.lock',
      'app.min.js',
      'src/map.map',
      '/package.json',
    ]
    const { total, files } = filterAuditPaths(paths)
    expect(total).toBe(12)
    expect(files).toEqual(['README.md', 'src/app.ts', 'package.json'])
    // Muestra representativa: prioriza raíz/manifiestos sobre archivos internos.
    expect(filterAuditTree(paths, 2)).toEqual({
      total: 12,
      shown: 2,
      truncated: true,
      files: ['package.json', 'README.md'],
    })
  })

  it('recorta la lista mostrada sin perder señales ni manifiestos del resto del árbol', () => {
    // Regresión: antes auditEvidenceFromTree calculaba señales y manifiestos
    // sobre `tree.files` ya recortado, dando falsos negativos en repos grandes.
    const paths = [
      ...Array.from({ length: 200 }, (_, i) => `src/mod${i}.ts`),
      'README.md',
      'LICENSE',
      '.github/workflows/ci.yml',
      'tests/unit/app.test.ts',
      'Dockerfile',
      '.eslintrc.json',
      'package.json',
    ]
    const evidence = auditEvidenceFromTree(paths, { maxFiles: 5, maxManifests: 2 })
    expect(evidence.tree.total).toBe(paths.length)
    expect(evidence.tree.shown).toBe(5)
    expect(evidence.tree.truncated).toBe(true)
    expect(evidence.tree.files).toHaveLength(5)
    expect(evidence.signals.readme).toBe(true)
    expect(evidence.signals.ci.count).toBe(1)
    expect(evidence.signals.tests.count).toBe(1)
    expect(evidence.signals.docker.count).toBe(1)
    expect(evidence.signals.linter.count).toBe(1)
    expect(evidence.signals.license.count).toBe(1)
    expect(evidence.manifests).toEqual(['package.json'])
  })

  it('detecta señales y limita los ejemplos', () => {
    const signals = detectRepoSignals([
      'readme.md',
      'LICENSE',
      'a.test.ts',
      'b.spec.ts',
      'c.test.ts',
      'd.test.ts',
      'e.test.ts',
      'f.test.ts',
      '.gitlab-ci.yml',
      'docker-compose.yml',
      'biome.json',
    ])
    expect(signals.readme).toBe(true)
    expect(signals.license.count).toBe(1)
    expect(signals.tests.count).toBe(6)
    expect(signals.tests.examples).toHaveLength(5)
    expect(signals.ci.count).toBe(1)
    expect(signals.docker.count).toBe(1)
    expect(signals.linter.count).toBe(1)
  })

  it('detecta README y licencia en monorepos (raíz anidada somera), no en docs profundas', () => {
    const signals = detectRepoSignals([
      'packages/app/src/index.ts',
      'packages/app/README.md',
      'packages/app/LICENSE',
      'docs/internal/README.md',
    ])
    expect(signals.readme).toBe(true)
    expect(signals.license.count).toBe(1)
    expect(signals.license.examples).toEqual(['packages/app/LICENSE'])
  })

  it('prioriza manifiestos de la raíz y luego los anidados por profundidad', () => {
    const picked = pickManifests(
      [
        'apps/web/package.json',
        'Cargo.toml',
        'package.json',
        'packages/a/package.json',
        'pyproject.toml',
      ],
      4,
    )
    expect(picked).toEqual([
      'package.json',
      'pyproject.toml',
      'Cargo.toml',
      'apps/web/package.json',
    ])
  })

  it('compacta package.json (scripts + nombres de deps, sin versiones) y recorta otros', () => {
    const pkg = compactManifest(
      'package.json',
      JSON.stringify({
        name: 'demo',
        version: '9.9.9',
        scripts: { test: 'vitest', build: 'next build' },
        dependencies: { react: '^19.0.0', next: '^16.0.0' },
        devDependencies: { vitest: '^5.0.0' },
      }),
      1200,
    )
    expect(pkg.truncated).toBe(false)
    expect(pkg.content).toContain('"scripts"')
    expect(pkg.content).toContain('"react"')
    expect(pkg.content).not.toContain('^19.0.0')

    const req = compactManifest('requirements.txt', 'x'.repeat(50), 10)
    expect(req).toEqual({ content: 'x'.repeat(10), truncated: true })
  })

  it('arma un paquete acotado con la nota de evidencia y avisos', () => {
    const result = buildRepoAuditResponse({
      repo: 'acme/demo',
      platform: 'github',
      ref: 'main',
      focus: 'seguridad',
      paths: [
        ...Array.from({ length: 300 }, (_, i) => `src/f${i}.ts`),
        '.github/workflows/ci.yml',
        'package.json',
      ],
      manifestTexts: { 'package.json': JSON.stringify({ name: 'demo', scripts: { test: 'vitest' } }) },
      apiTruncated: true,
      warnings: ['árbol truncado'],
    })
    expect(result.repo).toBe('acme/demo')
    expect(result.focus).toBe('seguridad')
    expect(result.tree.files).toHaveLength(AUDIT_LIMITS.maxFiles)
    expect(result.tree.shown).toBe(AUDIT_LIMITS.maxFiles)
    expect(result.tree.truncated).toBe(true)
    expect(result.tree.apiTruncated).toBe(true)
    expect(result.signals.ci.count).toBe(1)
    expect(result.manifests).toHaveLength(1)
    expect(result.note).toBe(AUDIT_NOTE)
    expect(result.warnings).toContain('árbol truncado')
    expect(result.warnings?.some((w) => w.includes('github_list_files'))).toBe(true)
    expect(result.focusHint).toContain('auth')
    expect(estimateTokens(JSON.stringify(result))).toBeLessThan(2600)
  })
})
