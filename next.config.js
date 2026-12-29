const path = require('node:path')
const { initOpenNextCloudflareForDev } = require('@opennextjs/cloudflare')
const wasmLoader = require('./scripts/ci/next-wasm.cjs')
const { shouldExternalizeWasm } = wasmLoader
const {
  buildContentSecurityPolicy,
  buildSecurityHeaders,
} = require('./security-headers.cjs')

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
   * Cabeceras de seguridad para todas las respuestas (ver security-headers.cjs).
   *
   * La CSP permite scripts/estilos inline porque Next los inyecta para la
   * hidratación y el streaming; en producción no permite `'unsafe-eval'`.
   * Las páginas standalone de `public/` que cargan three.js/Tailwind por CDN
   * reciben una CSP propia más permisiva para no romperlas; la app principal
   * no hereda esos orígenes.
   */
  async headers() {
    const dev = process.env.NODE_ENV === 'development'
    const legacy3dCsp = buildContentSecurityPolicy({
      dev,
      extraScriptSources: ['https://ajax.googleapis.com/ajax/libs/threejs/r125/'],
    })
    const countachDemoCsp = buildContentSecurityPolicy({
      dev,
      extraScriptSources: [
        'https://ajax.googleapis.com/ajax/libs/threejs/r125/',
        'https://cdn.tailwindcss.com',
        'https://unpkg.com/three@0.125.0/',
      ],
    })
    return [
      {
        source: '/:path*',
        headers: buildSecurityHeaders({ dev }),
      },
      // `/cyberpunk-bg` se reescribe a `/cyberpunk-bg.html` (abajo), pero las
      // cabeceras se evalúan antes de la rewrite: cubrimos ambos paths.
      ...['/cyberpunk-bg', '/cyberpunk-bg.html'].map((source) => ({
        source,
        headers: [{ key: 'Content-Security-Policy', value: legacy3dCsp }],
      })),
      {
        source: '/aria-countach.html',
        headers: [{ key: 'Content-Security-Policy', value: countachDemoCsp }],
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
    // scripts/ci/next-wasm.cjs, el mismo fichero que decide el externalizado.
    // El build del Worker NO entra aquí: sigue externalizando y aplicando
    // scripts/ci/patch-opennext-wasm.mjs como hasta ahora.
    if (!shouldExternalizeWasm()) {
      config.module.rules.push({
        test: /\.wasm$/,
        resourceQuery: /module/,
        include: path.resolve(__dirname, 'app/generated/prisma'),
        type: 'javascript/auto',
        use: [{ loader: require.resolve('./scripts/ci/next-wasm.cjs') }],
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
