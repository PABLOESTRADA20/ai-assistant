import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ReadinessReport } from '@/app/lib/readiness'

vi.mock('@/app/lib/readiness', () => ({
  collectReadiness: vi.fn(),
}))

import { collectReadiness } from '@/app/lib/readiness'
import { GET as healthGet } from '@/app/api/health/route'
import { GET as readyGet } from '@/app/api/ready/route'

beforeEach(() => {
  // .env.local puede tener ARIA_ACCESS_TOKEN; /api/ready va protegida.
  vi.stubEnv('ARIA_ACCESS_TOKEN', '')
})

afterEach(() => {
  vi.clearAllMocks()
  vi.unstubAllEnvs()
})

function report(ok: boolean): ReadinessReport {
  return {
    ok,
    checks: {
      database: { ok, latencyMs: 1 },
      ai: { ok, latencyMs: 1 },
      github: { ok: true, configured: true },
      gitlab: { ok: true, configured: false },
      oauth: { ok: true, configured: false, providers: [] },
    },
    time: new Date().toISOString(),
  }
}

describe('GET /api/health', () => {
  it('responde 200 sin tocar dependencias', async () => {
    const res = await healthGet()

    expect(res.status).toBe(200)
    expect(res.headers.get('cache-control')).toBe('no-store')
    expect(await res.json()).toMatchObject({ ok: true, service: 'aria' })
  })
})

describe('GET /api/ready', () => {
  it('responde 200 cuando lo crítico está bien', async () => {
    vi.mocked(collectReadiness).mockResolvedValue(report(true))

    const res = await readyGet(new Request('http://localhost/api/ready'), {} as never)

    expect(res.status).toBe(200)
    expect(res.headers.get('cache-control')).toBe('no-store')
    expect(await res.json()).toMatchObject({ ok: true })
  })

  it('responde 503 cuando falta algo crítico', async () => {
    vi.mocked(collectReadiness).mockResolvedValue(report(false))

    const res = await readyGet(new Request('http://localhost/api/ready'), {} as never)

    expect(res.status).toBe(503)
    expect(await res.json()).toMatchObject({ ok: false })
  })
})
