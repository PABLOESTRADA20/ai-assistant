/**
 * Lectura de streams SSE (Server-Sent Events).
 *
 * El bucle exacto de lectura — `getReader()` + `TextDecoder` + `split('\n')`
 * con buffer — vivía duplicado en 6 sitios: aria-reply.ts, chat-client.ts,
 * workers-ai.ts y las 3 variantes de drenado en api/chat/route.ts. Acá queda
 * una sola implementación del bucle; cada sitio conserva su handler de líneas.
 */

/** Lee un stream en líneas (sin el `\n` final) y las pasa a `onLine`. */
export async function readSseLines(
  stream: ReadableStream<Uint8Array>,
  onLine: (line: string) => void,
): Promise<void> {
  const reader = stream.getReader()
  const decoder = new TextDecoder()
  let buffer = ''

  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    buffer += decoder.decode(value, { stream: true })
    const lines = buffer.split('\n')
    buffer = lines.pop() || ''
    for (const line of lines) onLine(line)
  }
  // Línea final sin `\n` (stream cortado a mitad): se procesa igual.
  if (buffer) onLine(buffer)
}

/** `"data: X"` → `"X"`, o `null` si la línea no es un evento data. */
export function sseData(line: string): string | null {
  if (!line.startsWith('data: ')) return null
  return line.slice(6)
}

export interface OpenAiDelta {
  content: string
  reasoning: string
  finishReason: string | null
  /** Mensaje de error si el chunk es `{"error": ...}` o un evento `error`. */
  error?: string
}

/**
 * Mensaje de error si el payload SSE es un error del proveedor (`{error: ...}`
 * o `{errors: [...]}`) o un evento `{type: 'error', ...}` de la ruta de chat.
 * Devuelve `''` si es un chunk normal.
 */
export function sseErrorMessage(parsed: unknown): string {
  if (!parsed || typeof parsed !== 'object') return ''
  const obj = parsed as Record<string, unknown>
  const err = obj.error
  if (typeof err === 'string' && err.trim()) return err.trim()
  if (err && typeof err === 'object') {
    const message = (err as { message?: unknown }).message
    if (typeof message === 'string' && message.trim()) return message.trim()
    try {
      return JSON.stringify(err)
    } catch {
      return 'Error en el stream de respuesta'
    }
  }
  if (Array.isArray(obj.errors) && obj.errors.length > 0) {
    const messages = obj.errors
      .map((e) => {
        if (typeof e === 'string') return e.trim()
        if (e && typeof e === 'object') {
          const message = (e as { message?: unknown }).message
          if (typeof message === 'string') return message.trim()
        }
        return ''
      })
      .filter(Boolean)
    if (messages.length > 0) return messages.join('; ')
    return 'Error en el stream de respuesta'
  }
  if (obj.type === 'error') {
    if (typeof obj.message === 'string' && obj.message.trim()) return obj.message.trim()
    return 'Error en el stream de respuesta'
  }
  return ''
}

/**
 * Extrae el delta de una línea `data:` en el formato OpenAI de streaming:
 * `choices[0].delta.content` / `.reasoning` y `choices[0].finish_reason`.
 * Los chunks de error se devuelven con `error` en vez de como contenido.
 * Líneas no-data, `[DONE]` o JSON inválido → `null`.
 */
export function openAiDelta(line: string): OpenAiDelta | null {
  const data = sseData(line)
  if (!data || data === '[DONE]') return null
  try {
    const parsed = JSON.parse(data)
    const error = sseErrorMessage(parsed)
    if (error) return { content: '', reasoning: '', finishReason: null, error }
    const choice = parsed.choices?.[0]
    const delta = choice?.delta ?? {}
    return {
      content: typeof delta.content === 'string' ? delta.content : '',
      reasoning: typeof delta.reasoning === 'string' ? delta.reasoning : '',
      finishReason: typeof choice.finish_reason === 'string' ? choice.finish_reason : null,
    }
  } catch {
    return null
  }
}