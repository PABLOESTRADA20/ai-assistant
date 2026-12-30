/**
 * Respuesta de ARIA sin streaming, para canales de texto (correo).
 *
 * El chat web necesita SSE porque el usuario ve la respuesta escribirse. El
 * correo, en cambio, necesita un único bloque de texto final. En vez de
 * duplicar la lógica del cerebro, esta función reutiliza `buildAriaContext` (el
 * mismo prompt + memoria que el chat) y `callGroqWithTools` (el mismo bucle de
 * herramientas), y se limita a drenar el stream a un string.
 */
import { openAiDelta, readSseLines } from '@/app/lib/sse'
import {
  buildAuditFallbackReply,
  buildToolRetryDigest,
  callGroqWithTools,
  groqFetch,
  TOOL_DEFINITIONS,
  type ToolCallRecord,
} from '@/app/lib/tools'
import { SAFE_MODE_BLOCKED_TOOLS } from '@/app/lib/tool-confirmation'
import {
  buildAriaContext,
  rememberTurn,
  DEFAULT_MODEL,
  CHEAP_MODEL,
  MODEL_CONFIG,
  type ChatMessage,
} from '@/app/lib/aria-core'
import {
  providerForModel,
  groqChatModels,
  WORKERS_AI,
  RESERVE_MODEL,
  type Provider,
} from '@/app/lib/providers'
import {
  chargeFallback,
  fallbackBudgetLeft,
  firstAvailableGroqModel,
  modelQuotaUntil,
} from '@/app/lib/quota'
import { workersAiChatStream } from '@/app/lib/workers-ai'

export interface TextReplyOptions {
  apiKey: string
  messages: ChatMessage[]
  model?: string
  conversationId?: string | null
  /**
   * Herramientas permitidas en este canal. Sin especificar, todas las que no
   * requieren confirmación interactiva (correo y escrituras quedan fuera: este
   * canal no tiene modal donde el usuario pueda aprobarlas).
   */
  allowedTools?: string[]
  forceSearch?: boolean
}

export interface TextReplyResult {
  text: string
  toolCalls: ToolCallRecord[]
  error?: string
}

async function drainToText(stream: ReadableStream): Promise<string> {
  let text = ''
  await readSseLines(stream as ReadableStream<Uint8Array>, (line) => {
    const delta = openAiDelta(line)
    if (!delta) return
    if (delta.error) throw new Error(delta.error)
    if (delta.content) text += delta.content
  })
  return text.trim()
}

