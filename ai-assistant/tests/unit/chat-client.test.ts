import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * Cliente de chat: una respuesta vacía o un evento de error del servidor no
 * puede darse por exitosa. Debe probar el siguiente modelo del chain y, si no
 * hay más, propagar el error para que la UI lo muestre como reintentable.
 */
const httpMod = vi.hoisted(() => ({ apiFetch: vi.fn() }))
vi.mock('@/app/lib/http', () => ({ apiFetch: httpMod.apiFetch }))

const { MODEL_FALLBACK_ORDER, streamChat } = await import('@/app/lib/chat-client')

const enc = new TextEncoder()
const DONE = 'data: [DONE]\n\n'

function sseResponse(...chunks: string[]): Response {
  return new Response(
    new ReadableStream<Uint8Array>({
      start(controller) {
        for (const chunk of chunks) controller.enqueue(enc.encode(chunk))
        controller.close()
      },
    }),
    { status: 200, headers: { 'Content-Type': 'text/event-stream' } },
  )
}

const contentChunk = (content: string) => `data: ${JSON.stringify({ content })}\n\n`

function baseOpts(over: Record<string, unknown> = {}) {
  return {
    messages: [{ role: 'user', content: 'hola' }],
    model: 'openai/gpt-oss-120b',
    signal: new AbortController().signal,
    onContent: vi.fn(),
    onTool: vi.fn(),
    ...over,
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.spyOn(console, 'warn').mockImplementation(() => {})
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('MODEL_FALLBACK_ORDER', () => {
  it('usa Mistral de Workers AI como reserva y ya no incluye DeepSeek', () => {
    expect(MODEL_FALLBACK_ORDER).toContain('@cf/mistralai/mistral-small-3.1-24b-instruct')
    expect(MODEL_FALLBACK_ORDER.some((model) => /deepseek/i.test(model))).toBe(false)
  })
})

describe('streamChat', () => {
  it('devuelve el contenido y el modelo que respondió', async () => {
    httpMod.apiFetch.mockResolvedValueOnce(
      sseResponse(contentChunk('Hola '), contentChunk('mundo'), DONE),
    )
    const onContent = vi.fn()

    const result = await streamChat(baseOpts({ onContent }))

    expect(result.content).toBe('Hola mundo')
    expect(result.model).toBe('openai/gpt-oss-120b')
    expect(result.switchedFrom).toBeUndefined()
    expect(onContent).toHaveBeenLastCalledWith('Hola mundo')
  })

  it('si un modelo devuelve vacío prueba el siguiente y avisa empty', async () => {
    httpMod.apiFetch
      .mockResolvedValueOnce(sseResponse(DONE))
      .mockResolvedValueOnce(sseResponse(contentChunk('respuesta del siguiente'), DONE))
    const onFallback = vi.fn()

    const result = await streamChat(baseOpts({ onFallback }))

    expect(result.content).toBe('respuesta del siguiente')
    expect(result.model).toBe('qwen/qwen3.8-27b')
    expect(result.switchedFrom).toBe('openai/gpt-oss-120b')
    expect(onFallback).toHaveBeenCalledWith('openai/gpt-oss-120b', 'qwen/qwen3.8-27b', 'empty')
    expect(httpMod.apiFetch).toHaveBeenCalledTimes(2)
  })

  it('si todos los modelos devuelven vacío lanza error en vez de éxito vacío', async () => {
    httpMod.apiFetch.mockImplementation(async () => sseResponse(DONE))

    await expect(streamChat(baseOpts())).rejects.toThrow('El modelo no devolvió texto.')
    expect(httpMod.apiFetch).toHaveBeenCalledTimes(MODEL_FALLBACK_ORDER.length)
  })

  it('trata un evento de error del servidor como fallo y prueba el siguiente', async () => {
    httpMod.apiFetch
      .mockResolvedValueOnce(
        sseResponse(
          `data: ${JSON.stringify({
            type: 'error',
            error: 'No pude generar una respuesta en este intento. Reintenta.',
          })}\n\n`,
          DONE,
        ),
      )
      .mockResolvedValueOnce(sseResponse(contentChunk('ok'), DONE))
    const onFallback = vi.fn()

    const result = await streamChat(baseOpts({ onFallback }))

    expect(result.content).toBe('ok')
    expect(onFallback).toHaveBeenCalledWith('openai/gpt-oss-120b', 'qwen/qwen3.8-27b', 'error')
  })

  it('un chunk error del proveedor también dispara el fallback', async () => {
    httpMod.apiFetch
      .mockResolvedValueOnce(
        sseResponse(`data: ${JSON.stringify({ error: { message: 'falló el upstream' } })}\n\n`, DONE),
      )
      .mockResolvedValueOnce(sseResponse(contentChunk('recuperado'), DONE))
    const onFallback = vi.fn()

    const result = await streamChat(baseOpts({ onFallback }))

    expect(result.content).toBe('recuperado')
    expect(onFallback).toHaveBeenCalledWith('openai/gpt-oss-120b', 'qwen/qwen3.8-27b', 'error')
  })

  it('si todos fallan con evento de error propaga el último mensaje', async () => {
    httpMod.apiFetch.mockImplementation(async () =>
      sseResponse(`data: ${JSON.stringify({ type: 'error', error: 'caído' })}\n\n`, DONE),
    )

    await expect(streamChat(baseOpts())).rejects.toThrow('caído')
  })

  it('en un 429 con cuota avisa until y prueba el siguiente con reason quota', async () => {
    const until = '2026-12-29T00:00:00.000Z'
    httpMod.apiFetch
      .mockResolvedValueOnce(
        Response.json({ error: 'Cuota agotada', code: 'quota_daily', until }, { status: 429 }),
      )
      .mockResolvedValueOnce(sseResponse(contentChunk('desde el siguiente'), DONE))
    const onFallback = vi.fn()
    const onQuota = vi.fn()

    const result = await streamChat(baseOpts({ onFallback, onQuota }))

    expect(onQuota).toHaveBeenCalledWith(until)
    expect(onFallback).toHaveBeenCalledWith('openai/gpt-oss-120b', 'qwen/qwen3.8-27b', 'quota')
    expect(result.content).toBe('desde el siguiente')
  })
})
