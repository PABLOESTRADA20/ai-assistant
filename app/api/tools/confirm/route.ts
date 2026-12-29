import { jsonError, jsonInvalid, readJson, withRoute } from '@/app/lib/api'
import { rateLimit } from '@/app/lib/rate-limit'
import { logInfo, logWarn, newRequestId } from '@/app/lib/observability'
import {
  describeToolCall,
  isBlockedInSafeMode,
  isConfirmableTool,
  safeModeMessage,
  verifyConfirmationToken,
} from '@/app/lib/tool-confirmation'
import { executeToolCall } from '@/app/lib/tools'
import { auditToolCall, sanitizeConversationId } from '@/app/lib/tool-audit'

/**
 * Ejecuta una herramienta sensible SOLO tras la confirmación humana (FASE 4).
 *
 * El cliente envía `{ name, args, token }` con el token que emitió el servidor
 * al devolver `pending_confirmation` en el chat. El token es HMAC-SHA256, liga
 * herramienta + argumentos exactos y caduca; se consume una sola vez. Sin un
 * token válido esta ruta no ejecuta nada, así que el modelo no puede saltarse
 * la confirmación aunque llame a la herramienta.
 */
export const POST = withRoute(async (req: Request) => {
  const requestId = newRequestId()
  const limited = await rateLimit(req, 'CHAT_RATE_LIMITER')
  if (limited) return limited

  const body = await readJson<{
    name?: unknown
    args?: unknown
    token?: unknown
    conversationId?: unknown
  }>(req)
  if (!body) return jsonInvalid()

  const { name, args, token } = body
  const conversationId = sanitizeConversationId(body.conversationId)
  if (
    typeof name !== 'string' ||
    typeof token !== 'string' ||
    !args ||
    typeof args !== 'object' ||
    Array.isArray(args)
  ) {
    return Response.json({ error: 'Petición de confirmación inválida' }, { status: 400 })
  }

  if (!isConfirmableTool(name)) {
    return Response.json(
      { error: `La herramienta ${name} no requiere confirmación` },
      { status: 400 },
    )
  }

  if (isBlockedInSafeMode(name)) {
    auditToolCall(name, 'blocked_safe_mode', { conversationId, requestId })
    logWarn('tools.confirm_blocked', { requestId, tool: name, reason: 'safe_mode' })
    return Response.json({ error: safeModeMessage(name) }, { status: 403 })
  }

  const toolArgs = args as Record<string, unknown>
  const verified = await verifyConfirmationToken(token, name, toolArgs)
  if (!verified.ok) {
    logWarn('tools.confirm_rejected', { requestId, tool: name, reason: verified.reason })
    return Response.json({ error: verified.reason }, { status: 403 })
  }

  try {
    const result = await executeToolCall(
      {
        id: `confirm-${requestId}`,
        type: 'function',
        function: { name, arguments: JSON.stringify(toolArgs) },
      },
      { confirmed: true, conversationId, requestId },
    )
    let ok = true
    try {
      const parsed = JSON.parse(result)
      if (parsed && typeof parsed === 'object' && 'error' in parsed && parsed.error) ok = false
    } catch {
      /* resultado no JSON: se considera éxito */
    }
    logInfo('tools.confirm', {
      requestId,
      tool: name,
      summary: describeToolCall(name, toolArgs),
      ok,
    })
    return Response.json({ ok, result })
  } catch (err) {
    return jsonError(err)
  }
})