export async function generateTextReply(opts: TextReplyOptions): Promise<TextReplyResult> {
  const { apiKey, messages, model = DEFAULT_MODEL, conversationId, allowedTools } = opts
  // Canales sin UI (correo): nunca se ofrecen herramientas que exigen
  // confirmación humana ni `open_app`, que necesita el agente del navegador.
  const blockedInTextChannel = new Set<string>(SAFE_MODE_BLOCKED_TOOLS)
  const channelTools = (
    allowedTools ?? TOOL_DEFINITIONS.map((t) => t.function.name)
  ).filter((name) => !blockedInTextChannel.has(name))

  // --- Modo reserva (el mismo del chat web, pero sin chain del cliente) -----
  // Este canal no tiene el auto-cambio de modelo de la web, así que acá se
  // resuelve la cuota una sola vez: si el modelo pedido está agotado se pasa a
  // otro de Groq con cuota; si no queda ninguno, a Workers AI (sin
  // herramientas) en este mismo turno.
  let current = model
  let provider: Provider = providerForModel(current)
  let reserveMode = false
  if (provider.id === 'groq') {
    const until = await modelQuotaUntil(current)
    if (until) {
      const alt = await firstAvailableGroqModel(groqChatModels())
      if (alt) {
        console.warn(`[aria-reply] ${current} sin cuota; respondo con ${alt}`)
        current = alt
      } else if (await fallbackBudgetLeft()) {
        console.warn('[aria-reply] Groq completo: modo reserva con Workers AI')
        current = RESERVE_MODEL
        provider = WORKERS_AI
        reserveMode = true
      } else {
        return {
          text: '',
          toolCalls: [],
          error:
            'Se agotó la cuota diaria de Groq y la reserva de Workers AI. Se recupera a medianoche UTC.',
        }
      }
    }
  }

  const config = MODEL_CONFIG[current] || { max_tokens: 8192, temperature: 0.6 }
  const { allMessages, injectedMemoryIds, lastUserMsg } = await buildAriaContext(
    messages,
    conversationId,
  )

  // Memoria del turno y refuerzo, igual que en el chat web. Sin cuota de Groq
  // se pasa clave vacía: `rememberTurn` usa la heurística local en vez de
  // gastar un 429, y la memoria de trabajo sigue funcionando.
  const { registerBackground } = await import('@/app/lib/background')
  const groqQuotaLeft = Boolean(apiKey) && !(await modelQuotaUntil(CHEAP_MODEL))
  if (lastUserMsg?.content) {
    await registerBackground(
      rememberTurn(groqQuotaLeft ? apiKey : '', lastUserMsg.content, conversationId),
    )
  }
  if (injectedMemoryIds.length > 0) {
    const { reinforceMemories } = await import('@/app/lib/memory')
    await registerBackground(reinforceMemories(injectedMemoryIds))
  }

  // Reserva: Workers AI va por stream directo y sin herramientas.
  if (reserveMode) {
    const NO_TOOLS_NOTICE =
      'AVISO: en esta respuesta no tenes herramientas disponibles y estás en ' +
      'modo reserva porque Groq se quedó sin cuota diaria. Responde con lo que ' +
      'sepas; si la pregunta requiere información actual, dilo con claridad.'
    try {
      const withNotice = allMessages.some((m) => m.content === NO_TOOLS_NOTICE)
        ? allMessages
        : [...allMessages, { role: 'system' as const, content: NO_TOOLS_NOTICE }]
      const stream = await workersAiChatStream(
        current,
        withNotice,
        config.max_tokens,
        config.temperature,
      )
      const text = await drainToText(stream)
      // Contabilizar el turno en el presupuesto de la reserva.
      await chargeFallback(JSON.stringify(allMessages).length, text.length)
      if (!text) {
        return {
          text: '',
          toolCalls: [],
          error: 'No pude generar una respuesta en este intento. Reintenta.',
        }
      }
      return { text, toolCalls: [] }
    } catch (err) {
      return { text: '', toolCalls: [], error: String(err) }
    }
  }

  try {
    const { stream, toolCalls } = await callGroqWithTools(
      apiKey,
      allMessages,
      current,
      config.max_tokens,
      config.temperature,
      opts.forceSearch ?? false,
      channelTools,
      undefined,
      { conversationId },
    )

    let text = await drainToText(stream)

    // Mismo problema medido en el chat web: el modelo consume las rondas de
    // herramientas y cierra el stream sin texto. Se le repregunta con lo reunido.
    if (!text && toolCalls.length > 0) {
      const digest = buildToolRetryDigest(toolCalls)
      const retry = await groqFetch(apiKey, {
        model: current,
        messages: [
          ...allMessages,
          {
            role: 'user',
            content:
              'AVISO: las herramientas ya se usaron. No pidas mas. Responde ahora ' +
              `en texto plano al usuario con lo que tengas.\n\nResultados:\n${digest}`,
          },
        ],
        stream: true,
        max_tokens: config.max_tokens,
        temperature: config.temperature,
      })
      if (retry.ok && retry.body) text = await drainToText(retry.body)
    }

    if (!text) {
      const fallback = buildAuditFallbackReply(toolCalls)
      if (fallback) return { text: fallback, toolCalls }
      return {
        text: '',
        toolCalls,
        error: 'No pude generar una respuesta en este intento. Reintenta.',
      }
    }
    return { text, toolCalls }
  } catch (err) {
    const detail = String(err instanceof Error ? err.message : err)
    // Un rate limit no se arregla reintentando sin herramientas.
    if (/rate limit|rate_limit_exceeded|429/i.test(detail)) {
      return { text: '', toolCalls: [], error: detail }
    }

    // Fallback sin herramientas (p. ej. el modelo no admite tool calling).
    try {
      const res = await groqFetch(apiKey, {
        model: current,
        messages: allMessages,
        stream: true,
        max_tokens: config.max_tokens,
        temperature: config.temperature,
      })
      if (!res.ok || !res.body) {
        return { text: '', toolCalls: [], error: `Groq ${res.status}` }
      }
      const fallbackText = await drainToText(res.body)
      if (!fallbackText) {
        return {
          text: '',
          toolCalls: [],
          error: 'No pude generar una respuesta en este intento. Reintenta.',
        }
      }
      return { text: fallbackText, toolCalls: [] }
    } catch (err2) {
      return { text: '', toolCalls: [], error: String(err2) }
    }
  }
}
