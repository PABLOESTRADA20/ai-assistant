import { afterEach, describe, expect, it, vi } from 'vitest'
import { normalizeToOpenAiSse } from '@/app/lib/workers-ai'

/**
 * Normalización del SSE de Workers AI al formato OpenAI que consume la ruta de
 * chat. Los errores del proveedor deben viajar como chunk de error y no
 * cerrarse como un stream exitoso vacío.
 */
function sourceOf(...chunks: string[]): ReadableStream<Uint8Array> {
  const enc = new TextEncoder()
  return new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(enc.encode(chunk))
      controller.close()
    },
  })
}

async function normalize(...chunks: string[]): Promise<string> {
  return new Response(normalizeToOpenAiSse(sourceOf(...chunks))).text()
}

function payloads(sse: string): Record<string, unknown>[] {
  return sse
    .split('\n')
    .filter((line) => line.startsWith('data: ') && line !== 'data: [DONE]')
    .map((line) => JSON.parse(line.slice(6)) as Record<string, unknown>)
}

function contentOf(sse: string): string {
  return payloads(sse)
    .map((p) => (p.choices as { delta?: { content?: string } }[] | undefined)?.[0]?.delta?.content)
    .filter((text): text is string => typeof text === 'string')
    .join('')
}

function errorsOf(sse: string): string[] {
  return payloads(sse)
    .map((p) => (typeof p.error === 'string' ? p.error : ''))
    .filter(Boolean)
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe('normalizeToOpenAiSse', () => {
  it('convierte respuestas de Workers AI y de OpenAI al mismo SSE', async () => {
    const sse = await normalize(
      'data: {"response":"Hola "}\n\n',
      'data: {"choices":[{"delta":{"content":"mundo"}}]}\n\n',
      'data: [DONE]\n\n',
    )

    expect(contentOf(sse)).toBe('Hola mundo')
    expect(sse).toContain('data: [DONE]\n\n')
  })

  it('descarta el bloque de razonamiento antes del texto visible', async () => {
    const lt = String.fromCharCode(60)
    const gt = String.fromCharCode(62)
    const think = `${lt}think${gt}oculto${lt}/think${gt}visible`

    const sse = await normalize(`data: ${JSON.stringify({ response: think })}\n\n`)

    expect(contentOf(sse)).toBe('visible')
  })

  it('propaga un chunk de error del proveedor antes de [DONE]', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})

    const sse = await normalize(
      'data: {"response":"parcial"}\n\n',
      'data: {"error":{"message":"cuota agotada"}}\n\n',
    )

    expect(errorsOf(sse)).toEqual(['cuota agotada'])
    expect(sse.trimEnd().endsWith('data: [DONE]')).toBe(true)
  })

  it('propaga listas de errores del proveedor', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})

    const sse = await normalize('data: {"errors":[{"message":"upstream caído"}]}\n\n')

    expect(errorsOf(sse)).toEqual(['upstream caído'])
    expect(sse).toContain('data: [DONE]\n\n')
  })
})
