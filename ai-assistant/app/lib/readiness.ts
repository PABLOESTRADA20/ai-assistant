/**
 * Comprobación de readiness de la FASE 8.
 *
 * `/api/health` solo dice "el proceso está vivo". `/api/ready` necesita saber
 * si ARIA puede trabajar: la base de datos y al menos un proveedor de IA son
 * críticos. GitHub, GitLab, WhatsApp y OAuth son opcionales: se informan como
 * `configured` para saber qué falta, pero no tumban la app.
 *
 * La lógica está separada de la ruta y recibe las comprobaciones por parámetro
 * para poder testearla sin red, sin Prisma y sin Cloudflare.
 */

export interface ReadinessCheck {
  ok: boolean
  configured?: boolean
  detail?: string
  latencyMs?: number
  providers?: string[]
}

export interface ReadinessReport {
  ok: boolean
  checks: {
    database: ReadinessCheck
    ai: ReadinessCheck
    github: ReadinessCheck
    gitlab: ReadinessCheck
    whatsapp: ReadinessCheck
    oauth: ReadinessCheck
  }
  time: string
}

export interface ReadinessDeps {
  /** Debe lanzar si la base de datos no responde. */
  checkDatabase: () => Promise<void>
  /** True si hay Groq o Workers AI disponibles. */
  aiConfigured: () => Promise<boolean>
  githubConfigured: () => boolean
  gitlabConfigured: () => boolean
  whatsappConfigured: () => boolean
  oauthProviders: () => string[]
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

async function criticalCheck(
  fn: () => Promise<void>,
  failureDetail: string,
): Promise<ReadinessCheck> {
  const started = Date.now()
  try {
    await fn()
    return { ok: true, latencyMs: Date.now() - started }
  } catch (error) {
    return {
      ok: false,
      latencyMs: Date.now() - started,
      detail: `${failureDetail}: ${describe(error)}`,
    }
  }
}

function optionalCheck(fn: () => boolean): ReadinessCheck {
  try {
    return { ok: true, configured: fn() }
  } catch (error) {
    return { ok: false, configured: false, detail: describe(error) }
  }
}

function oauthCheck(fn: () => string[]): ReadinessCheck {
  try {
    const providers = fn()
    return { ok: true, configured: providers.length > 0, providers }
  } catch (error) {
    return { ok: false, configured: false, providers: [], detail: describe(error) }
  }
}

export async function collectReadiness(deps: ReadinessDeps): Promise<ReadinessReport> {
  const [database, ai] = await Promise.all([
    criticalCheck(deps.checkDatabase, 'Base de datos no disponible'),
    criticalCheck(async () => {
      if (!(await deps.aiConfigured())) {
        throw new Error('Sin proveedor de IA configurado')
      }
    }, 'Proveedor de IA no disponible'),
  ])

  return {
    // Solo lo crítico decide el HTTP 200/503. Lo opcional se muestra para
    // diagnosticar, pero no debe tumbar el chat.
    ok: database.ok && ai.ok,
    checks: {
      database,
      ai,
      github: optionalCheck(deps.githubConfigured),
      gitlab: optionalCheck(deps.gitlabConfigured),
      whatsapp: optionalCheck(deps.whatsappConfigured),
      oauth: oauthCheck(deps.oauthProviders),
    },
    time: new Date().toISOString(),
  }
}
