import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AUDIT_LIMITS } from '@/app/lib/repo-audit'
import { executeToolCall, TOOL_DEFINITIONS } from '@/app/lib/tools'
import {
  ALWAYS_CONFIRM_TOOLS,
  SAFE_MODE_BLOCKED_TOOLS,
} from '@/app/lib/tool-confirmation'
import { estimateTokens } from '@/app/lib/tokens'

const b64 = (text: string) => Buffer.from(text, 'utf-8').toString('base64')
const json = (data: unknown, headers?: Record<string, string>) =>
  new Response(JSON.stringify(data), {
    status: 200,
    headers: { 'Content-Type': 'application/json', ...headers },
  })

const ENV_KEYS = ['GITHUB_TOKEN', 'GITLAB_TOKEN', 'ARIA_SAFE_MODE'] as const
const originalEnv: Partial<Record<(typeof ENV_KEYS)[number], string | undefined>> = {}

beforeEach(() => {
  for (const key of ENV_KEYS) originalEnv[key] = process.env[key]
  delete process.env.GITHUB_TOKEN
  delete process.env.GITLAB_TOKEN
  delete process.env.ARIA_SAFE_MODE
})

afterEach(() => {
  for (const key of ENV_KEYS) {
    if (originalEnv[key] === undefined) delete process.env[key]
    else process.env[key] = originalEnv[key]
  }
  vi.unstubAllGlobals()
})

const auditDefinition = TOOL_DEFINITIONS.find((t) => t.function.name === 'github_repo_audit')

/** Árbol grande con señales y manifiestos DESPUÉS de los 120 primeros archivos. */
const bigTree = [
  ...Array.from({ length: 200 }, (_, i) => ({ path: `src/mod${i}.ts`, type: 'blob' })),
  { path: 'README.md', type: 'blob' },
  { path: 'LICENSE', type: 'blob' },
  { path: '.github/workflows/ci.yml', type: 'blob' },
  { path: 'tests/unit/app.test.ts', type: 'blob' },
  { path: 'Dockerfile', type: 'blob' },
  { path: '.eslintrc.json', type: 'blob' },
  { path: 'package.json', type: 'blob' },
  { path: 'src/folder', type: 'tree' },
]

