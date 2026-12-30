/**
 * Auditoría ligera de herramientas sensibles (FASE 8).
 *
 * Escribe un log estructurado (una línea JSON vía `observability.logEvent`)
 * cada vez que se invoca una herramienta sensible. Los campos mínimos son
 * `tool_name`, `conversation_id`, `status` y `created_at`, para poder
 * correlacionar qué herramienta se intentó usar, en qué conversación y con qué
 * desenlace.
 *
 * Privacidad: NUNCA se registran argumentos ni resultados. Así no se cuelan
 * cuerpos de correo, tokens de confirmación, contenido de notas ni secretos.
 * El destino es el log del Worker (Cloudflare captura `console.*`), no una
 * tabla nueva: cero migraciones y cero dependencias de base de datos para
 * auditar incluso cuando la BD no está disponible.
 */
import { logEvent } from '@/app/lib/observability'
import { SAFE_MODE_BLOCKED_TOOLS } from '@/app/lib/tool-confirmation'

export type ToolAuditStatus =
  | 'ok'
  | 'error'
  | 'pending_confirmation'
  | 'blocked_safe_mode'

/**
 * Herramientas auditadas: las mismas que el modo seguro bloquea (`send_email`,
 * `save_note`, `open_app` y las escrituras de GitHub). Las mutaciones de
 * memoria/notas nube ya tienen su propio `ChangeLog` con reversión.
 */
const AUDITED_TOOLS = new Set<string>(SAFE_MODE_BLOCKED_TOOLS)

const MAX_CONVERSATION_ID = 128

export interface ToolAuditContext {
  conversationId?: unknown
  requestId?: string
}

export function isAuditedTool(toolName: string): boolean {
  return AUDITED_TOOLS.has(toolName)
}

/** Normaliza un id de conversación para el log (null si falta o no es texto). */
export function sanitizeConversationId(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  if (!trimmed) return null
  return trimmed.slice(0, MAX_CONVERSATION_ID)
}

/** Clasifica el JSON de `executeToolCall` sin exponer su contenido. */
export function statusFromToolResult(result: string): 'ok' | 'error' {
  try {
    const parsed = JSON.parse(result)
    if (
      parsed &&
      typeof parsed === 'object' &&
      'error' in parsed &&
      (parsed as { error?: unknown }).error
    ) {
      return 'error'
    }
  } catch {
    /* resultado no JSON: se considera éxito, igual que /api/tools/confirm */
  }
  return 'ok'
}

/**
 * Registra una invocación de herramienta sensible. Las herramientas no
 * auditadas se ignoran para no llenar el log con lecturas triviales.
 */
export function auditToolCall(
  toolName: string,
  status: ToolAuditStatus,
  context: ToolAuditContext = {},
): void {
  if (!isAuditedTool(toolName)) return
  const fields: Record<string, unknown> = {
    tool_name: toolName,
    conversation_id: sanitizeConversationId(context.conversationId),
    status,
    created_at: new Date().toISOString(),
  }
  if (context.requestId) fields.request_id = context.requestId
  const level =
    status === 'ok' || status === 'pending_confirmation' ? 'info' : 'warn'
  logEvent(level, 'tools.audit', fields)
}
