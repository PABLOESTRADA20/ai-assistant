/**
 * Ayudantes comunes para los handlers de `/api/*`.
 *
 * La app ya no tiene login propio: el acceso lo controla **Cloudflare Access**
 * en el borde (Zero Trust), antes de que la petición llegue al Worker. Por eso
 * estas rutas no comprueban tokens ni cabeceras `Authorization`.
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

/** Respuesta JSON de error `{ error }` con el status indicado (500 por defecto). */
export function jsonError(error: unknown, status = 500): NextResponse {
  return NextResponse.json({ error: String(error) }, { status })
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
