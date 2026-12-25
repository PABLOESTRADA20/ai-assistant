---
title: ARIA - Seguridad
tags: [aria, seguridad, auth, basic-auth]
updated: 2026-12-22
---

# Seguridad

## Acceso

- La app **no tiene pantalla de login propia, OAuth ni sesión firmada dentro del código**. El Worker (`worker-entry.mjs`) exige **HTTP Basic Auth** antes de ejecutar OpenNext: el navegador muestra su cartel nativo y el usuario enviado es siempre `aria`.
- La clave vive en el secret `ARIA_BASIC_AUTH_PASSWORD` del Worker (y en `.dev.vars` para `npm run preview` / `wrangler dev`). `app/lib/basic-auth.ts` compara `usuario:clave` con SHA-256 en tiempo constante; sin clave configurada (o solo espacios) responde **503 fail-closed**, y sin credenciales o con credenciales incorrectas responde **401** con `WWW-Authenticate: Basic realm="ARIA", charset="UTF-8"` y `Cache-Control: no-store`.
- `wrangler.jsonc` apunta `main` a `worker-entry.mjs` y activa `assets.run_worker_first: true` con `html_handling: "none"` y `not_found_handling: "none"`: así pasan por el guard también los archivos de `public/` (incluido el ZIP de escritorio) y `/cyberpunk-bg`, no solo la web y `/api/*` + SSE.
- El deploy es **fail-closed**: `.github/workflows/deploy.yml` exige el secret de GitHub `ARIA_BASIC_AUTH_PASSWORD` (mínimo 12 caracteres) y aborta si falta; cuando existe lo publica en el Worker con `wrangler secret put`.
- En `next dev` / `next start` local no hay Basic Auth: la protección vive solo en el Worker. La app móvil (`mobile/`) guarda la clave y la manda como `Authorization: Basic`; el WebView de la escena 3D reenvía la cabecera y responde al desafío HTTP.
- **Historial**: hasta el 2026-12-21 la app exigió `ARIA_ACCESS_TOKEN` u OAuth propio (Fase 7); ese día se retiraron `app/lib/auth.ts`, `auth-client.ts`, `oauth.ts`, `app/api/auth/*`, `LoginScreen` y las variables asociadas. El 2026-12-22 se descartó **Cloudflare Access** (Zero Trust pide datos de pago aunque el plan sea Free) y se implementó el Basic Auth propio. Ver [[Fases/Fase 7]] y [[Pendientes]].

## Agente local

- Bloquea ejecutables **por ruta** aunque `ARIA_ALLOW_ANY=1`; esa variable solo permite comandos sueltos del PATH.
- `open_app` pide confirmación y aplica una política de destinos.

## Git

- Nunca se escribe directo en `main`: rama + PR + CI.
- Borrado de archivos sin carpetas completas ni `.github/workflows`, tope de 10 archivos.
- Ramas con nombre libre validadas (`isValidBranchName`/`validateBranch`), nunca la principal.
- Auto-fusión solo con CI en verde (o aviso explícito de "sin checks") e interruptor aparte `GITHUB_AUTO_MERGE`.

## Chat y herramientas

- El refactor del chat conservó **exactamente** el SSE actual (`chat-events.ts`).
- Bucle de herramientas: contexto recortado, `TOOL_ROUND_MAX_TOKENS = 1024`, `max_tokens` calculado desde el TPM free de Groq (8000 − 256).
- Los tests no hacen red ni usan BD real: todo con `vi.mock`.

## Enlaces

[[Inicio]] · [[Fases/Fase 7]] · [[Infraestructura]] · [[Datos y privacidad]]
