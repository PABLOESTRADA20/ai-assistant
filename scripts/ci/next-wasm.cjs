/**
 * Decisión aislada de `next.config.js`: cuándo externalizar los imports
 * `.wasm` de Prisma.
 *
 * En workerd (OpenNext/Cloudflare) los módulos WASM deben llegar como
 * `WebAssembly.Module` nativo: webpack los deja como `import("*.wasm")` y el
 * parche de `build:worker` los convierte en un import estático que wrangler
 * precompila. En Node (`next dev` / `next start`) ese externalizado rompía:
 * Next buscaba el fichero bajo `.next/server/...` y no lo copiaba ahí.
 * Por eso solo se externaliza cuando el build es el del worker. OpenNext marca
 * ese build con `NEXT_PRIVATE_STANDALONE=true`; el ciclo `build:worker` por sí
 * solo no llega al `npm run build` hijo que ejecuta OpenNext.
 *
 * Además, este MISMO archivo exporta el loader de webpack que necesitan los
 * builds de Node: compila el `.wasm` a un `WebAssembly.Module` y lo exporta
 * como `default`, que es lo que espera el runtime `cloudflare` de Prisma.
 * Se reutiliza el fichero para no crear un loader nuevo.
 *
 * @param {NodeJS.ProcessEnv} env
 * @returns {boolean}
 */
function shouldExternalizeWasm(env = process.env) {
  if (env.OPENNEXT_WASM === '1' || env.NEXT_PRIVATE_STANDALONE === 'true') return true
  const lifecycle = env.npm_lifecycle_event
  return typeof lifecycle === 'string' && lifecycle.startsWith('build:worker')
}

/**
 * Loader de webpack para `query_compiler_fast_bg.wasm?module`.
 *
 * Prisma 7 (runtime `cloudflare`) hace:
 *   const { default: module } = await import('./query_compiler_fast_bg.wasm?module')
 * y valida que `default` sea un `WebAssembly.Module`. Con
 * `experiments.asyncWebAssembly` de webpack, el namespace no trae `default`
 * y Prisma falla con "The loaded wasm module was unexpectedly undefined".
 * Este loader genera exactamente lo que Prisma espera, igual que hacen
 * `scripts/dev/wasm-resolver.mjs` (Node) y el plugin de `vitest.config.mts`.
 *
 * @param {Buffer | string} source
 * @returns {string}
 */
function wasmModuleLoader(source) {
  const bytes = Buffer.isBuffer(source) ? source : Buffer.from(source)
  const base64 = bytes.toString('base64')
  return [
    `const bytes = Uint8Array.from(atob("${base64}"), (c) => c.charCodeAt(0));`,
    'export default new WebAssembly.Module(bytes);',
  ].join('\n')
}

// `module.exports` es la función loader para webpack; la decisión de
// externalizado queda como propiedad para que `next.config.js` la consuma.
module.exports = wasmModuleLoader
module.exports.shouldExternalizeWasm = shouldExternalizeWasm
// Sin `raw`, webpack entrega el .wasm como string UTF-8 y los bytes se
// corrompen (WebAssembly.Module falla con "section extends past end").
module.exports.raw = true
