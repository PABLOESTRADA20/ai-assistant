---
title: ARIA — Estado actual
tags: [aria, estado, versiones]
updated: 2026-12-18
---

# Estado actual

> [!tip] Fecha de corte
> 2026-12-18, rama `fix/dev-prisma-wasm` (main en `3314c7c`; la rama contiene main y suma Fase 8/9, limpieza de WhatsApp, OAuth, memoria explícita, M2 y **M3 de memoria**; el login real de GitHub ya está verificado en producción).

## Repositorio

- Rama de trabajo `fix/dev-prisma-wasm`, por delante de su `origin`. `main` está en `3314c7c` (merge del PR #35) y es ancestro de la rama; falta abrir/mergear el PR de este cierre. Últimos commits: `12435cf` (Fase 1 de datos), `ecd60a5` (salida v2 y `--out=`), `ce27dfd` (cierre de Fase 2: `--per-file`, auditoría y Gate B) y el commit local de preparación de Fase 3 (`pilot:package`, cuaderno de tests y docs); sin push. El detalle de **M3** está en [[Fases/Fase 4]].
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
| 6 | ❌ | `aria-v1` (chat) entrenado, evaluado, no mejora y borrado; Fase 6 (chat general) sigue cerrada. El pipeline de datos superó Gate B (308 ejemplos) y la **Fase 3 de IA propia** (generador de tests) quedó autorizada el 2026-12-18, con cuaderno y paquete listos para Kaggle |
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

- Última corrida local (2026-12-18, preparación de Fase 3): `lint` ✅, `typecheck` ✅, `test:unit` ✅ (**61 archivos / 627 tests**) y `build` ✅. `build:worker` no se re-ejecutó en esta sesión. `test:integration` no se pudo ejecutar: no hay Docker ni `TEST_DATABASE_URL` en esta PC.
- Deploy del 2026-12-13 en Cloudflare (versión `0306d5af`), con `/api/health` en 200 y las rutas de WhatsApp/cron en 404.
- CI de #22, #23, #24, #26–#33: 3/3 checks en verde. #15, #16, #21 y los Dependabot #4–#7 y #10 también cerraron con 3/3.
- Variables usadas para validar: `DATABASE_URL=postgres://ci:ci@localhost:5432/ci` y `GROQ_API_KEY=x`.
- Auditoría actual (`npm audit --omit=dev`): **7 avisos** (3 altas de `effect` → `@prisma/config` → `prisma`; 4 moderadas de `terser` → `@node-minify/terser` → `@opennextjs/aws` → `@opennextjs/cloudflare`; 0 críticas). `npm audit fix --force` no es una opción: bajaría Prisma a 6.12 o OpenNext a 0.2.1. Las altas se resolverían con Prisma 8 RC, no autorizado; las moderadas dependen de que OpenNext actualice su cadena de minificación.

## Datos y piloto

- `data/lora/aria-chat.jsonl`: 15 turnos reales + 71 ejemplos sintéticos = 86 (ignorado por git).
- `data/traces/pilot.jsonl`: 281 trazas (265 `test-generation`, 16 de resumen de PR, 2 sin evaluar legacy); `data/traces/eval.jsonl`: 309 registros acumulados, se usa la última evaluación por traza.
- Resultado de la línea base del generador (pilot): **89/263 `ci-passed` (33,8 %)**.
- `data/lora/testgen-react/` (v1): 263 ejemplos ReAct/CoT (89 aprobados + 174 correcciones), `203 train / 60 valid` por grupo/PR, 65 grupos, 124 redacciones, `manifest.json` con early stopping y auditoría limpia. Ignorado por git; se conserva como **smoke test de regresión** de 2 vías.
- `data/lora/testgen-v2/gold.jsonl`: **45 ejemplos verificados** desde el historial git (62 tests agregados en 43 candidatos de 46 commits; 17 rechazos estáticos: 11 `too-long`, 3 `unsafe-pattern`, 3 `code-fence`; 0 fallos de entorno/test), 32 grupos, 8 redacciones; `gold-manifest.json` auditable. Ignorado por git; regenerado con `--limit=0` (sin eso trunca a 25 por defecto).
- Dataset v2 (`npm run pilot:dataset:v2 -- --dry`): **308 ejemplos** (45 `gold` / 263 `pilot`; 134 `ci-passed` / 174 `ci-failed`), **81 grupos** (51 train / 17 valid / 13 test), split **210 train / 60 valid / 38 test**, auditoría limpia, línea base **89/263 (33,8 %)** y último commit procesado `5c5a50d` (`pilot`). **Gate B LISTO** (308/300 ejemplos, 134/100 `ci-passed`, 98/75 en `valid`+`test`, 81/30 grupos). Ver [[Piloto/Trazas y evaluación]].
- Paquete de entrenamiento (`npm run pilot:package`): `data/lora/testgen-v2/kaggle/testgen-v2/` con `README.md`, `train.jsonl` (210), `valid.jsonl` (60) y `dataset-manifest.json` (hashes SHA-256: train `13f0ab02…`, valid `e89d2177…`); `test.jsonl` (38) se hashea pero **no se incluye**. Cuaderno nuevo `training/aria-testgen-kaggle.ipynb` para Kaggle (Llama 3.2 3B + LoRA `r=8`, `max_seq_length=4096`, early stopping `valid_loss`). Ignorado por git; ejecución en Kaggle pendiente.

## Bloqueos

- **OAuth de GitHub: ✅ verificado en producción el 2026-12-16.** La app es una **GitHub App** (`ARIA`) y se agregó la Redirect URI pública a `Redirect URIs` (conservando `localhost`). El flujo completo `start → GitHub → callback → localStorage` entregó una sesión firmada (`provider: github`, usuario `PABLOESTRADA20`, vence el 2026-12-23) y `/api/conversations` respondió 200 con `Authorization: Bearer`. No se imprimió el token. La limpieza del token ante un 401 quedó verificada con un token alterado; no hay botón dedicado de cerrar sesión (ver [[Pendientes]]).
- Fase 7 en vivo: faltan `GITHUB_TOKEN` y `GITLAB_TOKEN`; Google OAuth sigue sin credenciales. Pendientes: `github_delete_file`, `github_merge_pull_request` con CI verde y GitLab lectura/escritura/MR/pipelines/auto-fusión.
- Deploy en Cloudflare verificado.
- 3 vulnerabilidades altas quedan en la cadena de Prisma (`effect`); solo se resolverían con Prisma 8 RC, que no está autorizado. Las 4 moderadas restantes son de la cadena de `terser` de OpenNext y no tienen parche compatible.
- Dependabot abiertos excluidos por la versión acordada o CI roja: #9 (`react-dom`, CI roja), #11 (`@types/node` 26), #12 (Tailwind 4). No se cierran sin autorización.
- Reindexación forzada no ejecutada aquí: sin Docker, `TEST_DATABASE_URL` ni cuota. El recuento vigente (215/215 y 1.344 trozos) ya está en `ROADMAP.md`; el comando es `npm run db:index-code -- --force`. Ver [[Pendientes]].
- Prueba en vivo de M3 pendiente: la búsqueda híbrida y la fusión de etiquetas están cubiertas con mocks, pero falta probarlas contra Postgres/Worker reales. El checklist de OAuth y pruebas en vivo está en [[Fases/Fase 7#Checklist de prueba en vivo]].
- **IA propia — Gate B superado (2026-12-17) y Fase 3 autorizada (2026-12-18)**: 308/300 ejemplos, 134/100 `ci-passed`, 98/75 en `valid`+`test`, 81/30 grupos y auditoría limpia. El usuario autorizó iniciar la Fase 3 (LoRA del generador de tests) con el dataset v2; `pilot:package` y `training/aria-testgen-kaggle.ipynb` quedaron listos con el set `test` (38) reservado y sin tocar. **Pendiente**: ejecutar el entrenamiento en Kaggle (esta PC no tiene Python ni GPU libre) y luego la Fase 4 ciega (base vs LoRA vs Groq). **Fase 6 (chat general) sigue cerrada** y no se integra nada antes de medir. Quedan 499 variantes pendientes de `pilot:batch -- --live --per-file` si se quiere ampliar el dataset. Commit local sin push ni deploy.
- **Cuota Groq del acopio**: en el free tier `qwen/qwen3.8-27b` limita 100 RPD/día (ventana móvil) y `gpt-oss-120b`/`gpt-oss-20b` topan 200.000 TPD/día; se usaron lotes reanudables con `--max-tokens=3000` para los `gpt-oss`.

## Reglas operativas

1. Un commit por punto, mensaje en español, rama + PR, nunca `main` directo.
2. Todo cambio de comportamiento lleva tests nuevos en `tests/unit/` con Vitest y `vi.mock`; sin red ni BD real.
3. Después de cada punto: `lint`, `typecheck`, `test:unit`, `build`.
4. No desplegar, no tocar secretos reales, no subir Prisma a v7 sin permiso.
5. El dataset real nunca va a Hugging Face ni a un repo público; ver [[Datos y privacidad]].
