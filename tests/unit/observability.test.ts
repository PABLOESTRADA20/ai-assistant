import { afterEach, describe, expect, it, vi } from 'vitest'
import { logEvent, newRequestId, redact, timed } from '@/app/lib/observability'

afterEach(() => {
  vi.restoreAllMocks()
})

describe('redact', () => {
  it('oculta claves sensibles y conserva el resto', () => {
    const safe = redact({
      requestId: 'req-1',
      token: 'super-secreto',
      nested: { apiKey: 'otro-secreto', ok: true },
      list: [{ authorization: 'Bearer abc' }, 'visible'],
    }) as Record<string, unknown>

    expect(safe.requestId).toBe('req-1')
    expect(safe.token).toBe('[redacted]')
    expect(safe.nested).toEqual({ apiKey: '[redacted]', ok: true })
    expect(safe.list).toEqual([{ authorization: '[redacted]' }, 'visible'])
  })

  it('corta objetos circulares en vez de romper el log', () => {
    const value: Record<string, unknown> = { ok: true }
    value.self = value
    expect(redact(value)).toEqual({ ok: true, self: '[circular]' })
  })

  it('serializa dos referencias hermanas al mismo objeto', () => {
    const shared = { ok: true }
    expect(redact({ first: shared, second: shared })).toEqual({
      first: { ok: true },
      second: { ok: true },
    })
  })
})

describe('logEvent', () => {
  it('escribe una línea JSON con nivel, evento y campos redactados', () => {
    const info = vi.spyOn(console, 'info').mockImplementation(() => {})

    logEvent('info', 'chat.request', { requestId: 'req-1', token: 'no-debe-salir', ok: true })

    expect(info).toHaveBeenCalledTimes(1)
    const payload = JSON.parse(String(info.mock.calls[0][0]))
    expect(payload).toMatchObject({
      level: 'info',
      event: 'chat.request',
      requestId: 'req-1',
      token: '[redacted]',
      ok: true,
    })
    expect(payload.time).toEqual(expect.any(String))
  })

  it('usa console.warn y console.error según el nivel', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})

    logEvent('warn', 'test.warn')
    logEvent('error', 'test.error')

    expect(warn).toHaveBeenCalledTimes(1)
    expect(error).toHaveBeenCalledTimes(1)
  })

  it('serializa BigInt sin romper el log', () => {
    const info = vi.spyOn(console, 'info').mockImplementation(() => {})

    logEvent('info', 'test.bigint', { count: BigInt(12) })

    const payload = JSON.parse(String(info.mock.calls[0][0]))
    expect(payload.count).toBe('12')
  })
})

describe('timed', () => {
  it('registra duración y resultado cuando la operación termina bien', async () => {
    const info = vi.spyOn(console, 'info').mockImplementation(() => {})

    const result = await timed('tool.github', async () => 'ok', { requestId: 'req-1' })

    expect(result).toBe('ok')
    const payload = JSON.parse(String(info.mock.calls[0][0]))
    expect(payload).toMatchObject({
      event: 'tool.github',
      requestId: 'req-1',
      ok: true,
    })
    expect(payload.durationMs).toEqual(expect.any(Number))
  })

  it('registra el error y lo vuelve a lanzar', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})

    await expect(
      timed('tool.github', async () => {
        throw new Error('boom')
      }),
    ).rejects.toThrow('boom')

    const payload = JSON.parse(String(error.mock.calls[0][0]))
    expect(payload).toMatchObject({
      event: 'tool.github',
      ok: false,
      error: 'boom',
    })
  })
})

describe('newRequestId', () => {
  it('devuelve un identificador no vacío y distinto cada vez', () => {
    const a = newRequestId()
    const b = newRequestId()
    expect(a).toBeTruthy()
    expect(b).toBeTruthy()
    expect(a).not.toBe(b)
  })
})
