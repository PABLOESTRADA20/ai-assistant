/**
 * `fetch` para las rutas `/api/*`.
 *
 * No añade cabeceras de sesión: el acceso lo controla **Cloudflare Access** en
 * el borde, que autentica al visitante antes de que la petición llegue al
 * Worker. Las llamadas desde el navegador llevan la cookie de Access
 * automáticamente porque son del mismo origen.
 */
export function apiFetch(input: string, init: RequestInit = {}): Promise<Response> {
  return fetch(input, init)
}
