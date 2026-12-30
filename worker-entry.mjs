// Entrada del Worker de Cloudflare.
//
// Envuelve al Worker generado por OpenNext para exigir Basic Auth ANTES de
// cualquier otra cosa (imagenes, SSE, API y assets). El `run_worker_first` de
// `wrangler.jsonc` hace que hasta los archivos estaticos pasen por aqui.
//
// La app de Next en local (`next dev` / `next start`) no usa este archivo: solo
// se despliega en Cloudflare. En `npm run preview` / deploy si se aplica.
import openNextWorker from './.open-next/worker.js'
import { basicAuthGuard, rateLimitFailedBasicAuth } from './app/lib/basic-auth'

export { DOQueueHandler, DOShardedTagCache, BucketCachePurge } from './.open-next/worker.js'

const worker = {
  async fetch(request, env, ctx) {
    const denied = await basicAuthGuard(request, env.ARIA_BASIC_AUTH_PASSWORD)
    if (denied) {
      return rateLimitFailedBasicAuth(request, denied, env.AUTH_RATE_LIMITER)
    }
    return openNextWorker.fetch(request, env, ctx)
  },
}

export default worker
