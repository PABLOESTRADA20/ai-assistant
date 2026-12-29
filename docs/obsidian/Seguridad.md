---
title: ARIA - Seguridad
tags: [aria, seguridad, auth, basic-auth]
updated: 2026-12-29
---

# Seguridad

## Acceso

- La app **no tiene pantalla de login propia, OAuth ni sesión firmada dentro del código**. El Worker (`worker-entry.mjs`) exige **HTTP Basic Auth** antes de ejecutar OpenNext: el navegador muestra su cartel nativo y el usuario enviado es siempre `aria`.
- La clave vive en el secret `ARIA_BASIC_AUTH_PASSWORD` del Worker (y en `.dev.vars` para `npm run preview` / `wrangler dev`). `app/lib/basic-auth.ts` compara `usuario:clave` con SHA-256 en tiempo constante; sin clave configurada (o solo espacios) responde **503 fail-closed**, y sin credenciales o con credenciales incorrectas responde **401** con `WWW-Authenticate: Basic realm="ARIA", charset="UTF-8"` y `Cache-Control: no-store`.
- `wrangler.jsonc` apunta `main` a `worker-entry.mjs` y activa `assets.run_worker_first: true` con `html_handling: "none"` y `not_found_handling: "none"`: así pasan por el guard también los archivos de `public/` (incluido el ZIP de escritorio) y `/cyberpunk-bg`, no solo la web y `/api/*` + SSE.
- El deploy es **fail-closed**: `.github/workflows/deploy.yml` exige el secret de GitHub `ARIA_BASIC_AUTH_PASSWORD` (mínimo 12 caracteres) y aborta si falta; cuando existe lo publica en el Worker con `wrangler secret put`. Un test unitario (`build-scripts.test.ts`) vigila tanto la longitud mínima como el orden Basic Auth → rate limit → OpenNext.
- **Rate limit de intentos fallidos (FASE 6)**: el Worker cuenta solo los rechazos **401** en el binding nativo `AUTH_RATE_LIMITER` (10 por minuto por IP, `CF-Connecting-IP`) y devuelve **429** con `Retry-After: 60`. Un login correcto no consume el contador; un **503** por clave ausente tampoco. Si el binding no existe o falla, se conserva el **401** original: el rate limit es defensa en profundidad y nunca autoriza.
- **Cabeceras de seguridad (FASE 6)**: `next.config.js` aplica a todas las rutas `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, `X-Frame-Options: DENY`, `Permissions-Policy: camera=(), geolocation=(), microphone=(self)` y `Content-Security-Policy` (`security-headers.cjs`). La CSP es pragmática: permite scripts/estilos inline porque Next los inyecta, pero bloquea `object-src`, fija `base-uri`/`form-action`/`frame-ancestors`, limita `connect-src` al propio origen y al agente local en loopback (`http://127.0.0.1:*`, `http://localhost:*`) y en producción no permite `'unsafe-eval'` (en `next dev` sí, junto con `ws://localhost:*` para HMR). Las respuestas 401/429/503 del Worker llevan también estas cabeceras. Las páginas heredadas `public/cyberpunk-bg.html` y `public/aria-countach.html` reciben una CSP propia que solo añade los CDN que usan (three.js/Tailwind).
- **Desplegado y verificado (2026-12-25)**: el usuario creó `ARIA_BASIC_AUTH_PASSWORD`, se fusionó el PR #40 (`e7423bf`) y el workflow `Deploy` (run `51862830446`) terminó en verde; después se fusionó el PR #44 de Dependabot (`b111058`, Next 16.5.3/OpenNext 1.21.2) y el redeploy (run `51867857839`) también quedó en verde. En producción, `/`, `/api/health`, `/api/ready`, `/icon.svg`, `/descargar.html`, `/cyberpunk-bg?bg=0` y `/desktop/ARIA-Windows-x64.zip` responden **401** sin credenciales o con clave incorrecta, con `WWW-Authenticate: Basic realm="ARIA", charset="UTF-8"` y `Cache-Control: no-store`. La 401 (y no 503) confirma que el secret está cargado en el Worker; la prueba con la clave válida queda del lado del usuario en el navegador y la app móvil.
- El 2026-12-25 se borraron del Worker los secrets obsoletos del login retirado (`ARIA_ACCESS_TOKEN`, `ARIA_SESSION_SECRET`, `ARIA_OAUTH_REDIRECT_BASE`, `GITHUB_OAUTH_ALLOWED_LOGIN`, `GITHUB_OAUTH_CLIENT_ID`, `GITHUB_OAUTH_CLIENT_SECRET`): ningún código los leía. También se quitaron las variables OAuth viejas de `.env.local` (2026-12-25) y de `.dev.vars` (2026-12-26). Tras la limpieza, producción sigue respondiendo 401 en las mismas rutas y `ARIA_BASIC_AUTH_PASSWORD` quedó intacto.
- En `next dev` / `next start` local no hay Basic Auth: la protección vive solo en el Worker. Como `next dev` escucha en `0.0.0.0` por defecto, la recomendación es `npm run dev -- -H 127.0.0.1` (o `npm run start -- -H 127.0.0.1`) y no exponerlo en redes no confiables ni en Internet. La app móvil (`mobile/`) guarda la clave y la manda como `Authorization: Basic`; el WebView de la escena 3D reenvía la cabecera y responde al desafío HTTP.
- **Historial**: hasta el 2026-12-21 la app exigió `ARIA_ACCESS_TOKEN` u OAuth propio (Fase 7); ese día se retiraron `app/lib/auth.ts`, `auth-client.ts`, `oauth.ts`, `app/api/auth/*`, `LoginScreen` y las variables asociadas. El 2026-12-22 se descartó **Cloudflare Access** (Zero Trust pide datos de pago aunque el plan sea Free) y se implementó el Basic Auth propio. Ver [[Fases/Fase 7]] y [[Pendientes]].

