import { withAuth } from '@/app/lib/api'
import { configuredOAuthProviders } from '@/app/lib/oauth'
import { prisma } from '@/app/lib/prisma'
import { collectReadiness, type ReadinessDeps } from '@/app/lib/readiness'
import { isWhatsAppConfigured } from '@/app/lib/whatsapp'

/**
 * Readiness probe. A diferencia de `/api/health`, comprueba las dependencias
 * que ARIA necesita para responder: base de datos y al menos un proveedor de
 * IA. Las integraciones opcionales se informan como `configured` sin tumbar la
 * app, porque el chat puede funcionar sin GitHub, GitLab o WhatsApp.
 *
 * La ruta va protegida con el mismo `withAuth` que el resto de `/api/*`: no
 * expone valores de secretos, solo booleanos y nombres de proveedores.
 */
export const dynamic = 'force-dynamic'

const DB_TIMEOUT_MS = 3_000

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Timeout de ${ms} ms`)), ms)
    promise.then(
      (value) => {
        clearTimeout(timer)
        resolve(value)
      },
      (error) => {
        clearTimeout(timer)
        reject(error)
      },
    )
  })
}

async function aiConfigured(): Promise<boolean> {
  if (process.env.GROQ_API_KEY?.trim()) return true
  if (process.env.CLOUDFLARE_ACCOUNT_ID?.trim() && process.env.CLOUDFLARE_API_TOKEN?.trim()) {
    return true
  }
  try {
    // En el Worker el binding AI no vive en process.env; en `next dev` esta
    // llamada puede fallar y simplemente se reporta como no configurado.
    const { getCloudflareContext } = await import('@opennextjs/cloudflare')
    const { env } = await getCloudflareContext({ async: true })
    return Boolean((env as { AI?: unknown }).AI)
  } catch {
    return false
  }
}

const deps: ReadinessDeps = {
  checkDatabase: async () => {
    await withTimeout(prisma.$queryRaw`SELECT 1`, DB_TIMEOUT_MS)
  },
  aiConfigured,
  githubConfigured: () => Boolean(process.env.GITHUB_TOKEN?.trim()),
  gitlabConfigured: () => Boolean(process.env.GITLAB_TOKEN?.trim()),
  whatsappConfigured: () =>
    isWhatsAppConfigured() &&
    Boolean(process.env.WHATSAPP_APP_SECRET?.trim()) &&
    Boolean(process.env.WHATSAPP_VERIFY_TOKEN?.trim()),
  oauthProviders: configuredOAuthProviders,
}

export const GET = withAuth(async () => {
  const report = await collectReadiness(deps)
  return Response.json(report, {
    status: report.ok ? 200 : 503,
    headers: { 'Cache-Control': 'no-store' },
  })
})
