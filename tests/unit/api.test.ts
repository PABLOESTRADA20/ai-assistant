import { describe, expect, it, vi } from 'vitest'
import { withRoute } from '@/app/lib/api'

describe('withRoute', () => {
  it('pasa la petición y el contexto sin exigir Authorization', async () => {
    const handler = vi.fn(async () => Response.json({ ok: true }))
    const wrapped = withRoute(handler)
    const req = new Request('https://aria.test/api/conversations')
    const ctx = { params: Promise.resolve({}) }

    const res = await wrapped(req, ctx)

    expect(res.status).toBe(200)
    expect(handler).toHaveBeenCalledWith(req, ctx)
  })
})
