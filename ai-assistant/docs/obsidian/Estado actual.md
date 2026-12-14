---
title: ARIA — Estado actual
tags: [aria, estado, versiones]
updated: 2026-12-14
---

# Estado actual

> [!tip] Fecha de corte
> 2026-12-14, rama `fix/dev-prisma-wasm` (main en `3314c7c`; la rama contiene main y suma Fase 8/9, limpieza de WhatsApp, OAuth, memoria explícita y M2 de memoria).

## Repositorio

- Rama de trabajo `fix/dev-prisma-wasm`, por delante de su `origin`. `main` está en `3314c7c` (merge del PR #35) y es ancestro de la rama; falta abrir/mergear el PR de este cierre. Últimos commits: `ac37238` (memoria explícita), `b6ad251` (callback OAuth canónica) y `92495ed` (limpieza de WhatsApp/Meta). El cierre **M2 de memoria** se documenta en [[Fases/Fase 4]].
- Deploy verificado el 2026-12-13 (versión `0306d5af`): `/api/health` → 200; `/api/whatsapp/webhook` y `/api/cron/daily-summary` → 404.
- Las ramas ya fusionadas no se borran: `feat/piloto-signal-quality`, `fix/audit-idempotente`, `feat/testgen-dataset`, `feat/oauth-fase7` y el resto siguen vivas.
- PRs fusionados con **merge commit**: #3 → `59974dc`, #13 → `c1ea9e3`, #14 → `eb68f0b`, #17 → `c69e070`, #18 → `58250b7`, #19 → `3530f64`, #20 → `1e66de9`, #21 → `1ea90f0`, #16 → `af0032b`, #15 → `b795264`, #22 → `527137b`, #23 → `a835beb`, #24 → `93269a9`, #26 → `d3f64ea`, #27 → `d0c2557`, #28 → `fda75f9`, #29 → `41042bb`, #30 → `2bc43c6`. Ver [[Registro de PRs]].
- Dependabot revisado: #15 y #16 fusionados con CI verde; #4–#7/#9–#12 quedan sin fusionar (saltos mayores superados o CI roja), #8 cerrado. Ver [[Pendientes]].

## Fases

| Fase | Estado | Nota |
|---|---|---|
| 0 | ✅ | RAM 16 GB, `maxWorkers: 4`, −53 % RAM en tests |
| 1 | ✅ | Parches exactos, PR real #1 en `web_anime` |
| 2 | ✅ | CI consultada antes de decir "listo" |
| 3 | ✅ | Índice completo; detalle de recuentos en [[Fases/Fase 3]] |
| 4 | ✅ | Edición por id, `ChangeLog` y reversión; 2026-12-13: `save_memory`/`forget_memory` y embeddings tolerantes a fallos; 2026-12-14: M2 (memoria desde el chat, filtro/exportación y conflictos reversibles) |
| 5 | ❌ | Clasificador no construido: las regex bastaron |
| 6 | ❌ | `aria-v1` entrenado, evaluado, no mejora y borrado |
| 7 | 🟦 | Parte A/B y OAuth desplegados; la OAuth App aún tiene la callback en `localhost`, falta cambiarla y probar el login real |

## Versiones instaladas

| Paquete | Versión |
|---|---|
| `next` | 15.5.29 |
| `@opennextjs/cloudflare` | 1.20.17 |
| `prisma` / `@prisma/client` | 6.19.3 |
| `react` | 18 |
| `tailwindcss` | 3.4.x |
| `wrangler` | 4.164.0 (antes 4.158.0 y 4.130.0) |
| `@types/node` | 24.19.1 |
| `vitest` | 5.1.0 |

## Calidad

- Última corrida local: `lint` ✅, `typecheck` ✅, `test:unit` ✅ (**55 archivos / 560 tests**), `build` ✅ y `build:worker` ✅ (16 imports WASM parcheados).
- Deploy del 2026-12-13 en Cloudflare (versión `0306d5af`), con `/api/health` en 200 y las rutas de WhatsApp/cron en 404.
- CI de #22, #23, #24, #26–#33: 3/3 checks en verde. #15, #16, #21 y los Dependabot #4–#7 y #10 también cerraron con 3/3.
- Variables usadas para validar: `DATABASE_URL=postgres://ci:ci@localhost:5432/ci` y `GROQ_API_KEY=x`.
- Auditoría actual (`npm audit --omit=dev`): **17 avisos** (1 crítica de `cross-spawn` en build/Windows, 6 altas: `ws`, `miniflare`, `wrangler`, `effect`, `prisma` y `@prisma/config`; 10 moderadas). No se actualizaron las dependencias en M2; Prisma 8 RC no está autorizado.

## Datos y piloto

- `data/lora/aria-chat.jsonl`: 15 turnos reales + 71 ejemplos sintéticos = 86 (ignorado por git).
- `data/traces/pilot.jsonl`: 34 trazas (30 LLM, 2 demo, 2 sin `meta.mode`); `data/traces/eval.jsonl`: 62 registros acumulados, se usa la última evaluación por traza. Ver [[Piloto/Trazas y evaluación]].
- Resultado acumulado: 30 trazas LLM → **21 `ci-passed`, 9 `ci-failed`**; resúmenes 14/14, tests 7/16.
- `data/lora/testgen-react/`: 16 ejemplos ReAct/CoT (7 aprobados + 9 correcciones), `12 train / 4 valid` por PR (estratificado), `manifest.json` con early stopping y auditoría limpia. Ignorado por git; ver [[Piloto/Trazas y evaluación]].

## Bloqueos

- **OAuth de GitHub:** el código ya usa la callback canónica y producción está desplegada. La OAuth App tiene registrada `http://localhost:3000/api/auth/oauth/callback`; hay que cambiarla a `https://ai-assistant.pablo-maximiliano-cocio-estrada.workers.dev/api/auth/oauth/callback` y confirmar que `GITHUB_OAUTH_ALLOWED_LOGIN` sea el usuario real de GitHub. Sin eso, GitHub responde `redirect_uri_mismatch`.
- Fase 7 en vivo: faltan `GITHUB_TOKEN` y `GITLAB_TOKEN`; Google OAuth sigue sin credenciales. El flujo OAuth de GitHub está cubierto con mocks y probado hasta el canje.
- Deploy en Cloudflare verificado.
- 5 vulnerabilidades altas pendientes de aplicar los saltos ya autorizados (Prisma 7 / Next 16).
- Dependabot abiertos excluidos por la versión acordada o CI roja: #9 (`react-dom`, CI roja), #11 (`@types/node` 26), #12 (Tailwind 4). No se cierran sin autorización.
- Reindexación forzada no ejecutada aquí: sin Docker, `TEST_DATABASE_URL` ni cuota. El recuento vigente (215/215 y 1.344 trozos) ya está en `ROADMAP.md`; el comando es `npm run db:index-code -- --force`. Ver [[Pendientes]].

## Reglas operativas

1. Un commit por punto, mensaje en español, rama + PR, nunca `main` directo.
2. Todo cambio de comportamiento lleva tests nuevos en `tests/unit/` con Vitest y `vi.mock`; sin red ni BD real.
3. Después de cada punto: `lint`, `typecheck`, `test:unit`, `build`.
4. No desplegar, no tocar secretos reales, no subir Prisma a v7 sin permiso.
5. El dataset real nunca va a Hugging Face ni a un repo público; ver [[Datos y privacidad]].
