/**
 * `fetch` para las rutas `/api/*`.
 *
 * No añade cabeceras de sesión: el Worker exige **HTTP Basic Auth** antes de
 * llegar a Next. El navegador envía solo la cabecera `Authorization` que
 * guarda para el realm `ARIA` en las peticiones del mismo origen.
 */
export function apiFetch(input: string, init: RequestInit = {}): Promise<Response> {
  return fetch(input, init)
}
