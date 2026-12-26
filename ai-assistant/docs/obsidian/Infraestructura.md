---
title: ARIA — Infraestructura
tags: [aria, infra, build, ci]
updated: 2026-12-26
---

# Infraestructura

## Stack

Next 16.5.3 · React 18.3.x · Tailwind 3.4.x · Prisma 7.10.1 · OpenNext 1.21.2 · wrangler 4.177.0 · three 0.188.0 · Vitest 5.1.2 · ESLint 9.39.5 · @types/node 24.19.5.

## Runtime y build

- Producción corre en **workerd** (Cloudflare Workers). `npm run preview` usa el mismo runtime; con Prisma 7 el módulo es `query_compiler_fast_bg.wasm`, y `next dev`/`next start` siguen sin resolverse fuera de workerd.
- `npm run build:worker` centraliza el build de OpenNext y el parche WASM (16 imports); ya no hace falta `--dangerouslyUseUnsupportedNextVersion`. `next dev`/`next build` usan `--webpack` porque `next.config.js` externaliza el WASM, y `npm run lint` usa la CLI de ESLint 9.
- Acceso: la app **no tiene login propio**. El Worker (`worker-entry.mjs`) exige **HTTP Basic Auth** (usuario `aria` + `ARIA_BASIC_AUTH_PASSWORD`) antes de ejecutar OpenNext; `wrangler.jsonc` usa `assets.run_worker_first: true` para que hasta los estáticos pasen por el guard. Sin clave, el Worker responde 503; el deploy falla cerrado si falta el secret `ARIA_BASIC_AUTH_PASSWORD` (mínimo 12 caracteres) en GitHub. **Desplegado el 2026-12-25** (`e7423bf`, workflow `Deploy` en verde; luego `b111058` tras el PR #44 con redeploy en verde): producción devuelve 401 con `WWW-Authenticate: Basic realm="ARIA", charset="UTF-8"` y `Cache-Control: no-store` sin credenciales o con clave incorrecta.

## CI

Tres checks: `Lint, typecheck, unit tests and build`, `Integration tests (Postgres)` y `Audit (no bloqueante)`. Validaciones locales con `DATABASE_URL=postgres://ci:ci@localhost:5432/ci` y `GROQ_API_KEY=x`. Última corrida local (2026-12-25, tras el PR #44): **61 archivos / 600 tests** unitarios en verde con Next 16.5.3 y OpenNext 1.21.2; `build:worker` parchea los 16 imports WASM y compila el Worker. El 2026-12-22, con Basic Auth en el Worker, `wrangler deploy --dry-run` validó el bundle con `worker-entry.mjs` y `wrangler dev` local confirmó 401 sin credenciales, 200 con credenciales y el desafío Basic en `/`, `/api/health`, `/icon.svg`, `/cyberpunk-bg` y `/descargar.html`. El PR #40 tuvo CI **4/4 en verde** sobre `9f7f3a7`, se fusionó en `e7423bf` y el deploy del 2026-12-25 (run `51862830446`) quedó en verde; `Build PC` y `Build APK` también. El PR #44 de Dependabot tuvo CI **4/4 en verde** sobre `40aad86`, se fusionó en `b111058` y el redeploy (run `51867857839`) también quedó en verde. M3 y Basic Auth ya están desplegados; en producción se verificó 401 sin credenciales o con clave incorrecta en `/`, `/api/health`, `/api/ready`, `/icon.svg`, `/descargar.html`, `/cyberpunk-bg?bg=0` y `/desktop/ARIA-Windows-x64.zip`. Historial: deploy del 2026-12-13 verificado (versión `0306d5af`, `/api/health` 200, rutas retiradas de WhatsApp/cron 404).

## Variables de entorno (solo nombres, nunca valores)

`DATABASE_URL`, `GROQ_API_KEY`, `GITHUB_TOKEN`, `GITLAB_TOKEN`, `BITBUCKET_TOKEN`, `GITHUB_AUTO_MERGE`, `GITHUB_WRITE_ENABLED`, `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_API_TOKEN`, `EMBEDDING_PROVIDER`, `ARIA_ALLOW_ANY`, `ARIA_BASIC_AUTH_PASSWORD`. Secret obligatorio del deploy en GitHub: `ARIA_BASIC_AUTH_PASSWORD` (mínimo 12 caracteres; se publica con `wrangler secret put`). Ya no se usan `ARIA_ACCESS_TOKEN`, `CLOUDFLARE_ACCESS_ENABLED`, `ARIA_SESSION_SECRET`, `ARIA_OAUTH_REDIRECT_BASE` ni `GITHUB_OAUTH_*`/`GOOGLE_OAUTH_*`; el 2026-12-25 se borraron del Worker los secrets obsoletos del login retirado y se quitaron las variables OAuth viejas de `.env.local`; el 2026-12-26 se limpió también `.dev.vars`.

> [!danger] Secretos
> `.env`, `.env.local` y `.dev.vars` contienen secretos reales. No imprimirlos, no commitearlos, no pegarlos en trazas ni en este vault.

## Vault de Obsidian

`npm run docs:vault` copia `README.md`, `ROADMAP.md` y `REPO_MAP.md` al vault del cerebro (`ARIA/Repositorio ai-assistant/`) y los indexa en `VaultNote`. Sin vector, el cerebro no los inyecta (0,17 < umbral 0,4). `reindexVaultEmbeddings` omite notas sin cambios; `force=1` / `--force` lo fuerza.

## Pendiente de infraestructura

`npm run preview` no se pudo abrir aquí porque OpenNext pide sesión de Cloudflare. Auditoría actual (tras #44): **8 vulnerabilidades** (4 altas: `effect` → `@prisma/config` → `prisma` y `mysql2` transitiva de `prisma`; 4 moderadas de `terser` vía OpenNext; 0 críticas). `npm audit fix --force` propone downgrades rotos y no se aplica. Ver [[Pendientes]].

## Enlaces

[[Inicio]] · [[Seguridad]] · [[Comandos]] · [[Fuentes]]
