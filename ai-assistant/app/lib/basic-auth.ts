/**
 * Basic Auth propio para el Worker de ARIA.
 *
 * Por que existe: Cloudflare Access (Zero Trust) pide datos de pago aunque el
 * plan sea gratuito. Esta comprobacion vive en el Worker, no en Next, para que
 * cubra TODO lo que sirve `ai-assistant`: paginas, `/api/*`, SSE, archivos de
 * `public/` (incluido el ZIP de escritorio) y `/cyberpunk-bg`. `wrangler.jsonc`
 * usa `run_worker_first: true` para que los assets no se sirvan antes de pasar
 * por aqui.
 *
 * Usuario fijo `aria` (no es secreto) y una unica clave en el secret
 * `ARIA_BASIC_AUTH_PASSWORD`. Sin clave, el Worker falla cerrado con 503: nunca
 * queda abierto por olvidarse de configurarla.
 */

export const BASIC_AUTH_USER = 'aria'
export const BASIC_AUTH_PASSWORD_ENV = 'ARIA_BASIC_AUTH_PASSWORD'

export type BasicAuthOutcome = 'authorized' | 'unauthorized' | 'unconfigured'

const encoder = new TextEncoder()

function decodeBase64(value: string): Uint8Array | null {
  let binary: string
  try {
    binary = atob(value)
  } catch {
    return null
  }
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i)
  }
  return bytes
}

/**
 * Devuelve las credenciales decodificadas de una cabecera
 * `Authorization: Basic ...`, o `null` si el esquema o el base64 no son validos.
 */
export function parseBasicAuthorization(header: string | null | undefined): Uint8Array | null {
  if (!header) return null
  const match = /^Basic[ \t]+([A-Za-z0-9+/=]+)[ \t]*$/i.exec(header)
  if (!match) return null
  return decodeBase64(match[1])
}

async function sha256(bytes: Uint8Array): Promise<Uint8Array> {
  // Copia con un ArrayBuffer propio: Web Crypto no acepta ArrayBufferLike
  // (podria ser SharedArrayBuffer) y TypeScript lo exige en tipos recientes.
  const copy = new Uint8Array(bytes.byteLength)
  copy.set(bytes)
  const digest = await crypto.subtle.digest('SHA-256', copy.buffer)
  return new Uint8Array(digest)
}

function constantTimeEqual(a: Uint8Array, b: Uint8Array): boolean {
  let diff = a.length ^ b.length
  const length = Math.max(a.length, b.length)
  for (let i = 0; i < length; i++) {
    diff |= (a[i] ?? 0) ^ (b[i] ?? 0)
  }
  return diff === 0
}

/**
 * Comprueba la cabecera Basic contra la clave configurada.
 *
 * Compara hashes SHA-256 con tiempo constante para no filtrar la longitud ni
 * el contenido de la clave. Si la clave no esta configurada (o son solo
 * espacios), devuelve `unconfigured` para que el Worker falle cerrado.
 */
export async function verifyBasicAuth(
  header: string | null | undefined,
  password: string | null | undefined,
): Promise<BasicAuthOutcome> {
  if (typeof password !== 'string' || password.trim().length === 0) return 'unconfigured'

  const provided = parseBasicAuthorization(header)
  if (!provided) return 'unauthorized'

  const expected = encoder.encode(`${BASIC_AUTH_USER}:${password}`)
  const [expectedHash, providedHash] = await Promise.all([
    sha256(expected),
    sha256(provided),
  ])
  return constantTimeEqual(expectedHash, providedHash) ? 'authorized' : 'unauthorized'
}

export function basicAuthChallengeResponse(): Response {
  return new Response('Autenticación requerida\n', {
    status: 401,
    headers: {
      'Content-Type': 'text/plain; charset=utf-8',
      'WWW-Authenticate': 'Basic realm="ARIA", charset="UTF-8"',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  })
}

export function basicAuthUnconfiguredResponse(): Response {
  return new Response('Acceso no configurado\n', {
    status: 503,
    headers: {
      'Content-Type': 'text/plain; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  })
}

/**
 * Devuelve la respuesta de rechazo (401/503) o `null` si la peticion puede
 * seguir al Worker de OpenNext.
 */
export async function basicAuthGuard(
  request: Pick<Request, 'headers'>,
  password: string | null | undefined,
): Promise<Response | null> {
  const outcome = await verifyBasicAuth(request.headers.get('authorization'), password)
  if (outcome === 'unconfigured') return basicAuthUnconfiguredResponse()
  if (outcome === 'unauthorized') return basicAuthChallengeResponse()
  return null
}
