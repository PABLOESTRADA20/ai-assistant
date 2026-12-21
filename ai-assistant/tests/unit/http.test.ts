import { afterEach, describe, expect, it, vi } from 'vitest'
import { apiFetch } from '@/app/lib/http'

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('apiFetch', () => {
  it('delega en fetch sin añadir cabeceras de sesión', async () => {
    const fetchMock = vi.fn(async () => new Response('ok'))
    vi.stubGlobal('fetch', fetchMock)

    const res = await apiFetch('/api/chat', { method: 'POST' })

    expect(res.status).toBe(200)
    expect(fetchMock).toHaveBeenCalledWith('/api/chat', { method: 'POST' })
  })
})
