import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/app/lib/daily-summary', () => ({
  runDailySummary: vi.fn(),
}))

import { runDailySummary } from '@/app/lib/daily-summary'
import { GET, POST } from '@/app/api/cron/daily-summary/route'

afterEach(() => {
  vi.clearAllMocks()
  vi.unstubAllEnvs()
})

describe('GET/POST /api/cron/daily-summary', () => {
  it('responde 401 sin secreto configurado', async () => {
    vi.stubEnv('CRON_SECRET', '')
    const res = await POST(new Request('http://localhost/api/cron/daily-summary'))
    expect(res.status).toBe(401)
    expect(runDailySummary).not.toHaveBeenCalled()
  })

  it('responde 401 con token incorrecto', async () => {
    vi.stubEnv('CRON_SECRET', 'secreto')
    const res = await POST(
      new Request('http://localhost/api/cron/daily-summary', {
        headers: { authorization: 'Bearer otro' },
      }),
    )
    expect(res.status).toBe(401)
    expect(runDailySummary).not.toHaveBeenCalled()
  })

  it('llama a runDailySummary y devuelve 200 con token correcto', async () => {
    vi.stubEnv('CRON_SECRET', 'secreto')
    vi.mocked(runDailySummary).mockResolvedValue({
      ok: true,
      skipped: false,
      sent: true,
      summary: 'resumen',
    })

    const res = await POST(
      new Request('http://localhost/api/cron/daily-summary', {
        headers: { authorization: 'Bearer secreto' },
      }),
    )

    expect(res.status).toBe(200)
    expect(runDailySummary).toHaveBeenCalledWith({ force: false })
    expect(await res.json()).toMatchObject({ ok: true, sent: true })
  })

  it('pasa force=true cuando la URL lo pide', async () => {
    vi.stubEnv('CRON_SECRET', 'secreto')
    vi.mocked(runDailySummary).mockResolvedValue({
      ok: true,
      skipped: false,
      sent: false,
      summary: '',
    })

    await GET(new Request('http://localhost/api/cron/daily-summary?force=1', {
      headers: { authorization: 'Bearer secreto' },
    }))

    expect(runDailySummary).toHaveBeenCalledWith({ force: true })
  })
})
