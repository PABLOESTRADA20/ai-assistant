/**
 * Confirmación humana de herramientas sensibles y modo seguro (FASE 4).
 *
 * Dos ideas separadas que viven aquí para compartirlas entre servidor, ruta de
 * confirmación y tests (todo Web Crypto, sin imports de Node: es seguro en el
 * Worker):
 *
 * 1. **Confirmación explícita**: `send_email` y las escrituras de GitHub nunca
 *    se ejecutan dentro del bucle de tool-calling. `executeToolCall` devuelve un
 *    resultado `pending_confirmation` con un token firmado (HMAC-SHA256) que
 *    liga herramienta + argumentos + caducidad. Solo `/api/tools/confirm`
 *    verifica ese token (lo emitió el servidor para ESA llamada exacta) y llama
 *    a `executeToolCall(..., { confirmed: true })`. El modelo no puede
 *    ejecutar la acción por su cuenta aunque insista.
 *    `save_note` solo pide confirmación cuando va a sobrescribir una nota que ya
 *    existe (detectado en `tools.ts`).
 *
 * 2. **Modo seguro** (`ARIA_SAFE_MODE=1`): desactiva por completo las
 *    herramientas que escriben o ejecutan (`send_email`, escrituras GitHub,
 *    `save_note`, `open_app`). Se filtran de los esquemas ofrecidos y además se
 *    bloquean en `executeToolCall`, para que ni siquiera una llamada directa
 *    del modelo pueda saltárselo.
 */

export const ALWAYS_CONFIRM_TOOLS = [
  'send_email',
  'github_create_pull_request',
  'github_apply_patch',
  'github_delete_file',
  'github_merge_pull_request',
] as const

export const CONFIRMABLE_TOOLS = [...ALWAYS_CONFIRM_TOOLS, 'save_note'] as const

export const SAFE_MODE_BLOCKED_TOOLS = [...CONFIRMABLE_TOOLS, 'open_app'] as const

const alwaysConfirmSet = new Set<string>(ALWAYS_CONFIRM_TOOLS)
const confirmableSet = new Set<string>(CONFIRMABLE_TOOLS)
const blockedSet = new Set<string>(SAFE_MODE_BLOCKED_TOOLS)

/** Vigencia de un token de confirmación: el usuario confirma en la UI en segundos. */
export const CONFIRMATION_TTL_MS = 2 * 60 * 1000

const encoder = new TextEncoder()

const SAFE_MODE_TRUE = new Set(['1', 'true', 'yes', 'on'])

export function isSafeModeEnabled(): boolean {
  const raw = (process.env.ARIA_SAFE_MODE ?? '').trim().toLowerCase()
  return SAFE_MODE_TRUE.has(raw)
}

export function isBlockedInSafeMode(toolName: string): boolean {
  return isSafeModeEnabled() && blockedSet.has(toolName)
}

export function isAlwaysConfirmTool(toolName: string): boolean {
  return alwaysConfirmSet.has(toolName)
}

export function isConfirmableTool(toolName: string): boolean {
  return confirmableSet.has(toolName)
}

export function safeModeMessage(toolName: string): string {
  return (
    `Modo seguro activo (ARIA_SAFE_MODE=1): la herramienta ${toolName} está ` +
    'deshabilitada y la acción no se ejecutó.'
  )
}

/** Descripción breve (en español) de la acción que el usuario va a confirmar. */
export function describeToolCall(toolName: string, args: Record<string, unknown>): string {
  const str = (key: string): string => (typeof args[key] === 'string' ? (args[key] as string) : '')
  switch (toolName) {
    case 'send_email':
      return `Enviar correo a ${str('to') || '(sin destinatario)'} — Asunto: ${str('subject') || '(sin asunto)'}`
    case 'save_note':
      return `Sobrescribir la nota ${str('path') || '(ruta desconocida)'} del vault`
    case 'github_create_pull_request':
      return `Crear pull request en ${str('repo') || '(repo desconocido)'}: ${str('title') || '(sin título)'}`
    case 'github_apply_patch':
      return `Aplicar parche en ${str('repo') || '(repo desconocido)'}: ${str('title') || '(sin título)'}`
    case 'github_delete_file':
      return `Borrar archivos en ${str('repo') || '(repo desconocido)'}: ${str('title') || '(sin título)'}`
    case 'github_merge_pull_request': {
      const pr = args.pr !== undefined ? ` #${String(args.pr)}` : ''
      const branch = str('branch') ? ` (${str('branch')})` : ''
      return `Fusionar pull request en ${str('repo') || '(repo desconocido)'}${pr}${branch}`
    }
    default:
      return `Ejecutar ${toolName}`
  }
}

/* ----------------------------- tokens HMAC ------------------------------ */

