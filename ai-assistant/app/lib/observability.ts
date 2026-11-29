/**
 * Observabilidad mínima para la FASE 8.
 *
 * Cloudflare Workers ya captura `console.*`, pero un log suelto no sirve para
 * seguir una petición: hay que poder correlacionar el chat, la herramienta que
 * falló y el tiempo que tardó. Este módulo centraliza ese formato y, sobre
 * todo, **redacta** cualquier campo que parezca un secreto antes de escribirlo.
 *
 * No es un SDK de trazas: no añade dependencias ni buffers en memoria. Es una
 * función pura de formato + un helper de tiempo, fácil de testear y de usar en
 * cualquier ruta (chat, WhatsApp, cron).
 */

export type LogLevel = 'info' | 'warn' | 'error'
export type LogFields = Record<string, unknown>

const REDACTED = '[redacted]'
const SECRET_KEY =
  /(authorization|cookie|token|secret|password|passwd|api[_-]?key|client[_-]?secret|private[_-]?key)/i

function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message
  return String(error)
}

/**
 * Copia un valor quitando las claves sensibles. Se corta a cierta profundidad
 * para que un objeto enorme o circular no tumbe el propio log.
 */
export function redact(value: unknown, depth = 0, seen = new WeakSet<object>()): unknown {
  if (depth > 4) return '[truncated]'
  if (value instanceof Date) return value.toISOString()
  if (value instanceof Error) return { name: value.name, message: value.message }
  if (Array.isArray(value)) return value.map((item) => redact(item, depth + 1, seen))
  if (value && typeof value === 'object') {
    if (seen.has(value)) return '[circular]'
    seen.add(value)
    try {
      const out: Record<string, unknown> = {}
      for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
        out[key] = SECRET_KEY.test(key) ? REDACTED : redact(item, depth + 1, seen)
      }
      return out
    } finally {
      // Solo se considera circular si el objeto está en la rama actual; dos
      // referencias hermanas al mismo objeto deben poder serializarse.
      seen.delete(value)
    }
  }
  return value
}

/** ID corto y aleatorio para correlacionar todos los logs de una petición. */
export function newRequestId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID()
  }
  return `req_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`
}

/**
 * Escribe una línea JSON. Se usa `console.info/warn/error` para que Cloudflare
 * la clasifique por nivel; el objeto va como string para que no lo parta el
 * formateador del runtime.
 */
export function logEvent(level: LogLevel, event: string, fields: LogFields = {}): void {
  const safe = redact(fields) as LogFields
  const line = JSON.stringify(
    {
      ...safe,
      time: new Date().toISOString(),
      level,
      event,
    },
    (_key, value) => (typeof value === 'bigint' ? value.toString() : value),
  )
  if (level === 'error') console.error(line)
  else if (level === 'warn') console.warn(line)
  else console.info(line)
}

export function logInfo(event: string, fields?: LogFields): void {
  logEvent('info', event, fields)
}

export function logWarn(event: string, fields?: LogFields): void {
  logEvent('warn', event, fields)
}

export function logError(event: string, fields?: LogFields): void {
  logEvent('error', event, fields)
}

/**
 * Ejecuta una operación y registra duración y resultado. Si falla, vuelve a
 * lanzar el error: el log no sustituye el manejo de errores de la ruta.
 */
export async function timed<T>(
  event: string,
  fn: () => Promise<T>,
  fields: LogFields = {},
): Promise<T> {
  const started = Date.now()
  try {
    const result = await fn()
    logInfo(event, { ...fields, ok: true, durationMs: Date.now() - started })
    return result
  } catch (error) {
    logError(event, {
      ...fields,
      ok: false,
      durationMs: Date.now() - started,
      error: errorMessage(error),
    })
    throw error
  }
}
