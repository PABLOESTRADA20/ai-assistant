/**
 * Cliente de chat con auto-cambio de modelo.
 *
 * Cuando un modelo se queda sin cuota (Groq: 200.000 tokens/día por modelo;
 * Workers AI: 10.000 neuronas/día), el servidor devuelve 429 con
 * `code: 'quota_daily'`. Antes eso se mostraba como error y el usuario tenía que
 * cambiar de modelo a mano. Ahora se reintenta la MISMA petición con el siguiente
 * modelo de la lista, de forma transparente, avisando con `onFallback`.
 *
 * El orden prioriza Groq (más cuota) y deja Workers AI al final: es gratis pero
 * solo tiene 10.000 neuronas/día y va sin herramientas.
 */
import { apiFetch } from '@/app/lib/http'
import { readSseLines, sseData, sseErrorMessage } from '@/app/lib/sse'
import type { ContextInfo, SourceRef, ToolInvocation } from '@/app/types'

export const MODEL_FALLBACK_ORDER = [
  'openai/gpt-oss-120b',
  'qwen/qwen3.8-27b',
  'openai/gpt-oss-20b',
  '@cf/mistralai/mistral-small-3.1-24b-instruct',
]

export interface StreamChatOptions {
  messages: { role: string; content: string }[]
  model: string
  conversationId?: string
  signal: AbortSignal
  onContent: (accumulated: string) => void
  onTool: (tool: ToolInvocation, all: ToolInvocation[]) => void
  /** Se llama cuando llegan las fuentes del cerebro usadas en este turno. */
  onSources?: (sources: SourceRef[]) => void
  /** Se llama cuando llega el indicador de contexto del turno (presupuesto/compactación). */
  onContext?: (context: ContextInfo) => void
  /** Se llama justo antes de reintentar con otro modelo. */
  onFallback?: (from: string, to: string, reason: string) => void
  /**
   * Se llama cuando el servidor comunica que la cuota diaria está agotada y
   * cuándo vuelve (ISO). El banner con cuenta regresiva se alimenta de esto.
   */
  onQuota?: (until: string) => void
}

export interface StreamChatResult {
  content: string
  tools: ToolInvocation[]
  /** Fuentes del cerebro (memoria/nota/vault/mensaje) usadas en la respuesta. */
  sources: SourceRef[]
  /** Indicador de contexto del turno, si el servidor lo emitió. */
  context?: ContextInfo
  /** Modelo que finalmente respondió (puede diferir del solicitado). */
  model: string
  /** Modelo original, si hubo auto-cambio. */
  switchedFrom?: string
}

/**
 * ¿Merece la pena reintentar con otro modelo?
 *
 * Solo con errores de cuota/rate-limit/infraestructura. Un 400 (petición
 * inválida) o un 401 no se arreglan cambiando de modelo.
 */
function isRetryable(status: number, code: string | undefined, message: string): boolean {
  if (status === 429 || status === 502 || status === 503) return true
  if (code === 'quota_daily' || code === 'rate_limit' || code === 'upstream_error') return true
  // Falta la API key de un proveedor: otro proveedor sí podría responder.
  if (/no configurada|not configured|binding AI/i.test(message)) return true
  // Red de seguridad: algunos errores de cuota llegan envueltos en un 500.
  if (/tokens per day|TPD|free-models-per-day|per day|daily limit|neurons|rate limit|rate_limit_exceeded|quota/i.test(message)) return true
  return false
}

