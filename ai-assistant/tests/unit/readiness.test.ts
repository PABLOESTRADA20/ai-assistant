import { describe, expect, it } from 'vitest'
import { collectReadiness, type ReadinessDeps } from '@/app/lib/readiness'

function deps(overrides: Partial<ReadinessDeps> = {}): ReadinessDeps {
  return {
    checkDatabase: async () => {},
    aiConfigured: async () => true,
    githubConfigured: () => true,
    gitlabConfigured: () => false,
    whatsappConfigured: () => true,
    oauthProviders: () => ['github'],
    ...overrides,
  }
}

describe('collectReadiness', () => {
  it('marca ok cuando la base y la IA responden', async () => {
    const report = await collectReadiness(deps())

    expect(report.ok).toBe(true)
    expect(report.checks.database.ok).toBe(true)
    expect(report.checks.ai.ok).toBe(true)
    expect(report.checks.github).toMatchObject({ ok: true, configured: true })
    expect(report.checks.gitlab).toMatchObject({ ok: true, configured: false })
    expect(report.checks.whatsapp).toMatchObject({ ok: true, configured: true })
    expect(report.checks.oauth).toMatchObject({
      ok: true,
      configured: true,
      providers: ['github'],
    })
    expect(report.time).toEqual(expect.any(String))
  })

  it('falla si la base de datos no responde', async () => {
    const report = await collectReadiness(
      deps({
        checkDatabase: async () => {
          throw new Error('connection refused')
        },
      }),
    )

    expect(report.ok).toBe(false)
    expect(report.checks.database.ok).toBe(false)
    expect(report.checks.database.detail).toContain('connection refused')
  })

  it('falla si no hay ningún proveedor de IA', async () => {
    const report = await collectReadiness(deps({ aiConfigured: async () => false }))

    expect(report.ok).toBe(false)
    expect(report.checks.ai.ok).toBe(false)
    expect(report.checks.ai.detail).toContain('Sin proveedor de IA')
  })

  it('no tumba la app si una integración opcional falla', async () => {
    const report = await collectReadiness(
      deps({
        githubConfigured: () => {
          throw new Error('config rota')
        },
      }),
    )

    expect(report.ok).toBe(true)
    expect(report.checks.github.ok).toBe(false)
    expect(report.checks.github.detail).toContain('config rota')
  })

  it('informa OAuth vacío sin fallar', async () => {
    const report = await collectReadiness(deps({ oauthProviders: () => [] }))

    expect(report.ok).toBe(true)
    expect(report.checks.oauth).toMatchObject({ ok: true, configured: false, providers: [] })
  })
})
