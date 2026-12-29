/**
 * Manejador HTTP del agente local, separado del arranque del servidor para
 * poder probarlo sin abrir puertos ni tocar disco.
 *
 * Reglas de seguridad (FASE 5):
 *  - `Origin` obligatorio y validado fail-closed en TODAS las rutas (incluido
 *    el preflight). Sin `Origin` o con uno no permitido → 403 y sin cabeceras
 *    CORS, así que una web cualquiera no puede ni sondear el agente.
 *  - `/open` y `/apps` exigen `X-ARIA-Token` (comparación en tiempo constante).
 *    Si no hay token cargado, todo queda bloqueado (fail-closed).
 *  - `/health` solo dice si el agente está vivo y si exige token.
 */
import {
  APP_ALIASES,
  isOriginAllowed,
  tokenMatches,
  validateOpenRequest,
} from './target-policy.mjs'

function corsHeaders(origin, extraOrigins) {
  const headers = {
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, X-ARIA-Token',
    'Access-Control-Max-Age': '600',
    Vary: 'Origin',
  }
  if (isOriginAllowed(origin, extraOrigins)) {
    headers['Access-Control-Allow-Origin'] = origin
  }
  return headers
}

function send(res, status, payload, origin, extraOrigins) {
  const body = JSON.stringify(payload)
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
    ...corsHeaders(origin, extraOrigins),
  })
  res.end(body)
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = ''
    req.setEncoding?.('utf8')
    req.on('data', (chunk) => {
      data += chunk
      if (data.length > 64 * 1024) {
        reject(new Error('Body demasiado grande'))
        req.destroy()
      }
    })
    req.on('end', () => resolve(data))
    req.on('error', reject)
  })
}

/**
 * Crea el handler `(req, res)` del agente local.
 *
 * @param {{
 *   token?: string
 *   allowAny?: boolean
 *   extraOrigins?: string[]
 *   platform?: string
 *   launch: (target: string, args?: string) => void
 *   log?: (message: string) => void
 * }} options
 */
export function createAgentHandler(options = {}) {
  const {
    token = '',
    allowAny = false,
    extraOrigins = [],
    platform = process.platform,
    launch,
    log = () => {},
  } = options

  if (typeof launch !== 'function') {
    throw new TypeError('createAgentHandler requiere una función launch')
  }

  const tokenRequired = Boolean(token)
  const isAuthorized = (req) =>
    tokenRequired && tokenMatches(req.headers['x-aria-token'], token)

  return async function handleRequest(req, res) {
    const origin = req.headers.origin
    const url = new URL(req.url || '/', 'http://127.0.0.1')

    // Fail-closed: sin Origin permitido no se atiende nada (ni OPTIONS).
    if (!isOriginAllowed(origin, extraOrigins)) {
      send(res, 403, { ok: false, error: 'Origen no permitido.' }, null, extraOrigins)
      return
    }

    if (req.method === 'OPTIONS') {
      res.writeHead(204, corsHeaders(origin, extraOrigins))
      res.end()
      return
    }

    if (req.method === 'GET' && url.pathname === '/health') {
      send(
        res,
        200,
        {
          ok: true,
          name: 'aria-local-agent',
          platform,
          allowAny,
          authRequired: tokenRequired,
        },
        origin,
        extraOrigins,
      )
      return
    }

    if (req.method === 'GET' && url.pathname === '/apps') {
      if (!isAuthorized(req)) {
        send(res, 401, { ok: false, error: 'Token incorrecto o ausente.' }, origin, extraOrigins)
        return
      }
      send(res, 200, { ok: true, aliases: Object.keys(APP_ALIASES).sort() }, origin, extraOrigins)
      return
    }

    if (req.method === 'POST' && url.pathname === '/open') {
      if (!isAuthorized(req)) {
        send(res, 401, { ok: false, error: 'Token incorrecto o ausente.' }, origin, extraOrigins)
        return
      }

      let payload
      try {
        payload = JSON.parse((await readBody(req)) || '{}')
      } catch {
        send(res, 400, { ok: false, error: 'JSON inválido.' }, origin, extraOrigins)
        return
      }

      if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
        send(res, 400, { ok: false, error: 'JSON inválido.' }, origin, extraOrigins)
        return
      }

      const app = typeof payload.app === 'string' ? payload.app : ''
      if (!app) {
        send(res, 400, { ok: false, error: 'Falta el campo "app".' }, origin, extraOrigins)
        return
      }

      if (payload.args !== undefined && typeof payload.args !== 'string') {
        send(res, 400, { ok: false, error: 'El campo "args" debe ser texto.' }, origin, extraOrigins)
        return
      }

      const args = payload.args
      const result = validateOpenRequest({ app, args }, { allowAny })
      if (!result.ok) {
        send(res, result.status, { ok: false, error: result.error }, origin, extraOrigins)
        return
      }

      try {
        launch(result.target, result.args)
      } catch (err) {
        send(res, 400, { ok: false, error: String(err.message || err) }, origin, extraOrigins)
        return
      }

      log(`[open] ${app}${result.args ? ` (${result.args})` : ''} -> ${result.kind}:${result.target}`)
      send(
        res,
        200,
        {
          ok: true,
          message: `Abriendo ${app}…`,
          resolved: result.target,
          kind: result.kind,
        },
        origin,
        extraOrigins,
      )
      return
    }

    send(res, 404, { ok: false, error: 'Ruta no encontrada.' }, origin, extraOrigins)
  }
}