## Agente local

- Escucha **solo en `127.0.0.1`**; no debe exponerse con túneles ni reenvío de puertos.
- **`Origin` obligatorio fail-closed (FASE 5)**: `isOriginAllowed` rechaza Origin ausente, mal formado o no listado (403, también en `OPTIONS`). Acepta `http(s)://localhost`, `http(s)://127.0.0.1`, `http(s)://[::1]`, `https://*.workers.dev` y los orígenes exactos de `ARIA_ALLOWED_ORIGINS`.
- **Token en `/open` y `/apps`**: comparación en tiempo constante (SHA-256 + `timingSafeEqual`); sin token cargado bloquea todo (fail-closed). `/health` responde sin token solo con datos de disponibilidad. El token completo se guarda en `ARIA_LOCAL_TOKEN` o `.aria-local-token` (`0600`, ignorado por git); en consola/logs se imprime **enmascarado** (`maskToken`).
- Bloquea ejecutables **por ruta** aunque `ARIA_ALLOW_ANY=1`; esa variable solo permite comandos sueltos del PATH.
- `open_app` pide confirmación en el navegador, aplica una política de destinos y queda deshabilitado en servidor con `ARIA_SAFE_MODE=1`.
- Tests: `local-agent-policy.test.ts` (política, Origin y máscara) y `local-agent-http.test.ts` (servidor HTTP real en puerto efímero: 403 sin Origin, 401 sin token, `/apps` protegido, `/open` valida y lanza).

## Git

- Nunca se escribe directo en `main`: rama + PR + CI.
- Borrado de archivos sin carpetas completas ni `.github/workflows`, tope de 10 archivos.
- Ramas con nombre libre validadas (`isValidBranchName`/`validateBranch`), nunca la principal.
- Auto-fusión solo con CI en verde (o aviso explícito de "sin checks") e interruptor aparte `GITHUB_AUTO_MERGE`.

## Chat y herramientas

- El refactor del chat conservó **exactamente** el SSE actual (`chat-events.ts`).
- Bucle de herramientas: contexto recortado, `TOOL_ROUND_MAX_TOKENS = 1024`, `max_tokens` calculado desde el TPM free de Groq (8000 − 256).
- **Confirmación humana (FASE 4)**: `send_email`, las escrituras de GitHub (`github_create_pull_request`, `github_apply_patch`, `github_delete_file`, `github_merge_pull_request`) y `save_note` cuando sobrescribe una nota existente nunca se ejecutan en el bucle del modelo. `executeToolCall` devuelve `pending_confirmation` con un token HMAC-SHA256 (herramienta + hash de argumentos + caducidad de 2 min + nonce de un solo uso) que **no se envía al modelo**; solo la UI lo recibe y lo canjea en `POST /api/tools/confirm` tras el modal. El canal de correo sin UI excluye estas herramientas.
- **Modo seguro**: `ARIA_SAFE_MODE=1/true/yes/on` desactiva `send_email`, `save_note`, `open_app` y las escrituras de GitHub: se filtran de los esquemas ofrecidos al modelo y `executeToolCall` (y `/api/tools/confirm`) las bloquean igualmente. Las de solo lectura siguen activas.
- **Correo**: `EMAIL_ALLOWED_TO` es obligatoria; sin lista blanca (o vacía) `send_email` falla sin llamar a Resend. Los destinatarios se comparan sin distinguir mayúsculas/minúsculas.
- **Riesgo residual**: el registro de nonces usados vive en memoria del isolate; en producción el token es de un solo uso de facto por el TTL corto y el modal, pero dos isolates podrían aceptar el mismo token si se reenvía antes de caducar (requiere acceso autenticado al Worker).
- Los tests no hacen red ni usan BD real: todo con `vi.mock`.

## Enlaces

[[Inicio]] · [[Fases/Fase 7]] · [[Infraestructura]] · [[Datos y privacidad]]