function stubGithub(status = 200) {
  const fetchMock = vi.fn(async (input: unknown) => {
    const url = String(input)
    if (status !== 200) return new Response('{"message":"Not Found"}', { status })
    if (url.includes('/git/trees/')) return json({ tree: bigTree, truncated: false })
    if (url.includes('/contents/package.json')) {
      const pkg = JSON.stringify({
        name: 'demo',
        version: '1.0.0',
        scripts: { test: 'vitest', build: 'next build' },
        dependencies: { next: '^16.0.0', react: '^19.0.0' },
      })
      return json({ content: b64(pkg), encoding: 'base64', type: 'file' })
    }
    return json({ default_branch: 'main' })
  })
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

describe('github_repo_audit (tool de solo lectura)', () => {
  it('declara el schema con repo requerido, focus enum y ref opcional', () => {
    expect(auditDefinition).toBeDefined()
    const params = auditDefinition!.function.parameters
    expect(params.required).toEqual(['repo'])
    expect(params.properties?.focus?.enum).toContain('seguridad')
    expect(params.properties?.ref).toBeDefined()
    // Solo lectura: ni confirmación humana ni bloqueo en modo seguro.
    expect(ALWAYS_CONFIRM_TOOLS).not.toContain('github_repo_audit')
    expect(SAFE_MODE_BLOCKED_TOOLS).not.toContain('github_repo_audit')
  })

  it('ejecuta vía executeToolCall con evidencia completa y tamaño acotado', async () => {
    process.env.GITHUB_TOKEN = 'ghp_secret_no_debe_aparecer'
    stubGithub()

    const result = await executeToolCall({
      id: 'c1',
      type: 'function',
      function: {
        name: 'github_repo_audit',
        arguments: JSON.stringify({ repo: 'acme/demo', focus: 'seguridad' }),
      },
    })

    const out = JSON.parse(result)
    expect(out.error).toBeUndefined()
    expect(out.repo).toBe('acme/demo')
    expect(out.platform).toBe('github')
    expect(out.ref).toBe('main')
    expect(out.focus).toBe('seguridad')
    expect(out.tree.total).toBe(bigTree.length - 1) // se descarta el entry type=tree
    expect(out.tree.shown).toBe(AUDIT_LIMITS.maxFiles)
    expect(out.tree.truncated).toBe(true)
    // Señales y manifiestos calculados sobre TODO el árbol, no sobre el recorte.
    expect(out.signals.readme).toBe(true)
    expect(out.signals.ci.count).toBe(1)
    expect(out.signals.tests.count).toBe(1)
    expect(out.signals.docker.count).toBe(1)
    expect(out.signals.linter.count).toBe(1)
    expect(out.signals.license.count).toBe(1)
    expect(out.manifests).toHaveLength(1)
    expect(out.manifests[0].path).toBe('package.json')
    expect(out.manifests[0].content).toContain('"scripts"')
    expect(out.note).toContain('github_read_file')
    expect(result).not.toContain('ghp_secret_no_debe_aparecer')
    // Cabe en el presupuesto de entrada de una ronda de Groq.
    expect(estimateTokens(result)).toBeLessThan(2200)
  })

  it('respeta modo seguro y devuelve errores claros (repo inválido, 404, foco inválido)', async () => {
    process.env.ARIA_SAFE_MODE = '1'
    stubGithub()
    const call = (args: Record<string, unknown>) =>
      executeToolCall({
        id: 'c',
        type: 'function',
        function: { name: 'github_repo_audit', arguments: JSON.stringify(args) },
      })

    expect(JSON.parse(await call({ repo: 'acme/demo' })).repo).toBe('acme/demo')
    expect(JSON.parse(await call({})).error).toMatch(/Falta el repositorio/)
    expect(JSON.parse(await call({ repo: 'acme/demo', focus: 'inventado' })).error).toMatch(
      /Foco de auditoría no reconocido/,
    )

    vi.unstubAllGlobals()
    stubGithub(404)
    expect(JSON.parse(await call({ repo: 'acme/no-existe' })).error).toBeTruthy()
  })

  it('permite auditar un ref concreto', async () => {
    const fetchMock = stubGithub()
    const out = JSON.parse(
      await executeToolCall({
        id: 'c2',
        type: 'function',
        function: {
          name: 'github_repo_audit',
          arguments: JSON.stringify({ repo: 'acme/demo', ref: 'feat/nuevo' }),
        },
      }),
    )
    expect(out.ref).toBe('feat/nuevo')
    expect(fetchMock.mock.calls.some(([url]) => String(url).includes('feat%2Fnuevo'))).toBe(true)
  })
})

/** API simulada de GitLab con dos páginas de árbol y manifiesto raw. */
function stubGitlab(options: { extraPage?: boolean } = {}) {
  const fetchMock = vi.fn(async (input: unknown, init?: RequestInit) => {
    const url = String(input)
    if (url.includes('/repository/tree')) {
      const page = Number(new URL(url).searchParams.get('page') ?? '1')
      if (page === 1) {
        return json(
          Array.from({ length: 100 }, (_, i) => ({ path: `src/a${i}.ts`, type: 'blob' })),
          { 'x-next-page': '2' },
        )
      }
      const tail = [
        ...Array.from({ length: 100 }, (_, i) => ({ path: `src/b${i}.ts`, type: 'blob' })),
        { path: 'README.md', type: 'blob' },
        { path: '.gitlab-ci.yml', type: 'blob' },
        { path: 'pyproject.toml', type: 'blob' },
      ]
      return json(tail, options.extraPage ? { 'x-next-page': '11' } : {})
    }
    if (url.includes('/repository/files/')) {
      expect(init?.headers).toMatchObject({ 'PRIVATE-TOKEN': 'glpat_secret_no_debe_aparecer' })
      return new Response('[project]\nname = "demo"\n', { status: 200 })
    }
    return json({ default_branch: 'trunk' })
  })
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

describe('github_repo_audit sobre GitLab', () => {
  it('pagina el árbol, calcula señales sobre todas las páginas y lee manifiestos raw', async () => {
    process.env.GITLAB_TOKEN = 'glpat_secret_no_debe_aparecer'
    const fetchMock = stubGitlab()

    const out = JSON.parse(
      await executeToolCall({
        id: 'g1',
        type: 'function',
        function: {
          name: 'github_repo_audit',
          arguments: JSON.stringify({ repo: 'gitlab:grupo/proyecto', focus: 'tests' }),
        },
      }),
    )
    expect(out.error).toBeUndefined()
    expect(out.platform).toBe('gitlab')
    expect(out.repo).toBe('grupo/proyecto')
    expect(out.ref).toBe('trunk')
    expect(out.focus).toBe('tests')
    expect(out.tree.total).toBe(203)
    expect(out.signals.readme).toBe(true)
    expect(out.signals.ci.count).toBe(1)
    expect(out.manifests).toEqual([{ path: 'pyproject.toml', content: '[project]\nname = "demo"\n', truncated: false }])
    expect(fetchMock.mock.calls.filter(([url]) => String(url).includes('/repository/tree'))).toHaveLength(2)
    expect(JSON.stringify(out)).not.toContain('glpat_secret_no_debe_aparecer')
  })

  it('acepta URL de GitLab y marca truncado cuando se agota el tope de páginas', async () => {
    process.env.GITLAB_TOKEN = 'glpat_secret_no_debe_aparecer'
    stubGitlab({ extraPage: true })

    const out = JSON.parse(
      await executeToolCall({
        id: 'g2',
        type: 'function',
        function: {
          name: 'github_repo_audit',
          arguments: JSON.stringify({ repo: 'https://gitlab.com/grupo/proyecto' }),
        },
      }),
    )
    expect(out.platform).toBe('gitlab')
    expect(out.tree.apiTruncated).toBe(true)
    expect(out.warnings?.join(' ')).toMatch(/páginas/)
    expect(out.tree.files).toHaveLength(AUDIT_LIMITS.maxFiles)
  })
})
