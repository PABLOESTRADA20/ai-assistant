/**
 * Ayudantes comunes para los handlers de `/api/*`.
 *
 * La app no tiene login propio ni pantalla de acceso. El Worker valida
 * **HTTP Basic Auth** en `worker-entry.mjs` antes de que la petición llegue a
 * Next/OpenNext; por eso estas rutas no comprueban credenciales.
 *
 * `withRoute` se conserva como envoltorio fino para no repetir la firma en las
 * rutas dinámicas y para tener un único punto donde añadir comprobaciones
 * comunes en el futuro.
 */
import { NextResponse } from 'next/server'

/** Contexto que Next.js pasa a las rutas dinámicas (`params` de `[id]`). */
type RouteContext = { params: Promise<Record<string, string>> }

/**
 * Envuelve un handler de ruta sin alterar la petición:
 *
 *   export const GET = withRoute(async (req) => { ... })
 *
 * El contexto de ruta (`{ params }`) se pasa intacto al handler.
 */
export function withRoute<Ctx = RouteContext, Req extends Request = Request>(
  handler: (req: Req, ctx: Ctx) => Promise<Response> | Response,
): (req: Req, ctx: Ctx) => Promise<Response> {
  return async (req, ctx) => handler(req, ctx)
}

/**
 * Respuesta JSON de error `{ error }` con el status indicado (500 por defecto).
 * Los errores 5xx nunca exponen el detalle interno (p. ej. Prisma); los 4xx
 * devuelven el mensaje de validación que lanzó el handler.
 */
export function jsonError(error: unknown, status = 500): NextResponse {
  if (status >= 500) {
    console.error('[api] error interno:', error instanceof Error ? error.message : error)
    return NextResponse.json({ error: 'Error interno del servidor' }, { status })
  }
  const message = error instanceof Error ? error.message : String(error)
  return NextResponse.json({ error: message }, { status })
}

/** 400 estándar cuando el cuerpo de la petición no era JSON válido. */
export function jsonInvalid(): NextResponse {
  return NextResponse.json({ error: 'JSON inválido' }, { status: 400 })
}

/** Deserializa el cuerpo JSON; `null` si no era JSON válido. */
export async function readJson<T>(req: Request): Promise<T | null> {
  try {
    return (await req.json()) as T
  } catch {
    return null
  }
}
