/**
 * Registro del adaptador de Postgres en el servidor de Node de `next dev`.
 *
 * `app/lib/prisma.ts` usa por defecto el adapter HTTP de Neon (el que necesita
 * el Worker). En local queremos hablar TCP con un Postgres propio, así que
 * registramos la factory de `@prisma/adapter-pg` en el mismo símbolo global
 * que leen los scripts y los tests (`scripts/dev/register-pg-adapter.mjs`).
 *
 * IMPORTANTE para el build de Cloudflare:
 *  - `register()` se ejecuta en todos los runtimes, por eso se comprueba
 *    `NEXT_RUNTIME`;
 *  - en producción `process.env.NODE_ENV` se sustituye en el build, así que
 *    webpack elimina este bloque y `@prisma/adapter-pg` NUNCA entra en el
 *    bundle del Worker (pg depende de `node:net` y lo rompería).
 *
 * El `import()` se construye en runtime a propósito: si webpack viera la
 * ruta estática, empaquetaría `pg` y fallaría buscando el opcional
 * `pg-native`. Se comprueba con `npm run build:worker` y un grep en .open-next.
 */
export async function register() {
  if (process.env.NODE_ENV !== 'development') return
  if (process.env.NEXT_RUNTIME !== 'nodejs') return

  const base = encodeURI(process.cwd().replace(/\\/g, '/'))
  const hookUrl = `file:///${base}/scripts/dev/register-pg-adapter.mjs`

  // new Function evita que webpack analice el import y intente bundlear pg.
  await new Function('url', 'return import(url)')(hookUrl)
}