export async function streamChat(opts: StreamChatOptions): Promise<StreamChatResult> {
  const chain = [opts.model, ...MODEL_FALLBACK_ORDER.filter((m) => m !== opts.model)]
  let lastError: Error | null = null

  for (let i = 0; i < chain.length; i++) {
    const candidate = chain[i]
    const res = await apiFetch('/api/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        messages: opts.messages,
        model: candidate,
        conversationId: opts.conversationId,
      }),
      signal: opts.signal,
    })

    if (!res.ok) {
      const payload = (await res.json().catch(() => ({}))) as {
        error?: unknown
        code?: unknown
        until?: unknown
      }
      const message = typeof payload.error === 'string' ? payload.error : `Error ${res.status}`
      const code = typeof payload.code === 'string' ? payload.code : undefined
      const until = typeof payload.until === 'string' ? payload.until : undefined
      if (until) opts.onQuota?.(until)
      const next = chain[i + 1]

      if (next && isRetryable(res.status, code, message)) {
        lastError = new Error(message)
        console.warn(
          `[chat] ${candidate} no disponible (${res.status}${code ? ` ${code}` : ''}): ${message}. Probando ${next}`,
        )
        opts.onFallback?.(
          candidate,
          next,
          code === 'quota_daily' || code === 'rate_limit' ? 'quota' : 'error',
        )
        continue
      }
      throw new Error(message)
    }

    const body = res.body
    let accumulated = ''
    let streamError = ''
    // Puede cambiar si el servidor avisa que cambió de modelo para usar tools.
    let servedModel = candidate
    const toolEvents: ToolInvocation[] = []
    const sourceEvents: SourceRef[] = []
    let contextEvent: ContextInfo | undefined

    if (body) {
      await readSseLines(body, (line) => {
        if (streamError) return
        const data = sseData(line)
        if (!data || data === '[DONE]') return
        let parsed: Record<string, any>
        try {
          parsed = JSON.parse(data)
        } catch {
          /* chunk malformado: se ignora */
          return
        }
        if (!parsed || typeof parsed !== 'object') return
        // Evento de error del servidor o del proveedor: no es éxito vacío.
        const eventError = sseErrorMessage(parsed)
        if (eventError) {
          streamError = eventError
          return
        }
        if (parsed.type === 'model_switch') {
          servedModel = typeof parsed.to === 'string' ? parsed.to : candidate
          const reason = typeof parsed.reason === 'string' ? parsed.reason : 'no_tools'
          if (typeof parsed.until === 'string') opts.onQuota?.(parsed.until)
          opts.onFallback?.(
            typeof parsed.from === 'string' ? parsed.from : candidate,
            servedModel,
            reason,
          )
          return
        }
        if (parsed.type === 'tool_call') {
          const requiresConfirmation = parsed.tool?.requires_confirmation === true
          const rawStatus = parsed.tool?.status
          const isPending = requiresConfirmation || rawStatus === 'pending_confirmation'
          const status: ToolInvocation['status'] = isPending
            ? 'pending_confirmation'
            : rawStatus === 'error'
              ? 'error'
              : 'done'
          const tool: ToolInvocation = {
            name: parsed.tool?.name || '',
            args: parsed.tool?.args || {},
            result: parsed.tool?.result,
            status,
            ...(isPending
              ? {
                  requires_confirmation: true,
                  ...(typeof parsed.tool?.confirmation_token === 'string'
                    ? { confirmation_token: parsed.tool.confirmation_token }
                    : {}),
                  ...(typeof parsed.tool?.summary === 'string'
                    ? { summary: parsed.tool.summary }
                    : {}),
                }
              : {}),
          }
          toolEvents.push(tool)
          opts.onTool(tool, toolEvents)
          return
        }
        if (parsed.type === 'sources') {
          const list = parsed.sources
          if (Array.isArray(list)) {
            sourceEvents.length = 0
            for (const s of list) {
              if (!s || typeof s.kind !== 'string' || typeof s.id !== 'string') continue
              sourceEvents.push({
                kind: ['memory', 'note', 'vault', 'message'].includes(s.kind)
                  ? s.kind
                  : 'message',
                id: s.id,
                title: typeof s.title === 'string' ? s.title : undefined,
                snippet: typeof s.snippet === 'string' ? s.snippet : undefined,
                score: typeof s.score === 'number' ? s.score : 0,
                source: typeof s.source === 'string' ? s.source : undefined,
              })
            }
            opts.onSources?.(sourceEvents)
          }
          return
        }
        if (parsed.type === 'context') {
          const c = parsed.context
          if (c && typeof c === 'object') {
            const ctx: ContextInfo = {
              budget: typeof c.budget === 'number' ? c.budget : 5000,
              promptTokens: typeof c.promptTokens === 'number' ? c.promptTokens : 0,
              summarizedCount: typeof c.summarizedCount === 'number' ? c.summarizedCount : 0,
              hasSummary: Boolean(c.hasSummary),
            }
            contextEvent = ctx
            opts.onContext?.(ctx)
          }
          return
        }
        if (parsed.content && typeof parsed.content === 'string') {
          accumulated += parsed.content
          opts.onContent(accumulated)
        }
      })
    }

    if (streamError) {
      lastError = new Error(streamError)
      const next = chain[i + 1]
      if (next && !opts.signal.aborted) {
        console.warn(`[chat] ${candidate} falló en el stream: ${streamError}. Probando ${next}`)
        opts.onFallback?.(candidate, next, 'error')
        continue
      }
      throw lastError
    }

    // Un stream cerrado sin texto no es una respuesta exitosa: se prueba el
    // siguiente modelo del chain o se propaga el error.
    if (!accumulated.trim()) {
      lastError = new Error('El modelo no devolvió texto.')
      const next = chain[i + 1]
      if (next && !opts.signal.aborted) {
        console.warn(`[chat] ${candidate} devolvió una respuesta vacía. Probando ${next}`)
        opts.onFallback?.(candidate, next, 'empty')
        continue
      }
      throw lastError
    }

    return {
      content: accumulated,
      tools: toolEvents,
      sources: sourceEvents,
      context: contextEvent,
      model: servedModel,
      switchedFrom: servedModel !== opts.model ? opts.model : undefined,
    }
  }

  throw lastError ?? new Error('Ningún modelo pudo responder. Inténtalo de nuevo en un momento.')
}