function getConfirmSecret(): string {
  const configured =
    (process.env.ARIA_CONFIRM_SECRET ?? '').trim() ||
    (process.env.ARIA_BASIC_AUTH_PASSWORD ?? '').trim()
  if (configured) return configured
  // Sin secreto configurado (p. ej. `next dev`): clave efímera del proceso.
  // Va en globalThis para que las distintas rutas (chat y confirm) compartan
  // la MISMA clave aunque cada bundle tenga su propia copia del módulo.
  const holder = globalThis as typeof globalThis & { __ariaConfirmEphemeral?: string }
  if (!holder.__ariaConfirmEphemeral) {
    holder.__ariaConfirmEphemeral =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : Math.random().toString(36).slice(2)
  }
  return holder.__ariaConfirmEphemeral
}

function toBase64Url(bytes: Uint8Array): string {
  let binary = ''
  for (const b of bytes) binary += String.fromCharCode(b)
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

function fromBase64Url(value: string): Uint8Array {
  const b64 = value.replace(/-/g, '+').replace(/_/g, '/')
  const pad = b64.length % 4 === 0 ? '' : '='.repeat(4 - (b64.length % 4))
  const binary = atob(b64 + pad)
  const out = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i)
  return out
}

/** JSON estable (claves ordenadas) para que el hash no dependa del orden. */
function stableStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null'
  if (Array.isArray(value)) {
    return `[${value.map((v) => stableStringify(v === undefined ? null : v)).join(',')}]`
  }
  const obj = value as Record<string, unknown>
  const keys = Object.keys(obj)
    .filter((k) => obj[k] !== undefined)
    .sort()
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableStringify(obj[k])}`).join(',')}}`
}

async function hashArgs(args: Record<string, unknown>): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', encoder.encode(stableStringify(args)))
  return toBase64Url(new Uint8Array(digest))
}

async function hmac(payload: string, secret: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  )
  const sig = await crypto.subtle.sign('HMAC', key, encoder.encode(payload))
  return toBase64Url(new Uint8Array(sig))
}

function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return diff === 0
}

interface ConfirmationPayload {
  v: 1
  tool: string
  argsHash: string
  exp: number
  nonce: string
}

/** Nonces ya usados (mejor esfuerzo en memoria del isolate + caducidad corta). */
const usedNonces = new Map<string, number>()

function pruneUsedNonces(now: number): void {
  for (const [nonce, exp] of usedNonces) {
    if (exp < now) usedNonces.delete(nonce)
  }
}

export async function createConfirmationToken(
  toolName: string,
  args: Record<string, unknown>,
  ttlMs = CONFIRMATION_TTL_MS,
): Promise<string> {
  const nonce =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2)}`
  const payload: ConfirmationPayload = {
    v: 1,
    tool: toolName,
    argsHash: await hashArgs(args),
    exp: Date.now() + ttlMs,
    nonce,
  }
  const payloadB64 = toBase64Url(encoder.encode(JSON.stringify(payload)))
  const signature = await hmac(payloadB64, getConfirmSecret())
  return `${payloadB64}.${signature}`
}

export type ConfirmationVerification =
  | { ok: true }
  | { ok: false; reason: string }

export async function verifyConfirmationToken(
  token: string,
  toolName: string,
  args: Record<string, unknown>,
): Promise<ConfirmationVerification> {
  if (typeof token !== 'string' || !token) {
    return { ok: false, reason: 'Falta el token de confirmación.' }
  }
  const parts = token.split('.')
  if (parts.length !== 2 || !parts[0] || !parts[1]) {
    return { ok: false, reason: 'Token de confirmación inválido.' }
  }
  const [payloadB64, signature] = parts
  const expected = await hmac(payloadB64, getConfirmSecret())
  if (!safeEqual(signature, expected)) {
    return { ok: false, reason: 'Token de confirmación inválido.' }
  }

  let payload: ConfirmationPayload
  try {
    const decoded = new TextDecoder().decode(fromBase64Url(payloadB64))
    payload = JSON.parse(decoded) as ConfirmationPayload
  } catch {
    return { ok: false, reason: 'Token de confirmación inválido.' }
  }
  if (
    !payload ||
    payload.v !== 1 ||
    typeof payload.tool !== 'string' ||
    typeof payload.argsHash !== 'string' ||
    typeof payload.exp !== 'number' ||
    typeof payload.nonce !== 'string'
  ) {
    return { ok: false, reason: 'Token de confirmación inválido.' }
  }

  const now = Date.now()
  pruneUsedNonces(now)
  if (now > payload.exp) {
    return { ok: false, reason: 'La confirmación expiró. Vuelve a pedir la acción.' }
  }
  if (payload.tool !== toolName) {
    return { ok: false, reason: 'La confirmación no corresponde a esta herramienta.' }
  }
  const argsHash = await hashArgs(args)
  if (argsHash !== payload.argsHash) {
    return { ok: false, reason: 'Los argumentos cambiaron respecto a lo que confirmaste.' }
  }
  if (usedNonces.has(payload.nonce)) {
    return { ok: false, reason: 'Esta confirmación ya se usó.' }
  }
  usedNonces.set(payload.nonce, payload.exp)
  return { ok: true }
}
