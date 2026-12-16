---
title: ARIA — Estado actual
tags: [aria, estado, versiones]
updated: 2026-12-16
---

# Estado actual

> [!tip] Fecha de corte
> 2026-12-16, rama `fix/dev-prisma-wasm` (main en `3314c7c`; la rama contiene main y suma Fase 8/9, limpieza de WhatsApp, OAuth, memoria explícita, M2 y **M3 de memoria**; el login real de GitHub ya está verificado en producción).

## Repositorio

- Rama de trabajo `fix/dev-prisma-wasm`, por delante de su `origin`. `main` está en `3314c7c` (merge del PR #35) y es ancestro de la rama; falta abrir/mergear el PR de este cierre. Últimos commits: `1430b42` (fix filtro de texto), `24e64f1` (docs M3 y checklist), `3847c0b` (M3 de memoria), `a11a0d4` (dependencias) y `b65bf83` (M2 de memoria). El detalle de **M3** está en [[Fases/Fase 4]].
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
| 4 | ✅ | Edición por id, `ChangeLog` y reversión; 2026-12-13: `save_memory`/`forget_memory` y embeddings tolerantes a fallos; 2026-12-14: M2 (memoria desde el chat, filtro/exportación y conflictos reversibles); 2026-12-15: M3 (búsqueda híbrida, dedupe con etiquetas, conflictos más finos y UX de archivar/borrar) |
| 5 | ❌ | Clasificador no construido: las regex bastaron |
| 6 | ❌ | `aria-v1` entrenado, evaluado, no mejora y borrado |
| 7 | 🟦 | Parte A/B y OAuth desplegados; login real de GitHub verificado el 2026-12-16; faltan pruebas de escritura en GitHub, GitLab y Google |

## Versiones instaladas

| Paquete | Versión |
|---|---|
| `next` | 16.4.6 |
| `@opennextjs/cloudflare` | 1.21.0 |
| `prisma` / `@prisma/client` | 7.10.1 |
| `react` | 18.3.x (aviso de deprecación para Next 17) |
| `tailwindcss` | 3.4.x |
| `wrangler` | 4.173.1 (antes 4.164.0) |
| `@types/node` | 24.19.5 |
| `vitest` | 5.1.2 |
| `uuid` | 11.1.1 |
| `react-syntax-highlighter` | 16.1.2 |

## Calidad

- Última corrida local (2026-12-16, Fase 1 de datos): `lint` ✅, `typecheck` ✅, `test:unit` ✅ (**60 archivos / 609 tests**) y `build` ✅. `build:worker` no se re-ejecutó en esta sesión. `test:integration` no se pudo ejecutar: no hay Docker ni `TEST_DATABASE_URL` en esta PC.
- Deploy del 2026-12-13 en Cloudflare (versión `0306d5af`), con `/api/health` en 200 y las rutas de WhatsApp/cron en 404.
- CI de #22, #23, #24, #26–#33: 3/3 checks en verde. #15, #16, #21 y los Dependabot #4–#7 y #10 también cerraron con 3/3.
- Variables usadas para validar: `DATABASE_URL=postgres://ci:ci@localhost:5432/ci` y `GROQ_API_KEY=x`.
- Auditoría actual (`npm audit --omit=dev`): **7 avisos** (3 altas de `effect` → `@prisma/config` → `prisma`; 4 moderadas de `terser` → `@node-minify/terser` → `@opennextjs/aws` → `@opennextjs/cloudflare`; 0 críticas). `npm audit fix --force` no es una opción: bajaría Prisma a 6.12 o OpenNext a 0.2.1. Las altas se resolverían con Prisma 8 RC, no autorizado; las moderadas dependen de que OpenNext actualice su cadena de minificación.

## Datos y piloto

- `data/lora/aria-chat.jsonl`: 15 turnos reales + 71 ejemplos sintéticos = 86 (ignorado por git).
- `data/traces/pilot.jsonl`: 34 trazas (30 LLM, 2 demo, 2 sin `meta.mode`); `data/traces/eval.jsonl`: 62 registros acumulados, se usa la última evaluación por traza. Ver [[Piloto/Trazas y evaluación]].
- Resultado acumulado: 30 trazas LLM → **21 `ci-passed`, 9 `ci-failed`**; resúmenes 14/14, tests 7/16.
- `data/lora/testgen-react/`: 16 ejemplos ReAct/CoT (7 aprobados + 9 correcciones), `12 train / 4 valid` por PR (estratificado), `manifest.json` con early stopping y auditoría limpia. Ignorado por git; se conserva como **smoke test de regresión** (v1).
- `data/lora/testgen-v2/gold.jsonl`: **42 ejemplos verificados** desde el historial git (58 tests agregados en 45 commits; 16 rechazados estáticamente: 10 `too-long`, 3 `unsafe-pattern`, 3 `code-fence`; 0 fallos de entorno/test), 31 grupos, 5 redacciones; `gold-manifest.json` auditable. Ignorado por git.
- Dataset v2 (`npm run pilot:dataset:v2 -- --dry`): **58 ejemplos** (42 `gold` / 16 `pilot`; 49 `ci-passed` / 9 `ci-failed`), **46 grupos**, split **37 train / 12 valid / 9 test**, auditoría limpia, línea base **7/16 (43,8 %)** y último commit procesado `3847c0b` (`gold`). Gate B bloqueado (58/300 ejemplos, 49/100 `ci-passed`, 21/75 en `valid`+`test`, 46/30 grupos): **no se entrena**. Ver [[Piloto/Trazas y evaluación]].

## Bloqueos

- **OAuth de GitHub: ✅ verificado en producción el 2026-12-16.** La app es una **GitHub App** (`ARIA`) y se agregó la Redirect URI pública a `Redirect URIs` (conservando `localhost`). El flujo completo `start → GitHub → callback → localStorage` entregó una sesión firmada (`provider: github`, usuario `PABLOESTRADA20`, vence el 2026-12-23) y `/api/conversations` respondió 200 con `Authorization: Bearer`. No se imprimió el token. La limpieza del token ante un 401 quedó verificada con un token alterado; no hay botón dedicado de cerrar sesión (ver [[Pendientes]]).
- Fase 7 en vivo: faltan `GITHUB_TOKEN` y `GITLAB_TOKEN`; Google OAuth sigue sin credenciales. Pendientes: `github_delete_file`, `github_merge_pull_request` con CI verde y GitLab lectura/escritura/MR/pipelines/auto-fusión.
- Deploy en Cloudflare verificado.
- 3 vulnerabilidades altas quedan en la cadena de Prisma (`effect`); solo se resolverían con Prisma 8 RC, que no está autorizado. Las 4 moderadas restantes son de la cadena de `terser` de OpenNext y no tienen parche compatible.
- Dependabot abiertos excluidos por la versión acordada o CI roja: #9 (`react-dom`, CI roja), #11 (`@types/node` 26), #12 (Tailwind 4). No se cierran sin autorización.
- Reindexación forzada no ejecutada aquí: sin Docker, `TEST_DATABASE_URL` ni cuota. El recuento vigente (215/215 y 1.344 trozos) ya está en `ROADMAP.md`; el comando es `npm run db:index-code -- --force`. Ver [[Pendientes]].
- Prueba en vivo de M3 pendiente: la búsqueda híbrida y la fusión de etiquetas están cubiertas con mocks, pero falta probarlas contra Postgres/Worker reales. El checklist de OAuth y pruebas en vivo está en [[Fases/Fase 7#Checklist de prueba en vivo]].
- **Gate B de IA propia bloqueado**: 58/300 ejemplos, 49/100 `ci-passed`, 21/75 en `valid`+`test` y 46/30 grupos (auditoría limpia). Fase 6 sigue cerrada; no se reabre hasta superar Gate B. Quedan 131 commits pendientes para el batch opt-in `pilot:batch -- --live`.

## Reglas operativas

1. Un commit por punto, mensaje en español, rama + PR, nunca `main` directo.
2. Todo cambio de comportamiento lleva tests nuevos en `tests/unit/` con Vitest y `vi.mock`; sin red ni BD real.
3. Después de cada punto: `lint`, `typecheck`, `test:unit`, `build`.
4. No desplegar, no tocar secretos reales, no subir Prisma a v7 sin permiso.
5. El dataset real nunca va a Hugging Face ni a un repo público; ver [[Datos y privacidad]].
