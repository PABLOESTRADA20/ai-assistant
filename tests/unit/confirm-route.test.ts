import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * Ruta `/api/tools/confirm`: única vía para ejecutar una herramienta sensible
 * tras la confirmación humana. Se prueba que exige un token válido y ligado a
 * los argumentos, que lo consume una sola vez y que respeta el modo seguro.
 */
vi.mock('@/app/lib/rate-limit', () => ({ rateLimit: vi.fn(async () => null) }))
vi.mock('@/app/lib/observability', () => ({
  newRequestId: () => 'req-test',
  logInfo: vi.fn(),
  logWarn: vi.fn(),
  logEvent: vi.fn(),
}))

const { POST } = await import('@/app/api/tools/confirm/route')
const { createConfirmationToken } = await import('@/app/lib/tool-confirmation')

const ENV_KEYS = [
  'ARIA_SAFE_MODE',
  'ARIA_CONFIRM_SECRET',
  'RESEND_API_KEY',
  'EMAIL_ALLOWED_TO',
  'EMAIL_FROM',
] as const
const originalEnv: Partial<Record<(typeof ENV_KEYS)[number], string | undefined>> = {}

let fetchMock: ReturnType<typeof vi.fn>

beforeEach(() => {
  for (const key of ENV_KEYS) {
    originalEnv[key] = process.env[key]
    delete process.env[key]
  }
  process.env.ARIA_CONFIRM_SECRET = 'route-test-secret'
  process.env.RESEND_API_KEY = 'test-key'
  process.env.EMAIL_ALLOWED_TO = 'ok@example.com'
  fetchMock = vi.fn(async () =>
    new Response(JSON.stringify({ id: 'resend-1' }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    }),
  )
  vi.stubGlobal('fetch', fetchMock)
})

afterEach(() => {
  for (const key of ENV_KEYS) {
    if (originalEnv[key] === undefined) delete process.env[key]
    else process.env[key] = originalEnv[key]
  }
  vi.unstubAllGlobals()
})

const post = (body: unknown) =>
  POST(
    new Request('http://localhost/api/tools/confirm', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({}) },
  )

const emailArgs = { to: 'ok@example.com', subject: 'Hola', body: 'Texto' }

describe('POST /api/tools/confirm', () => {
  it('rechaza JSON inválido y peticiones mal formadas', async () => {
    const badJson = await POST(
      new Request('http://localhost/api/tools/confirm', { method: 'POST', body: '{' }),
      { params: Promise.resolve({}) },
    )
    expect(badJson.status).toBe(400)
    const badBody = await post({ name: 'send_email', args: emailArgs })
    expect(badBody.status).toBe(400)
  })

  it('rechaza herramientas que no requieren confirmación', async () => {
    const token = await createConfirmationToken('get_time', {})
    const res = await post({ name: 'get_time', args: {}, token })
    expect(res.status).toBe(400)
  })

  it('rechaza token inválido, argumentos alterados o herramienta distinta', async () => {
    const token = await createConfirmationToken('send_email', emailArgs)
    const badToken = await post({ name: 'send_email', args: emailArgs, token: 'a.b' })
    expect(badToken.status).toBe(403)

    const changedArgs = await post({
      name: 'send_email',
      args: { ...emailArgs, to: 'otro@example.com' },
      token,
    })
    expect(changedArgs.status).toBe(403)

    const otherTool = await post({
      name: 'save_note',
      args: { path: 'nota.md', content: 'x' },
      token,
    })
    expect(otherTool.status).toBe(403)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('con token válido ejecuta la herramienta y consume el token', async () => {
    const token = await createConfirmationToken('send_email', emailArgs)
    const res = await post({ name: 'send_email', args: emailArgs, token })
    expect(res.status).toBe(200)
    const data = (await res.json()) as { ok: boolean; result: string }
    expect(data.ok).toBe(true)
    expect(JSON.parse(data.result).success).toBe(true)
    expect(fetchMock).toHaveBeenCalledTimes(1)

    const replay = await post({ name: 'send_email', args: emailArgs, token })
    expect(replay.status).toBe(403)
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('rechaza el envio si falta la lista blanca aunque el token sea valido', async () => {
    delete process.env.EMAIL_ALLOWED_TO
    const token = await createConfirmationToken('send_email', emailArgs)
    const res = await post({
      name: 'send_email',
      args: emailArgs,
      token,
      conversationId: 'conv-123',
    })
    expect(res.status).toBe(200)
    const data = (await res.json()) as { ok: boolean; result: string }
    expect(data.ok).toBe(false)
    expect(JSON.parse(data.result).error).toMatch(/EMAIL_ALLOWED_TO/)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('en modo seguro rechaza la confirmación aunque el token sea válido', async () => {
    process.env.ARIA_SAFE_MODE = '1'
    const token = await createConfirmationToken('send_email', emailArgs)
    const res = await post({ name: 'send_email', args: emailArgs, token })
    expect(res.status).toBe(403)
    const data = (await res.json()) as { error: string }
    expect(data.error).toMatch(/Modo seguro activo/)
    expect(fetchMock).not.toHaveBeenCalled()
  })
})
