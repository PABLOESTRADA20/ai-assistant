'use strict'

/**
 * Cabeceras de seguridad compartidas por Next (`next.config.js`) y por las
 * respuestas de rechazo del Worker (`app/lib/basic-auth.ts`).
 *
 * La CSP es deliberadamente pragmática, no un nonce estricto: Next inyecta
 * scripts y estilos inline (hidratación, `next/script` y el aviso de arranque
 * de `app/layout.tsx`) que un `script-src` sin `'unsafe-inline'` bloquearía.
 * Aun así se prohíben plugins (`object-src 'none'`), se fija `base-uri` y
 * `form-action` al propio origen, se impide el framing (`frame-ancestors
 * 'none'`) y se limita qué orígenes externos pueden cargar scripts, estilos,
 * fuentes y conexiones. En producción no se permite `'unsafe-eval'`.
 */

const BASE_SECURITY_HEADERS = Object.freeze({
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'X-Frame-Options': 'DENY',
  // La app graba audio (dictado) en su propio origen: el micrófono debe seguir
  // permitido para 'self'. Cámara y geolocalización no se usan.
  'Permissions-Policy': 'camera=(), geolocation=(), microphone=(self)',
})

/** Loopback del agente local; nunca se abre `connect-src` a orígenes remotos. */
const LOCAL_AGENT_CONNECT_SOURCES = [
  'http://127.0.0.1:*',
  'http://localhost:*',
]

/**
 * Construye la CSP. `extraScriptSources` existe solo para las páginas HTML
 * heredadas de `public/` (el fondo 3D del WebView móvil y la demo del Countach),
 * que cargan three.js/Tailwind desde CDN; nunca se añaden a la app principal.
 *
 * @param {{
 *   dev?: boolean,
 *   extraScriptSources?: string[],
 *   extraConnectSources?: string[],
 * }} [options]
 * @returns {string}
 */
function buildContentSecurityPolicy(options = {}) {
  const {
    dev = false,
    extraScriptSources = [],
    extraConnectSources = [],
  } = options

  const scriptSources = ["'self'", "'unsafe-inline'", ...extraScriptSources]
  const connectSources = [
    "'self'",
    ...LOCAL_AGENT_CONNECT_SOURCES,
    ...extraConnectSources,
  ]
  if (dev) {
    // Next dev usa eval para el HMR/overlay y un WebSocket para recargar.
    scriptSources.push("'unsafe-eval'")
    connectSources.push('ws://localhost:*', 'ws://127.0.0.1:*')
  }

  const directives = [
    "default-src 'self'",
    `script-src ${scriptSources.join(' ')}`,
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src 'self' https://fonts.gstatic.com data:",
    // Los mensajes Markdown pueden incluir imágenes https (p. ej. capturas).
    "img-src 'self' data: blob: https:",
    "media-src 'self' blob:",
    `connect-src ${connectSources.join(' ')}`,
    "worker-src 'self'",
    "manifest-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ]
  return directives.join('; ')
}

/**
 * Lista lista para `headers()` de Next o para `new Headers(...)`.
 *
 * @param {{
 *   dev?: boolean,
 *   extraScriptSources?: string[],
 *   extraConnectSources?: string[],
 * }} [options]
 * @returns {Array<{ key: string, value: string }>}
 */
function buildSecurityHeaders(options = {}) {
  return [
    ...Object.entries(BASE_SECURITY_HEADERS).map(([key, value]) => ({
      key,
      value,
    })),
    {
      key: 'Content-Security-Policy',
      value: buildContentSecurityPolicy(options),
    },
  ]
}

module.exports = {
  BASE_SECURITY_HEADERS,
  LOCAL_AGENT_CONNECT_SOURCES,
  buildContentSecurityPolicy,
  buildSecurityHeaders,
}
