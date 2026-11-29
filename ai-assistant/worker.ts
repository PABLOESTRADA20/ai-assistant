// Punto de entrada del Worker. OpenNext genera `.open-next/worker.js` (solo
// `fetch`); este archivo lo reexporta y añade el handler `scheduled` que
// Cloudflare invoca con los Cron Triggers.
//
// @ts-ignore: el módulo se genera en `npm run build:worker`.
import handler from './.open-next/worker.js'

// @ts-ignore: los Durable Objects se generan en el build.
export { DOQueueHandler, DOShardedTagCache, BucketCachePurge } from './.open-next/worker.js'

interface CronEnv {
  CRON_SECRET?: string
  WORKER_SELF_REFERENCE?: { fetch: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response> }
}

const worker = {
  fetch: handler.fetch,
  async scheduled(_event: unknown, env: CronEnv, _ctx: unknown): Promise<void> {
    const secret = env.CRON_SECRET?.trim()
    if (!secret) {
      console.error('Cron: falta CRON_SECRET; no se envía el resumen diario.')
      return
    }
    if (!env.WORKER_SELF_REFERENCE) {
      console.error('Cron: falta el binding WORKER_SELF_REFERENCE.')
      return
    }
    try {
      const res = await env.WORKER_SELF_REFERENCE.fetch('https://ai-assistant/api/cron/daily-summary', {
        method: 'POST',
        headers: { Authorization: `Bearer ${secret}` },
      })
      if (!res.ok) {
        console.error(`Cron: el resumen diario respondió ${res.status}`)
      }
    } catch (err) {
      console.error('Cron: error invocando el resumen diario:', err)
    }
  },
}

export default worker
