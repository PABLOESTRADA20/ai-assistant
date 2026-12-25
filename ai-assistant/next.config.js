const path = require('node:path')
const { initOpenNextCloudflareForDev } = require('@opennextjs/cloudflare')
const wasmLoader = require('./scripts/next-wasm.cjs')
const { shouldExternalizeWasm } = wasmLoader

if (process.env.NODE_ENV !== 'production') {
  initOpenNextCloudflareForDev()
}

/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  // Fase 0 — reduce el pico de memoria de `next build`: webpack deja de retener
  // todos los assets en memoria. Clave real de Next 15.5, y es una opción de
  // build pura, así que no cambia ni el runtime de workerd ni el bundle: el
  // resultado es idéntico, solo se gasta menos RAM mientras se construye.
  experimental: {
    webpackMemoryOptimizations: true,
  },
  // Quita la cabecera "X-Powered-By: Next.js": no aporta nada y da una huella
  // innecesaria del framework a cualquiera que sondee la URL desplegada.
  poweredByHeader: false,
  outputFileTracingRoot: __dirname,
  /**
   * Cabeceras de seguridad base para todas las respuestas.
   *
   * La app vive en una URL pública (protegida en el borde por Cloudflare
   * Access, pero pública al fin). Estas cabeceras evitan el sniffing de tipos MIME, el framing
   * (clickjacking) y bloquean APIs del navegador que la app no usa. NO se añade
   * Content-Security-Policy todavía: Next inyecta scripts/estilos inline y una CSP
   * estricta exigiría nonces y rompería el streaming y la UI; queda para una fase
   * específica.
   */
  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          { key: 'X-Frame-Options', value: 'DENY' },
          // La app graba audio (dictado) en su propio origen: el micrófono debe
          // seguir permitido para 'self'. Cámara y geolocalización no se usan.
          { key: 'Permissions-Policy', value: 'camera=(), geolocation=(), microphone=(self)' },
        ],
      },
    ]
  },
  // El cliente móvil pide /cyberpunk-bg?bg=0, pero el HTML vive en public/
  // como cyberpunk-bg.html. Next solo sirve ese fichero en /cyberpunk-bg.html,
  // así que sin esto el WebView recibe un 404. La rewrite aplica igual en
  // next dev y en el Worker de OpenNext, y conserva la query (?bg=0).
  async rewrites() {
    return [
      { source: '/cyberpunk-bg', destination: '/cyberpunk-bg.html' },
    ]
  },
  webpack: (config) => {
    config.experiments = { ...config.experiments, asyncWebAssembly: true }

    // En Node (`next dev` / `next build`) el runtime `cloudflare` de Prisma
    // espera que `import('./query_compiler_fast_bg.wasm?module')` exporte como
    // `default` un `WebAssembly.Module`. Con asyncWebAssembly webpack entrega
    // un namespace sin `default` y Prisma falla con "The loaded wasm module
    // was unexpectedly undefined". Compilamos el WASM con el loader de
    // scripts/next-wasm.cjs, el mismo fichero que decide el externalizado.
    // El build del Worker NO entra aquí: sigue externalizando y aplicando
    // scripts/patch-opennext-wasm.mjs como hasta ahora.
    if (!shouldExternalizeWasm()) {
      config.module.rules.push({
        test: /\.wasm$/,
        resourceQuery: /module/,
        include: path.resolve(__dirname, 'app/generated/prisma'),
        type: 'javascript/auto',
        use: [{ loader: require.resolve('./scripts/next-wasm.cjs') }],
      })
    }

    // Solo el build del worker necesita los `.wasm` sin tocar: así wrangler los
    // precompila como `WebAssembly.Module`, que es lo único que admite workerd.
    // En `next dev` / `next start` (Node) ese externalizado rompía porque Next
    // buscaba el fichero bajo `.next/server/...` sin copiarlo ahí. Ahí webpack
    // usa el loader indicado arriba, que deja el WASM listo para Prisma.
    if (shouldExternalizeWasm()) {
      const wasmExternal = ({ request }, callback) => {
        if (request && /\.wasm(\?module)?$/.test(request)) {
          return callback(null, `module ${request}`)
        }
        callback()
      }
      const existing = Array.isArray(config.externals)
        ? config.externals
        : config.externals
          ? [config.externals]
          : []
      config.externals = [...existing, wasmExternal]
    }
    return config
  },
}

module.exports = nextConfig
