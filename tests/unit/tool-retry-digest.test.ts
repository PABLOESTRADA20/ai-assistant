import { afterEach, describe, expect, it, vi } from 'vitest'
import { buildAuditFallbackReply, buildToolRetryDigest, callGroqWithTools } from '@/app/lib/tools'
import { STUB_MARKER } from '@/app/lib/truncate'

const json = (data: unknown) =>
  new Response(JSON.stringify(data), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  })

afterEach(() => vi.unstubAllGlobals())

describe('buildToolRetryDigest (anti-blank)', () => {
  it('recorta resultados grandes y acota el total del reintento', () => {
    const calls = Array.from({ length: 6 }, (_, i) => ({
      name: i === 0 ? 'github_repo_audit' : `tool_${i}`,
      args: { repo: 'acme/demo', i },
      result: JSON.stringify({ idx: i, tree: 'X'.repeat(9000) }),
    }))
    const digest = buildToolRetryDigest(calls)
    expect(digest).toContain('github_repo_audit')
    expect(digest).toContain(STUB_MARKER)
    expect(digest.length).toBeLessThanOrEqual(4400)
    expect(digest).toContain('resultados omitidos por presupuesto')
  })

  it('resume github_repo_audit de forma estructurada y quita tokens de confirmación', () => {
    const digest = buildToolRetryDigest([
      {
        name: 'github_repo_audit',
        args: { repo: 'acme/demo' },
        result: JSON.stringify({
          repo: 'acme/demo',
          platform: 'github',
          ref: 'main',
          focus: 'seguridad',
          tree: { total: 20, shown: 20, truncated: false },
          signals: {
            readme: true,
            tests: { count: 2 },
            ci: { count: 1 },
            docker: { count: 0 },
            linter: { count: 1 },
            license: { count: 0 },
          },
          manifests: [{ path: 'package.json' }],
          focusHint: 'Prioriza auth y middleware; confirma con github_read_file.',
          warnings: ['ojo'],
        }),
      },
      {
        name: 'send_email',
        args: {},
        result: JSON.stringify({ requires_confirmation: true, confirmation_token: 'hmac-secreto' }),
      },
    ])
    expect(digest).toContain('acme/demo')
    expect(digest).toContain('readme=true')
    expect(digest).toContain('tests=2')
    expect(digest).toContain('manifests: package.json')
    expect(digest).toContain('focusHint: Prioriza auth')
    expect(digest).not.toContain('hmac-secreto')
    expect(digest).not.toContain(STUB_MARKER)
  })

  it('genera fallback determinista con evidencia de auditoría (nunca en blanco)', () => {
    const fallback = buildAuditFallbackReply([
      {
        name: 'github_repo_audit',
        args: { repo: 'acme/demo' },
        result: JSON.stringify({
          repo: 'acme/demo',
          platform: 'github',
          ref: 'main',
          focus: 'general',
          tree: { total: 10, shown: 10, truncated: false },
          signals: {
            readme: false,
            tests: { count: 0 },
            ci: { count: 0 },
            docker: { count: 0 },
            linter: { count: 0 },
            license: { count: 0 },
          },
          manifests: [],
          focusHint: 'Prioriza tests y cobertura; confirma con github_read_file.',
          warnings: ['Árbol recortado: usa github_list_files(prefix=...)'],
        }),
      },
    ])
    expect(fallback).toContain('acme/demo')
    expect(fallback).toContain('README')
    expect(fallback).toContain('Guía del foco: Prioriza tests')
    expect(fallback).toContain('github_list_files')
    expect(fallback).toContain('github_read_file')
    expect(fallback).not.toContain('undefined')
  })
})

describe('callGroqWithTools al agotar rondas', () => {
  it('inyecta evidencia acotada en el aviso final para no responder en blanco', async () => {
    const sent: Array<{ messages: Array<{ role: string; content: string }> }> = []
    let rounds = 0
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: unknown, init?: RequestInit) => {
        // Las llamadas internas de github_repo_audit van a la API de GitHub.
        if (String(url).startsWith('https://api.github.com')) {
          return json({ default_branch: 'main', tree: [], truncated: false })
        }
        const body = JSON.parse(String(init?.body ?? '{}'))
        sent.push(body)
        if (rounds < 8) {
          rounds++
          return json({
            choices: [
              {
                message: {
                  role: 'assistant',
                  content: '',
                  tool_calls: [
                    {
                      id: `call_${rounds}`,
                      type: 'function',
                      function: {
                        name: 'github_repo_audit',
                        arguments: JSON.stringify({ repo: `acme/repo${rounds}` }),
                      },
                    },
                  ],
                },
              },
            ],
            usage: { total_tokens: 50 },
          })
        }
        return new Response(
          'data: {"choices":[{"delta":{"content":"Respuesta final"}}]}\n\ndata: [DONE]\n\n',
          { status: 200 },
        )
      }),
    )

    const { hitRoundLimit } = await callGroqWithTools(
      'test-key',
      [{ role: 'user', content: 'dame ideas de mejora de mi repo' }],
      'openai/gpt-oss-120b',
      4096,
      0.6,
      false,
      ['github_repo_audit'],
    )
    expect(hitRoundLimit).toBe(true)
    const last = sent[sent.length - 1].messages.at(-1)
    expect(last?.role).toBe('user')
    expect(last?.content).toContain('Evidencia reunida:')
    expect(last?.content).toContain('github_repo_audit')
    expect(last?.content.length).toBeLessThan(3000)
  })
})
