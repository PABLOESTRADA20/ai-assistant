#!/usr/bin/env node
/**
 * ARIA Local Agent — abre aplicaciones en TU PC.
 *
 * ¿Por qué existe esto?
 * ----------------------
 * ARIA corre en Cloudflare Workers (el cloud de Cloudflare). Un Worker no puede
 * ejecutar nada en tu ordenador: no tiene acceso a tu sistema de archivos ni a
 * tus procesos. El navegador tampoco puede lanzar apps de escritorio por sí solo
 * (sandbox de seguridad).
 *
 * La única forma limpia es un pequeño proceso que corra en tu máquina y escuche
 * en `127.0.0.1`. Cuando en el chat pides "abre Spotify", ARIA emite un tool_call
 * `open_app`; la página web, al verlo, llama a este agente; y el agente lanza la
 * aplicación. El Worker nunca toca tu PC.
 *
 * Uso:
 *   node local-agent/aria-local-agent.mjs
 *
 * Variables de entorno (o un archivo `.env` junto a este script):
 *   ARIA_AGENT_PORT=8787              puerto local (por defecto 8787)
 *   ARIA_LOCAL_TOKEN=...              token que exige el agente. Si no lo defines,
 *                                     el agente genera uno la primera vez y lo
 *                                     guarda en `.aria-local-token` (en consola
 *                                     solo se muestra enmascarado). El usuario lo
 *                                     pega UNA vez en la app web; queda en el
 *                                     `localStorage` del navegador, nunca en el
 *                                     bundle.
 *   ARIA_ALLOWED_ORIGINS=...          orígenes extra permitidos (separados por coma).
 *   ARIA_ALLOW_ANY=1                  permite comandos sueltos del PATH. Nunca
 *                                     salta las reglas de ejecutables por ruta,
 *                                     consolas ni caracteres de inyección.
 *
 * Seguridad (FASE 5):
 *  - Escucha SOLO en 127.0.0.1 (no en la red).
 *  - `Origin` es obligatorio y se valida fail-closed en todas las rutas: sin
 *    cabecera Origin o con un origen no permitido responde 403.
 *  - `/open` y `/apps` exigen `X-ARIA-Token` (si no hay token cargado, todo
 *    queda bloqueado). `/health` solo indica disponibilidad.
 *  - El token se imprime ENMASCARADO en consola; el completo vive en
 *    `ARIA_LOCAL_TOKEN` o en `.aria-local-token` (no se comparte ni se expone).
 */
import { createServer } from 'node:http'
import { spawn } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import { createAgentHandler } from './http-handler.mjs'
import { hasUnsafeChars, loadAgentToken, maskToken } from './target-policy.mjs'

const __dirname = path.dirname(fileURLToPath(import.meta.url))

/* ----------------------------- configuración ----------------------------- */

function loadEnvFile(file) {
  if (!existsSync(file)) return
  const text = readFileSync(file, 'utf-8')
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim()
    if (!line || line.startsWith('#')) continue
    const eq = line.indexOf('=')
    if (eq === -1) continue
    const key = line.slice(0, eq).trim()
    let value = line.slice(eq + 1).trim()
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1)
    }
    if (process.env[key] === undefined) process.env[key] = value
  }
}

loadEnvFile(path.join(__dirname, '.env'))

const PORT = Number(process.env.ARIA_AGENT_PORT || 8787)
const ALLOW_ANY = process.env.ARIA_ALLOW_ANY === '1'

/**
 * Token que exige el agente. Nunca se expone en el bundle de la web: el usuario
 * lo pega UNA vez en el navegador y queda en `localStorage`.
 *
 * Orden de resolución:
 *   1. `ARIA_LOCAL_TOKEN` (variable de entorno o `.env`), si está definida.
 *   2. Un token generado la primera vez y guardado en `.aria-local-token` junto
 *      a este script. En consola solo se muestra enmascarado; el valor completo
 *      se copia del archivo o de `ARIA_LOCAL_TOKEN`. Así es estable entre
 *      reinicios y no hace falta configurar nada a mano.
 */
const TOKEN_FILE = path.join(__dirname, '.aria-local-token')
const TOKEN = loadAgentToken({
  envToken: process.env.ARIA_LOCAL_TOKEN,
  tokenFile: TOKEN_FILE,
  warn: (message, err) => console.error(message, err?.message || err),
})
const EXTRA_ORIGINS = (process.env.ARIA_ALLOWED_ORIGINS || '')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean)
const IS_WINDOWS = process.platform === 'win32'

/* --------------------------------- abrir --------------------------------- */

function launch(target, args) {
  // Defensa en profundidad: la política ya validó esto, pero el lanzamiento no
  // debe depender de que alguien llame a launch() por otro camino.
  if (hasUnsafeChars(target) || (args && hasUnsafeChars(args))) {
    throw new Error('El nombre o el argumento contiene caracteres no permitidos.')
  }

  // En Windows, `start` necesita un título (de ahí el "") y separa bien los
  // argumentos. `detached` + `unref` deja el proceso abierto tras cerrar el agente.
  const command = IS_WINDOWS ? 'cmd.exe' : process.platform === 'darwin' ? 'open' : 'xdg-open'
  const baseArgs = IS_WINDOWS ? ['/c', 'start', '', target] : [target]

  if (IS_WINDOWS && args) baseArgs.push(args)
  else if (!IS_WINDOWS && args) baseArgs.push(args)

  const child = spawn(command, baseArgs, {
    detached: true,
    stdio: 'ignore',
    windowsHide: true,
  })
  child.on('error', (err) => {
    console.error(`[open] error lanzando "${target}":`, err.message)
  })
  child.unref()
}

/* --------------------------------- HTTP ---------------------------------- */

const handleRequest = createAgentHandler({
  token: TOKEN,
  allowAny: ALLOW_ANY,
  extraOrigins: EXTRA_ORIGINS,
  platform: process.platform,
  launch,
  log: (message) => console.log(message),
})

const server = createServer(handleRequest)

server.listen(PORT, '127.0.0.1', () => {
  console.log('')
  console.log(`  ARIA Local Agent escuchando en http://127.0.0.1:${PORT}`)
  console.log(`  Plataforma: ${process.platform}${ALLOW_ANY ? ' (modo ARIA_ALLOW_ANY=1)' : ''}`)
  console.log('')
  console.log(`  Token: ${TOKEN ? maskToken(TOKEN) : '(no disponible)'}`)
  if (TOKEN) {
    console.log(
      '  (enmascarado en consola; el completo está en ARIA_LOCAL_TOKEN o en local-agent/.aria-local-token)',
    )
  } else {
    console.log('  Sin token no se puede abrir nada (fail-closed). Revisa ARIA_LOCAL_TOKEN.')
  }
  console.log('  Pegalo UNA vez en la app cuando pida el token del agente local')
  console.log('  (queda guardado en el navegador, no viaja en el bundle de la web).')
  console.log('  Deja esta ventana abierta mientras uses ARIA.')
  console.log('')
})
