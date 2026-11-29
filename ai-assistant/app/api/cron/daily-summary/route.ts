import { logError } from '@/app/lib/observability'
import { runDailySummary } from '@/app/lib/daily-summary'

/**
 * Endpoint invocado por el Cron Trigger de Cloudflare (vía el custom worker).
 * También se puede llamar a mano para probarlo: `POST` con
 * `Authorization: Bearer $CRON_SECRET` (o `?force=1` para reenviar el del día).
 */
export const dynamic = 'force-dynamic'

function authorized(req: Request): boolean {
  const expected = process.env.CRON_SECRET?.trim()
  if (!expected) return false
  const header = req.headers.get('authorization') || ''
  const token = header.startsWith('Bearer ') ? header.slice(7).trim() : ''
  if (token.length !== expected.length) return false
  let diff = 0
  for (let i = 0; i < expected.length; i++) {
    diff |= expected.charCodeAt(i) ^ token.charCodeAt(i)
  }
  return diff === 0
}

async function handle(req: Request): Promise<Response> {
  if (!authorized(req)) {
    return new Response('Unauthorized', { status: 401 })
  }
  const force = new URL(req.url).searchParams.get('force') === '1'
  try {
    const result = await runDailySummary({ force })
    return Response.json(result, {
      status: result.ok ? 200 : 500,
      headers: { 'Cache-Control': 'no-store' },
    })
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    logError('cron.daily_summary', { error: message })
    return Response.json({ ok: false, error: message }, { status: 500 })
  }
}

export const POST = handle
export const GET = handle
