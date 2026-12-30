#!/usr/bin/env node
/**
 * Preparación inicial del entorno local de ARIA (`npm run setup`).
 *
 * - Copia los ejemplos de entorno a sus destinos locales SOLO si faltan:
 *     .env.example        -> .env.local (Next) y .env (CLI de Prisma)
 *     .dev.vars.example   -> .dev.vars (wrangler preview/dev)
 *     local-agent/.env.example -> local-agent/.env (agente local)
 * - Valida las variables mínimas para `next dev` y avisa de configuraciones
 *   opcionales incompletas. NUNCA imprime valores: solo nombres de variables.
 *
 * Los archivos existentes no se pisan. Si faltan variables requeridas el
 * proceso termina con código 1 para que el fallo sea visible.
 */
import { copyFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

/** Variables mínimas para arrancar la app con IA y embeddings. */
export const REQUIRED_ENV_VARS = Object.freeze([
  'DATABASE_URL',
  'GROQ_API_KEY',
  'CLOUDFLARE_ACCOUNT_ID',
  'CLOUDFLARE_API_TOKEN',
])

/** Archivos de ejemplo que `npm run setup` copia cuando el destino no existe. */
export const ENV_COPIES = Object.freeze([
  { from: '.env.example', to: '.env.local' },
  { from: '.env.example', to: '.env' },
  { from: '.dev.vars.example', to: '.dev.vars' },
  { from: 'local-agent/.env.example', to: 'local-agent/.env' },
])

/**
 * Parsea un archivo `.env`/`.dev.vars` estilo dotenv (KEY=valor, comillas
 * simples/dobles, `export KEY=`, comentarios con `#` al inicio de línea).
 * No expande variables ni ejecuta nada.
 *
 * @param {string} content
 * @returns {Record<string, string>}
 */
export function parseEnvContent(content) {
  /** @type {Record<string, string>} */
  const values = {}
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim()
    if (!line || line.startsWith('#')) continue
    const match = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line)
    if (!match) continue
    const key = match[1]
    let value = match[2].trim()
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1)
    }
    values[key] = value
  }
  return values
}

/** Lee un archivo de entorno si existe; devuelve `{}` si no está. */
function readEnv(file) {
  if (!existsSync(file)) return {}
  try {
    return parseEnvContent(readFileSync(file, 'utf8'))
  } catch {
    return {}
  }
}

/**
 * Copia los ejemplos que falten sin tocar archivos existentes.
 * No imprime nada; devuelve el detalle para que el CLI o los tests lo usen.
 *
 * @param {{ cwd?: string }} [options]
 */
export function copyEnvExamples({ cwd = process.cwd() } = {}) {
  /** @type {Array<{ from: string, to: string }>} */
  const copied = []
  /** @type {string[]} */
  const existing = []
  /** @type {string[]} */
  const missingExamples = []

  for (const item of ENV_COPIES) {
    const source = path.join(cwd, item.from)
    const target = path.join(cwd, item.to)
    if (existsSync(target)) {
      existing.push(item.to)
      continue
    }
    if (!existsSync(source)) {
      missingExamples.push(item.from)
      continue
    }
    mkdirSync(path.dirname(target), { recursive: true })
    copyFileSync(source, target)
    copied.push({ from: item.from, to: item.to })
  }

  return { copied, existing, missingExamples }
}

/**
 * Valida las variables mínimas sin devolver ni registrar sus valores.
 *
 * @param {Record<string, string | undefined>} env
 */
export function validateEnv(env) {
  const valueOf = (key) => (env[key] ?? '').trim()
  const missing = REQUIRED_ENV_VARS.filter((key) => !valueOf(key))
  /** @type {string[]} */
  const errors = []
  /** @type {string[]} */
  const warnings = []

  const password = valueOf('ARIA_BASIC_AUTH_PASSWORD')
  if (password && password.length < 12) {
    errors.push('ARIA_BASIC_AUTH_PASSWORD debe tener al menos 12 caracteres (Basic Auth del Worker).')
  }
  if (!password) {
    warnings.push('ARIA_BASIC_AUTH_PASSWORD no está definida (solo necesaria para preview/deploy del Worker).')
  }
  if (!valueOf('VAULT_PATH') || valueOf('VAULT_PATH') === 'C:\\ruta\\a\\tu\\vault-de-obsidian') {
    warnings.push('VAULT_PATH no está configurada (opcional: las herramientas del vault quedan limitadas).')
  }
  if (valueOf('RESEND_API_KEY') && !valueOf('EMAIL_ALLOWED_TO')) {
    warnings.push('RESEND_API_KEY está definida sin EMAIL_ALLOWED_TO: send_email seguirá bloqueado.')
  }

  return { ok: missing.length === 0 && errors.length === 0, missing, errors, warnings }
}

/**
 * Junta las variables de `.env`, `.env.local` y `process.env` (lo no vacío
 * posterior gana). No modifica `process.env`.
 *
 * @param {{ cwd?: string, env?: Record<string, string | undefined> }} [options]
 */
function loadLocalEnv({ cwd = process.cwd(), env = process.env } = {}) {
  /** @type {Record<string, string>} */
  const merged = {}
  for (const file of ['.env', '.env.local']) {
    for (const [key, value] of Object.entries(readEnv(path.join(cwd, file)))) {
      if (value !== '') merged[key] = value
    }
  }
  for (const [key, value] of Object.entries(env)) {
    if (typeof value === 'string' && value.trim() !== '') merged[key] = value
  }
  return merged
}

/**
 * Ejecuta la preparación completa. Exportado para tests; el CLI usa `cwd` y
 * `env` por defecto.
 *
 * @param {{
 *   cwd?: string,
 *   env?: Record<string, string | undefined>,
 *   log?: (message: string) => void,
 *   error?: (message: string) => void,
 * }} [options]
 */
export function runSetup({
  cwd = process.cwd(),
  env = process.env,
  log = console.log,
  error = console.error,
} = {}) {
  const files = copyEnvExamples({ cwd })
  log('Archivos de entorno:')
  for (const item of files.copied) log(`  creado ${item.to} desde ${item.from}`)
  for (const item of files.existing) log(`  ya existe ${item}`)
  for (const item of files.missingExamples) log(`  falta el ejemplo ${item}`)

  const validation = validateEnv(loadLocalEnv({ cwd, env }))
  log('Variables mínimas:')
  for (const key of REQUIRED_ENV_VARS) {
    log(`  ${validation.missing.includes(key) ? 'FALTA' : 'OK'} ${key}`)
  }
  for (const message of validation.errors) error(`Error: ${message}`)
  for (const message of validation.warnings) log(`Aviso: ${message}`)

  if (!validation.ok) {
    error('Completá las variables faltantes en .env.local (o en el entorno) y volvé a correr `npm run setup`.')
  } else {
    log('Entorno listo. Ahora podés correr `npm run dev -- -H 127.0.0.1`.')
  }
  return validation
}

const invokedDirectly =
  process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href

if (invokedDirectly) {
  const result = runSetup()
  if (!result.ok) process.exitCode = 1
}
