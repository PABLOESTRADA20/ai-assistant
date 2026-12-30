import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { sendEmail } from '@/app/lib/email'
import { executeToolCall } from '@/app/lib/tools'

const KEYS = ['RESEND_API_KEY', 'EMAIL_ALLOWED_TO', 'EMAIL_FROM', 'ARIA_SAFE_MODE'] as const
const original: Partial<Record<(typeof KEYS)[number], string | undefined>> = {}

let fetchMock: ReturnType<typeof vi.fn>

beforeEach(() => {
  for (const key of KEYS) {
    original[key] = process.env[key]
    delete process.env[key]
  }
  process.env.RESEND_API_KEY = 'test-key'
  fetchMock = vi.fn(async () =>
    new Response(JSON.stringify({ id: 'email-123' }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    }),
  )
  vi.stubGlobal('fetch', fetchMock)
})

afterEach(() => {
  for (const key of KEYS) {
    if (original[key] === undefined) delete process.env[key]
    else process.env[key] = original[key]
  }
  vi.unstubAllGlobals()
})

const email = (overrides: Partial<{ to: string; subject: string; text: string }> = {}) =>
  sendEmail({
    to: 'ok@example.com',
    subject: 'Hola',
    text: 'Cuerpo',
    ...overrides,
  })

describe('sendEmail', () => {
  it('sin RESEND_API_KEY devuelve error claro y no llama a Resend', async () => {
    delete process.env.RESEND_API_KEY
    const res = await email()
    expect(res.ok).toBe(false)
    expect(res.message).toMatch(/RESEND_API_KEY/)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('con RESEND_API_KEY pero sin EMAIL_ALLOWED_TO bloquea el envío', async () => {
    const res = await email()
    expect(res.ok).toBe(false)
    expect(res.message).toMatch(/EMAIL_ALLOWED_TO/)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('trata una lista blanca vacía o solo con separadores como ausente', async () => {
    process.env.EMAIL_ALLOWED_TO = ' , ;  '
    const res = await email()
    expect(res.ok).toBe(false)
    expect(res.message).toMatch(/EMAIL_ALLOWED_TO/)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('rechaza destinatarios fuera de la lista blanca (sin distinguir mayúsculas)', async () => {
    process.env.EMAIL_ALLOWED_TO = 'Allowed@Example.com, otro@example.com'
    const res = await email({ to: 'malo@example.com' })
    expect(res.ok).toBe(false)
    expect(res.message).toMatch(/Destinatario no permitido/)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('si un destinatario de la lista no está permitido, no envía a ninguno', async () => {
    process.env.EMAIL_ALLOWED_TO = 'allowed@example.com'
    const res = await email({ to: 'allowed@example.com; malo@example.com' })
    expect(res.ok).toBe(false)
    expect(res.message).toMatch(/malo@example\.com/)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('envía cuando todos los destinatarios están permitidos, ignorando mayúsculas', async () => {
    process.env.EMAIL_ALLOWED_TO = ' Owner@Example.COM , otro@example.com '
    process.env.EMAIL_FROM = 'ARIA <aria@example.com>'
    const res = await email({
      to: 'owner@example.com; OTRO@EXAMPLE.COM',
      subject: 'Asunto',
      text: 'Contenido',
    })
    expect(res).toEqual({
      ok: true,
      message: 'Correo enviado a owner@example.com, OTRO@EXAMPLE.COM.',
      id: 'email-123',
    })
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(url).toBe('https://api.resend.com/emails')
    expect(init.method).toBe('POST')
    expect(JSON.parse(String(init.body))).toEqual({
      from: 'ARIA <aria@example.com>',
      to: ['owner@example.com', 'OTRO@EXAMPLE.COM'],
      subject: 'Asunto',
      text: 'Contenido',
    })
  })

  it('rechaza un envío sin destinatario', async () => {
    process.env.EMAIL_ALLOWED_TO = 'ok@example.com'
    const res = await email({ to: ' ; ' })
    expect(res.ok).toBe(false)
    expect(res.message).toMatch(/Falta el destinatario/)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('propaga el error de Resend sin lanzar', async () => {
    process.env.EMAIL_ALLOWED_TO = 'ok@example.com'
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ message: 'dominio no verificado' }), { status: 403 }),
    )
    const res = await email()
    expect(res.ok).toBe(false)
    expect(res.message).toMatch(/dominio no verificado/)
  })
})

describe('herramienta send_email (FASE 8)', () => {
  const callTool = (args: Record<string, unknown>, confirmed = false) =>
    executeToolCall(
      {
        id: 'call-1',
        type: 'function',
        function: { name: 'send_email', arguments: JSON.stringify(args) },
      },
      confirmed ? { confirmed: true } : {},
    )

  const args = { to: 'ok@example.com', subject: 'Hola', body: 'Cuerpo secreto' }

  it('sin EMAIL_ALLOWED_TO no envía ni siquiera tras confirmar', async () => {
    const pending = JSON.parse(await callTool(args))
    expect(pending.status).toBe('pending_confirmation')
    expect(fetchMock).not.toHaveBeenCalled()

    const res = JSON.parse(await callTool(args, true))
    expect(res.error).toMatch(/EMAIL_ALLOWED_TO/)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('con allowlist configurada rechaza un destinatario no permitido', async () => {
    process.env.EMAIL_ALLOWED_TO = 'permitido@example.com'
    const res = JSON.parse(
      await callTool({ ...args, to: 'intruso@example.com' }, true),
    )
    expect(res.error).toMatch(/Destinatario no permitido/)
    expect(fetchMock).not.toHaveBeenCalled()
  })
})
