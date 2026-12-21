---
title: ARIA — Infraestructura
tags: [aria, infra, build, ci]
updated: 2026-12-21
---

# Infraestructura

## Stack

Next 16.4.6 · React 18.3.x · Tailwind 3.4.x · Prisma 7.10.1 · OpenNext 1.21.0 · wrangler 4.173.1 · Vitest 5.1.2 · ESLint 9.39.5 · @types/node 24.19.5.

## Runtime y build

- Producción corre en **workerd** (Cloudflare Workers). `npm run preview` usa el mismo runtime; con Prisma 7 el módulo es `query_compiler_fast_bg.wasm`, y `next dev`/`next start` siguen sin resolverse fuera de workerd.
- `npm run build:worker` centraliza el build de OpenNext y el parche WASM (16 imports); ya no hace falta `--dangerouslyUseUnsupportedNextVersion`. `next dev`/`next build` usan `--webpack` porque `next.config.js` externaliza el WASM, y `npm run lint` usa la CLI de ESLint 9.
- Acceso: la app **no tiene login propio**. Cloudflare Access protege el Worker en el borde; el deploy falla cerrado si la variable de repositorio `CLOUDFLARE_ACCESS_ENABLED` no es `true`.

## CI

Tres checks: `Lint, typecheck, unit tests and build`, `Integration tests (Postgres)` y `Audit (no bloqueante)`. Validaciones locales con `DATABASE_URL=postgres://ci:ci@localhost:5432/ci` y `GROQ_API_KEY=x`. Última corrida local (2026-12-21, retirando login/OAuth): **60 archivos / 588 tests** unitarios en verde con OpenNext 1.21.0; `build:worker` parchea los 16 imports WASM y compila el Worker. Deploy del 2026-12-13 verificado (versión `0306d5af`): `/api/health` 200 y las rutas retiradas de WhatsApp/cron 404. M3 y el cambio a Cloudflare Access aún no están desplegados.

## Variables de entorno (solo nombres, nunca valores)

`DATABASE_URL`, `GROQ_API_KEY`, `GITHUB_TOKEN`, `GITLAB_TOKEN`, `BITBUCKET_TOKEN`, `GITHUB_AUTO_MERGE`, `GITHUB_WRITE_ENABLED`, `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_API_TOKEN`, `EMBEDDING_PROVIDER`, `ARIA_ALLOW_ANY`. Variable de repositorio exigida por el deploy: `CLOUDFLARE_ACCESS_ENABLED=true`. Ya no se usan `ARIA_ACCESS_TOKEN`, `ARIA_SESSION_SECRET`, `ARIA_OAUTH_REDIRECT_BASE` ni `GITHUB_OAUTH_*`/`GOOGLE_OAUTH_*`.

> [!danger] Secretos
> `.env`, `.env.local` y `.dev.vars` contienen secretos reales. No imprimirlos, no commitearlos, no pegarlos en trazas ni en este vault.

## Vault de Obsidian

`npm run docs:vault` copia `README.md`, `ROADMAP.md` y `REPO_MAP.md` al vault del cerebro (`ARIA/Repositorio ai-assistant/`) y los indexa en `VaultNote`. Sin vector, el cerebro no los inyecta (0,17 < umbral 0,4). `reindexVaultEmbeddings` omite notas sin cambios; `force=1` / `--force` lo fuerza.

## Pendiente de infraestructura

`npm run preview` no se pudo abrir aquí porque OpenNext pide sesión de Cloudflare. Auditoría tras actualizar OpenNext/Wrangler/uuid: **7 vulnerabilidades** (3 altas de `effect` vía `@prisma/config` → `prisma`, 4 moderadas de `terser` vía OpenNext, 0 críticas). `npm audit fix --force` propone downgrades rotos y no se aplica. Ver [[Pendientes]].

## Enlaces

[[Inicio]] · [[Seguridad]] · [[Comandos]] · [[Fuentes]]
