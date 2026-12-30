---
title: ARIA — Cronología
tags: [aria, historia, linea-de-tiempo]
updated: 2026-12-26
---

# Cronología

> [!info] Cómo leerla
> Cada entrada enlaza con la nota desarrollada. Los PRs locales están detallados en [[Registro de PRs]].

## 2026-10-14 — arranque

- [[Fases/Fase 0|Ajustes del PC]]: RAM confirmada (2×8 GB, 8C/12T), `.wslconfig`, `webpackMemoryOptimizations`, `maxWorkers: 4`. Tests: pico 790 → 373 MB (−53 %).
- [[Fases/Fase 1|Parches]] y [[Fases/Fase 2|CI]]: `github_apply_patch`, `github_get_check_runs`, tope de 2 correcciones.
- Aceptación en vivo sobre `PABLOESTRADA20/web_anime`: PR #1, diff `+2/−0`, `main` intacta, fallo de CI preexistente reportado sin parchear.
- Decisión: el modelo propio pasa a opcional y al final; [[Fases/Fase 5|clasificador]] y [[Fases/Fase 6|LoRA]] quedan para después.

## 2026-10-15 — datos auditados

- [[Fases/Fase 4|Memorias y notas]]: `update_memory`, `update_cloud_note`, `ChangeLog`, `revert_change`, límite de 30 cambios/min (contenido de memoria hasta 4000 caracteres).
- Prueba en vivo desde el Worker local (`npm run preview`, workerd) con SSE: destapó que `recall_memory` no devolvía `id` y que "editá mi nota" no ofrecía la herramienta. Ambos corregidos, junto con el voseo `recordás`.

## 2026-10-16 — descartes y decisiones grandes

- [[Fases/Fase 5|Clasificador descartado]]: sonda con 34 frases → 4 fallos morfológicos, 0 falsos positivos; 25 schemas costaban 4.777 tokens. Se ampliaron las regex con `(?!\w)`.
- [[Fases/Fase 7|Fase 7]]: el usuario decide fusión solo tras CI, borrado, ramas libres, GitHub + GitLab + OAuth, uso single-user.
- [[Fases/Fase 6|LoRA reabierta]]: la verificación inicial era falsa (miró sufijos `-lora`); el facet `?capabilities=LoRA` lista 9 bases, incluidas Qwen 32B.
- Puente [[Infraestructura#Vault de Obsidian|documentación → vault]] (`npm run docs:vault`) y reindexado incremental del vault.

## 2026-10-30 — índice y endurecimiento

- [[Fases/Fase 3|Índice]]: 203/203 ficheros, 1.229 trozos; `REPO_MAP.md` excluido del autoíndice; `search_code` validado contra Postgres con `npm run db:smoke-code`.
- Serving LoRA en vivo: bases `-lora` y adaptadores propios responden 200; los públicos `cf-public-*` siguen en 500.
- Cuaderno de Kaggle completo; PR #3 de [[Seguridad|endurecimiento]] (12 commits) y `wrangler@4.158.0`.

## 2026-11-02 — dataset e índice cerrados

- [[Fases/Fase 6|Dataset]]: 15 reales + 71 sintéticos = 86 ejemplos, con `scrubText` (1 IP anonimizada, 0 secretos).
- [[Fases/Fase 3|Índice]]: 204/204 ficheros y 1.245 trozos; pasada sin cambios con `embeddings.api: 0`.
- Más adelante, un arreglo del chunker (ignorar llaves dentro de regex literales) obligó a reindexar: 215 ficheros / 1.344 trozos / 155 con símbolos / 0 fallos.

## 2026-11-13 — Fase 6 descartada

- Entrenamiento en Kaggle, adaptador `aria-v1` subido a Cloudflare y evaluado con 24 casos nuevos × 2 prompts × base/LoRA = 96 generaciones y 48 comparaciones ciegas.
- Base ganó 16–7–1 y 11–9–4. El LoRA perdió corrección/completitud y repitió líneas; se borró. PR #14 documenta el descarte. Ver [[Fases/Fase 6]].

## 2026-11-19/20 — piloto con veredicto

- PR #17: trazas deterministas (`pilot:demo`) con `TraceSink` inyectable; 18 tests nuevos.
- PR #18: cliente Groq opt-in (`--live`, `scrubText` antes de enviar, `fetch` inyectable); 14 tests nuevos. `gpt-oss-20b` falló con `Tool choice is none...` → se usa `qwen/qwen3.8-27b`.
- PR #19: `pilot:eval` con rúbrica 0-5, filtros de seguridad y worktree temporal; 10 tests nuevos. Primera corrida: 4 trazas → 1 aprobada, 3 rechazadas.

## 2026-11-23 — lote de PRs reales

- PR #20: `--ref=<commit>` para tomar diffs de PRs fusionados y reintento de 429/5xx; 2 tests nuevos.
- Se generaron 6 trazas de #17/#18/#19 con veredicto `ci-passed`; `pilot:eval` evaluó 10 trazas: 6 aprobadas y 4 rechazadas.
- Por tarea: resúmenes **4/4**, tests generados **2/6**. El fallo de #19 fue inventar `evaluatePilot` en vez de `evaluateTestProposal`.
- Conclusión: construir el dataset ReAct/CoT para el **generador de tests** con held-out y early stopping; Fase 6 permanece cerrada. Ver [[Piloto/Trazas y evaluación]].

## 2026-11-24 — errores generales y deuda

- `next dev` / `next start` dejaron de buscar el WASM en `.next/server`: el externalizado es solo del build del worker (`scripts/next-wasm.cjs`).
- `github_get_check_runs` distingue PR recién abierto (`pending`, `checks_registered:false`) de repo sin CI (`none`); la auto-fusión espera.
- `tests/integration/changelog.test.ts` cubre el SQL crudo de [[Fases/Fase 4]]; `npm run db:index-code -- --force` permite reindexar tras cambiar el troceador.
- `ROADMAP.md` y [[Fases/Fase 3]] quedan con el recuento real 215/215 y 1.344 trozos.
- Dependabot #15 y #16 fusionados con CI verde: Next 15.5.29, OpenNext 1.20.17, Prisma 6.19.3, wrangler 4.164.0, Vitest 5.1.0. Auditoría: 18 avisos (5 altas siguen bloqueadas por Prisma 7/Next 16).
- PR #22 fusionado en `527137b` con CI 3/3; PR #23 ajustó la documentación en `a835beb`; `main` sigue limpio y las ramas no se eliminan.
- Fase 7: OAuth de GitHub/Google en código (sesiones firmadas, state anti-CSRF, lista blanca de un usuario y botones en el login) con tests mockeados. PR #24 fusionado en `93269a9` con CI 3/3; falta probarlo con credenciales reales; ver [[Fases/Fase 7]].
- Dataset ReAct/CoT del generador de tests: 6 ejemplos con split por PR y early stopping, 4 fallos convertidos en correcciones; PR #26 fusionado en `d3f64ea`. Ajuste posterior: `valid` estratificado (4 train / 2 valid). Ver [[Piloto/Trazas y evaluación]]; Fase 6 sigue cerrada.

## 2026-11-25 — cierre del dataset y deuda de dependencias

- PR #27 fusionado en `d0c2557` con CI 3/3: `valid` estratificado (4 train / 2 valid, un aprobado y un fallo) y `--max-output-chars` aplicado de verdad; 532 tests en verde.
- Dependabot #4–#7 (Actions) y #10 (dotenv 18) fusionados con CI 3/3. Quedan abiertos #9 (CI roja), #11 (`@types/node` 26) y #12 (Tailwind 4), excluidos por las versiones acordadas.
- Auditoría previa: 18 avisos (5 altas, 13 moderadas, 0 críticas). El usuario autorizó explícitamente Prisma 7 y Next 16; ambos saltos se ejecutaron el mismo día.
- PR #32 (`25ab567`) subió Prisma a 7.10.1 (17 avisos, 4 altas). PR #33 (`4c0f9e4`) regeneró el cliente desde cero: desapareció `wasm.js`/`query_engine_bg.wasm`, los imports pasaron a `generated/prisma/client` y el parche de WASM reescribe `query_compiler_fast_bg.wasm?module` (16 imports). Ambos con CI 3/3.
- Salto a Next 16.4.6 con ESLint 9 y webpack explícito: `next lint` desapareció, se migró a `eslint.config.mjs`, React 18 se mantiene (aviso de deprecación para Next 17) y OpenNext 1.20.17 sigue sirviendo sin bandera. Auditoría final: 10 avisos (3 altas de `effect` vía `@prisma/config`, 7 moderadas, 0 críticas).
- 20 trazas LLM nuevas sobre commits reales con la clave local; total 30 → 21 aprobadas / 9 rechazadas (tests 7/16, resúmenes 14/14).
- PR #29 (`41042bb`) reforzó el prompt anti-invención y añadió la auditoría del dataset; PR #30 (`2bc43c6`) corrigió el falso positivo de rutas ya anonimizadas. Ambos con CI 3/3 y 538 tests en verde. Dataset final: 16 ejemplos, `12 train / 4 valid`, auditoría limpia.

## 2026-12-13 — limpieza de WhatsApp, memoria explícita y login de GitHub

- WhatsApp/Meta eliminado por completo (webhook, envío, parseo, dedupe, resumen diario, cron y worker propio). Producción verifica `/api/whatsapp/webhook` y `/api/cron/daily-summary` → 404; `/api/health` → 200.
- Memoria: `save_memory` y `forget_memory` (archiva, reversible), detección de intención con voseo, extracción de órdenes explícitas y guardado tolerante a fallos de embedding. La heurística local cubre turnos sin cuota de Groq.
- OAuth: `redirectUriFor()` ya no agrega `?provider=`; el proveedor sale de `state`. El login seguía fallando porque la OAuth App tiene registrada `http://localhost:3000/api/auth/oauth/callback`; el canje con la URL pública devuelve `redirect_uri_mismatch` y con la de localhost `bad_verification_code`.
- Deploy de la versión `0306d5af`. Tests: 53 archivos / 548 unitarios; `build` y `build:worker` en verde.
- Pendiente único de OAuth: cambiar la callback de la OAuth App a `https://ai-assistant.pablo-maximiliano-cocio-estrada.workers.dev/api/auth/oauth/callback` y probar el login real.

## 2026-12-14 — M2 de memoria

- Chat: botón **Memoria** en cada respuesta de ARIA con editor inline (contenido, categoría, importancia) y `source: 'chat'`.
- Inspector: selector semántica/texto, `q` con `contains` insensible sobre contenido/fuente, exportación JSON de lo visible y restauración de archivados.
- Conflictos conservadores al guardar: similitud ≥ 0,82 + negación o marca de cambio; solo avisa y permite archivar la anterior, nunca borra ni archiva sola.
- Archivos nuevos: `app/lib/memory-meta.ts`, `app/lib/memory-export.ts`, `app/components/MemoryConflicts.tsx`; tests de conflictos, filtro y exportación.
- Tests: **55 archivos / 560 unitarios**; `lint`, `typecheck` y `build` en verde. Sin deploy ni push en esta sesión.

## 2026-12-15 — M3 de memoria y dependencias

- Búsqueda híbrida: `searchMemoriesHybrid` corre en paralelo la vía vectorial y la léxica en español (`ts_rank_cd`), funde por id con `orFuse` y marca cada memoria con `match: 'semantic' | 'text' | 'both'`. La usan `recall_memory` y `/api/memory/search`.
- Degradación: si Workers AI no puede calcular el embedding, la búsqueda sigue solo con la vía léxica. Los helpers puros se movieron a `app/lib/search-fusion.ts`; `brain.ts` los reexporta para no romper consumidores.
- Dedupe: al reforzar una memoria casi idéntica (≥ 0,92) se unen las etiquetas (máx. 8) y se devuelve `merged: true`; la API, el chat y el Inspector lo muestran.
- Conflictos: "sin" y "no solo" dejan de contar como negación; se reconocen cambios con verbos ("me mudé", "dejé de", "cambié", "pasé a/de", "empecé/comencé a", "renuncié", "terminé"). Sigue sin archivar nada automáticamente.
- Inspector: el filtro de texto busca con debounce de 350 ms mientras se escribe; cada tarjeta indica si vino por semántica, texto o ambas y permite Archivar (reversible) o Borrar definitivamente.
- Dependencias: OpenNext 1.21.0, Wrangler 4.173.1, Vitest 5.1.2, uuid 11.1.1, `react-syntax-highlighter` 16.1.2 y ajustes menores de tipos/PostCSS/tsx. Se quitó `@types/uuid` (uuid 11 trae tipos). Auditoría: **10 → 7 avisos** (3 altas de Prisma/effect, 4 moderadas de terser/OpenNext, 0 críticas), sin forzar downgrades.
- Tests: **56 archivos / 568 unitarios**; `lint`, `typecheck`, `build` y `build:worker` en verde. `test:integration` no corrió por falta de Postgres/Docker. Sin deploy ni push.

## 2026-12-16 — login real de GitHub en producción

- GitHub App `ARIA`: el usuario agregó `https://ai-assistant.pablo-maximiliano-cocio-estrada.workers.dev/api/auth/oauth/callback` a **Redirect URIs** conservando `localhost`, y completó el login en el navegador.
- Verificación en vivo sin imprimir el token: `/api/auth` devolvió `required: true` y `providers: ['github']`; `/api/auth/oauth/start?provider=github` redirigió a GitHub con la callback pública; el callback entregó una sesión firmada en `localStorage` (`provider: github`, usuario `PABLOESTRADA20`, vence el 2026-12-23) y `GET /api/conversations` con `Authorization: Bearer` respondió 200.
- Limpieza de sesión: al alterar el token local, `/api/conversations` devolvió 401, la app borró `aria_access_token` de `localStorage` y mostró el login; se restauró la sesión original (200 de nuevo). No hay botón visible de cerrar sesión: anotado en [[Pendientes]] como mejora.
- Documentación actualizada (README, ROADMAP, vault). Sin deploy, sin push y sin cambios de código; M3 sigue sin desplegar y faltan las pruebas de escritura GitHub/GitLab y Google OAuth.

## 2026-12-16 — Fase 1 de datos para IA propia

- Recolector `gold` desde git (`pilot:gold`): 45 commits con tests unitarios nuevos → 42 candidatos con producción → 58 tests → **42 ejemplos verificados** en `data/lora/testgen-v2/gold.jsonl` (31 grupos, 5 redacciones). 16 rechazos estáticos (10 `too-long`, 3 `unsafe-pattern`, 3 `code-fence`); 0 fallos de entorno/test.
- `pilot:batch -- --dry`: 140 commits con producción, 9 ya procesados, 131 pendientes; lotes solo `test-generation`, con `--live` obligatorio, `--limit` y reanudación por `ref`/`commit`. Cada traza guarda `meta.baseCommit` (commit candidato, árbol donde corre el test), `meta.parent` y SHA completos que `scrubText` no redacta.
- `pilot:eval` ahora agrupa por `baseCommit`, reutiliza worktree por commit, borra el test propuesto tras ejecutar y mantiene `HEAD` para trazas viejas; acepta `--traces=`/`--evals=`. Verificado con una traza temporal en `aba7abe` (`whatsapp.ts`, ausente en `HEAD`) → `ci-passed` en el worktree histórico, luego limpiado.
- Dataset unificado v2 (`pilot:dataset:v2`): **58 ejemplos** (42 `gold` / 16 `pilot`; 49 `ci-passed` / 9 `ci-failed`), **46 grupos**, split por grupo **37 train / 12 valid / 9 test**, auditoría limpia, baseline **7/16 (43,8 %)** y `lastProcessed` `3847c0b`. La v1 de 16 ejemplos (`pilot:dataset`) sigue en verde como smoke test.
- `pilot:status`: estado corto, línea base y Gate B. Estado: **Gate B bloqueado** (58/300 ejemplos, 49/100 `ci-passed`, 21/75 en `valid`+`test`, 46/30 grupos); no se entrena ni se reabre Fase 6.
- Verificación: `lint`, `typecheck`, `test:unit` (**60 archivos / 609 tests**) y `build` en verde. Sin push, deploy ni llamadas reales a Groq nuevas.

## 2026-12-17 — Fase 2: acopio de datos y Gate B superado

- `pilot:batch -- --per-file` añade a cada commit multiarchivo una variante por archivo de producción (`meta.variant: full|file`, `meta.focusFile`) con el mismo `baseCommit` y grupo; la reanudación distingue `full` de `file:<path>` y `--limit` cuenta llamadas (máx. 50). El historial ofrece **755 variantes** en 142 commits; quedaron **499 pendientes** de 256 procesadas.
- El acopio opt-in en lotes chicos (modelo registrado en `meta.model`) dejó **281 trazas** (265 `test-generation`, 2 sin evaluar) y **309 registros** en `eval.jsonl`; línea base **89/263 (33,8 %)**. Se complementó `qwen/qwen3.8-27b` (RPD 100/día) con `openai/gpt-oss-120b` y `openai/gpt-oss-20b` (`--max-tokens=3000`, TPD 200.000/día); `allam-2-7b` no respeta el formato.
- `pilot:gold -- --limit=0` corrigió el tope por defecto (25) y regeneró `gold.jsonl`: **45 ejemplos verificados** (62 tests de 43 candidatos en 46 commits; 17 rechazos estáticos: 11 `too-long`, 3 `unsafe-pattern`, 3 `code-fence`; 0 fallos de entorno/test), 32 grupos, 8 redacciones.
- Dataset v2 (`pilot:dataset:v2`): **308 ejemplos** (45 `gold` / 263 `pilot`; 134 `ci-passed` / 174 `ci-failed`), **81 grupos**, split **210 train / 60 valid / 38 test** (51/17/13 grupos), auditoría limpia, baseline 89/263 (33,8 %) y `lastProcessed` `5c5a50d` (`pilot`).
- **Gate B LISTO**: 308/300 ejemplos, 134/100 `ci-passed`, 98/75 en `valid`+`test` y 81/30 grupos. Fase 6 sigue cerrada y no se entrenó; sin push ni deploy.
- Auditoría: `auditTestgenExamples` dejó de marcar `known-bad-symbol` cuando `evaluatePilot()` aparece dentro de un literal de texto (test legítimo de la propia auditoría); la llamada real sigue bloqueada. El dataset v1 se regeneró a **263 ejemplos** (89 OK / 174 correcciones; 203 train / 60 valid; 65 grupos) como smoke test.
- Verificación: `lint`, `typecheck`, `test:unit` (**60 archivos / 617 tests**) y `build` en verde. Commit local sin push.

## 2026-12-18 — Fase 3 de IA propia autorizada y preparada para Kaggle

- El usuario autorizó explícitamente iniciar la **Fase 3 de IA propia** (LoRA del generador de tests) con el dataset v2; **Fase 6 (chat general) sigue cerrada** y no se integra nada antes de la Fase 4.
- `pilot:package` (`app/lib/testgen-package.ts` + `scripts/package-testgen-kaggle.ts`): valida Gate B, auditoría y conteos, y escribe `data/lora/testgen-v2/kaggle/testgen-v2/{README.md,train.jsonl,valid.jsonl,dataset-manifest.json}` con hashes SHA-256 (train `13f0ab02…`, valid `e89d2177…`); `test.jsonl` (38) se hashea (`46bf45ab…`) pero **no se incluye**. Corrida real y `--dry` verificadas; 10 tests unitarios nuevos.
- Cuaderno nuevo `training/aria-testgen-kaggle.ipynb` (24 celdas): Llama 3.2 3B Instruct en 4 bits + LoRA `r=8`/`alpha=16`, hasta 5 épocas, batch efectivo 8, `lr=2e-4`, `max_seq_length=4096` (estimación: mediana ~1.896, p99 ~3.123, máximo ~3.341 tokens), early stopping sobre `valid_loss` (`patience=2`, `minDelta=0.001`) con el mejor checkpoint, verificación de hashes/conteos, prueba sobre `valid` y exportación compatible con Cloudflare (`model_type=llama`, base canónica, < 300 MB) + `resultados-entrenamiento.json`. `test` no se lee en ninguna celda.
- **Estado**: paquete generado y verificado; ejecución del entrenamiento en Kaggle **pendiente** (esta PC no tiene Python ni GPU libre; la local es de 6 GB y está ocupada). Después: bajar `aria-lora.zip` y `resultados-entrenamiento.json` en privado y pasar a la Fase 4 ciega sobre `test` (base vs LoRA vs Groq, % de CI real). Sin push ni deploy. *(Completado en local el mismo día; ver la entrada siguiente.)*
- Verificación: `lint`, `typecheck`, `test:unit` (**61 archivos / 627 tests**) y `build` en verde; commit local.

## 2026-12-18 — Fase 3 de IA propia entrenada en local (RTX 3050)

- El usuario eligió probar el entrenamiento local en la RTX 3050 de 6 GB; se replicó `training/aria-testgen-kaggle.ipynb` en un runner temporal (`.tmp/run-testgen-local.py`, no trackeado) con venv en `%LOCALAPPDATA%\aria-lora-venv` y corrida en `%LOCALAPPDATA%\aria-lora-run` (fuera de OneDrive). El cuaderno de Kaggle queda sin cambios.
- Entorno real: Python 3.13.13, `unsloth 2026.12.10`, `transformers 5.18.0`, `trl 1.20.0`, `torch 2.14.1+cu126`, `peft 0.22.0`, `bitsandbytes 0.51.0` (el pin de Kaggle sigue en Unsloth 2026.11.4). Longitudes reales con tokenizer: mediana **2107**, p90 2631, p99 3593, máximo **3712** tokens ≤ 4096.
- Datos verificados por hash y conteo (210 train / 60 valid; `test.jsonl` excluido y nunca leído). Un reinicio del servidor cortó el primer tramo en el paso 103; se reanudó desde `checkpoint-81` y completó las 5 épocas (135 pasos), con VRAM pico 3,15 GB asignados / 4,07 GB reservados.
- `eval_loss` por época: **0.7807 → 0.6033 → 0.5738 → 0.5638 → 0.5582** (todas mejoran > 0,001, sin early stopping). Mejor checkpoint `checkpoint-135` (época 5), `bestMetric=0.5582140684127808`.
- Adaptador final en `data/lora/testgen-v2/local-run/` (ignorado por git): `aria-lora/` (`adapter_config.json` con `model_type=llama`, base canónica `meta-llama/Llama-3.2-3B-Instruct`, `r=8`, `alpha=16`; `adapter_model.safetensors` de 46,4 MB), `aria-lora.zip` (42,9 MB, íntegro), `resultados-entrenamiento.json` y `muestra-valid-0.txt` (marcadores `Pensamiento:`, `Respuesta:` y `ARCHIVO: tests/unit/` OK; sin CI). No se subió a Hugging Face ni a Cloudflare; sin push ni deploy.
- Verificación: `lint`, `typecheck`, `test:unit` (**61 archivos / 627 tests**) y `build` en verde; commit local. Tarea programada `ARIA-LoRA-Train` eliminada. Siguiente: Fase 4 ciega (base vs LoRA vs Groq sobre los 38 ejemplos de `test` con CI real).

## 2026-12-19 — Fase 4 de IA propia: evaluación ciega sin promoción

- Se implementó `npm run pilot:phase4` (`app/lib/testgen-phase4.ts` + `scripts/testgen-phase4.ts`) con modos `--dry`/`--prepare`, `--groq --live` y `--eval`; la inferencia local base/LoRA se hizo con un runner temporal (`.tmp/phase4-generate-local.py`, no trackeado) usando el venv y el adaptador de la Fase 3. `test.jsonl` se usó solo para evaluación, nunca para entrenar; hash verificado `46bf45abfb9b8620eac08ea672d5afa3d419a2929a70247c9a2d5b7c1ed8177e`.
- Split reconstruido exactamente (38 casos, 13 grupos, 9 `gold` / 29 `pilot`) y bases resueltas: 13 commits distintos, 2 refs históricas con git y 1 fallback `HEAD` en `testgen-8af9f1a6` (traza vieja sin commit, documentado). 38 propuestas por brazo (114 en total) con solo `system`+`user`, `temperature=0.2`, `max_tokens=3000`: base y LoRA (`checkpoint-135`) en la RTX 3050 (mediana 18,4 s / 25,0 s), Groq `openai/gpt-oss-120b` (mediana 18,8 s; un `tool_use_failed` reintentado con éxito).
- Evaluación real con Vitest en 13 worktrees: base **0/38 `ci-passed` (0,0 %)** (formato 35/38, prohibidos 1, ejecutados 32, degenerados 3, score 3,08); LoRA **3/38 (7,9 %)** (1/9 gold, 2/29 pilot; formato 13/38 = 34,2 %, prohibidos 0, ejecutados 6, degenerados 3, score 1,42); Groq **12/38 (31,6 %)** (1/9 gold, 11/29 pilot; formato 38/38, prohibidos 14, ejecutados 24, degenerados 1, score 4,21).
- **Decisión**: la regla previa exigía +10 pp sobre la base sin empeorar seguridad ni repetición degenerada; LoRA queda en +7,9 pp y además hunde formato/score. **No se promueve ni integra ni sube** el adaptador; se mantiene base abierta y Groq como referencia. Predicciones y `reporte.json` en `data/lora/testgen-v2/phase4/` (ignorado por git). Fase 6 sigue cerrada.
- Verificación: `lint`, `typecheck`, `test:unit` (**62 archivos / 643 tests**) y `build` en verde; commit local sin push ni deploy.

## 2026-12-21 — PR #40 actualizado y botón de cerrar sesión

- Se subió la rama `fix/dev-prisma-wasm` con los 18 commits pendientes y se actualizó el **PR #40** (título, descripción y alcance); la CI quedó **4/4 en verde** (lint/typecheck/unit/build, integración con Postgres, smoke y auditoría). Sin merge ni deploy.
- Se añadió el **botón visible de cerrar sesión** en la barra lateral (`Sidebar.tsx` + `page.tsx`), visible solo cuando la app exige autenticación: borra `aria_access_token`, corta streaming/voz, limpia conversaciones/estado en memoria y vuelve al login. Tests nuevos en `auth-client.test.ts` y `sidebar-logout.test.ts`.
- Verificación: `lint`, `typecheck`, `test:unit` (**63 archivos / 647 tests**) y `build` en verde; `Pendientes`, `Seguridad`, `Estado actual` y la nota de Fase 7 actualizadas. Fase 7 sigue pendiente de tokens reales (GitHub escritura, GitLab, Google OAuth).

## 2026-12-21 — retirada del login propio y paso a Cloudflare Access

- El usuario pidió eliminar el login propio (clave y OAuth) porque solo él usa la app. Se eliminaron `app/lib/auth.ts`, `oauth.ts`, `auth-client.ts`, `app/api/auth/**`, `LoginScreen.tsx` y los tests de auth/OAuth; `apiFetch` pasa a `app/lib/http.ts` y `withAuth` se sustituye por el envoltorio no-op `withRoute` en `app/lib/api.ts`.
- Las rutas `/api/*` ya no exigen `Authorization`; `/api/ready` dejó de reportar OAuth. Se retiró el botón **Cerrar sesión** de la barra lateral y la lógica de sesión de `page.tsx`; el HTML de Countach ya no usa token. La página de descarga indica iniciar sesión con Cloudflare Access.
- El deploy exige la variable de repositorio `CLOUDFLARE_ACCESS_ENABLED=true` y aborta si no es `true`; ya no se publica `ARIA_ACCESS_TOKEN`. Hay que activar Cloudflare Access sobre el Worker en el dashboard antes de desplegar.
- Tests nuevos: `http.test.ts`, `api.test.ts` y dos casos en `build-scripts.test.ts` que blindan el guard fail-closed y la ausencia de `ARIA_ACCESS_TOKEN`. Total: **60 archivos / 588 tests unitarios** en verde; `lint`, `typecheck`, `build` y `build:worker` también. Sin push, merge ni deploy.

## 2026-12-22 - Cloudflare Access descartado y HTTP Basic Auth propio en el Worker

- Cloudflare Access (Zero Trust) se descartó porque el onboarding pide datos de pago aunque el plan sea Free; se borró la variable de GitHub `CLOUDFLARE_ACCESS_ENABLED`.
- Se añadió `app/lib/basic-auth.ts`: parsea `Authorization: Basic`, compara `aria:<clave>` con SHA-256 y comparación en tiempo constante, responde **401** con `WWW-Authenticate: Basic realm="ARIA", charset="UTF-8"` y `Cache-Control: no-store`, y **503** fail-closed si `ARIA_BASIC_AUTH_PASSWORD` falta o son solo espacios.
- `worker-entry.mjs` es ahora el `main` de `wrangler.jsonc`: exige Basic Auth antes de llamar a `.open-next/worker.js`. `assets.run_worker_first: true` (con `html_handling`/`not_found_handling: "none"`) hace que hasta los estáticos pasen por el guard.
- `deploy.yml` exige el secret `ARIA_BASIC_AUTH_PASSWORD` (mínimo 12 caracteres) y lo publica con `wrangler secret put`; se quitó el guard de `CLOUDFLARE_ACCESS_ENABLED`.
- La app móvil adapta su login a Basic Auth (guarda la clave, manda `Authorization: Basic`, valida contra `/api/conversations`), y el WebView de la escena 3D envía la cabecera y responde al desafío HTTP.
- Tests nuevos `basic-auth.test.ts` y actualización de `build-scripts.test.ts` (guard de deploy y wrapper). Total: **61 archivos / 600 tests unitarios** en verde; `lint`, `typecheck`, `build`, `build:worker`, `wrangler deploy --dry-run` y `wrangler dev` local (401 sin credenciales / 200 con credenciales / 503 sin clave) también. Sin merge ni deploy.

## 2026-12-25 - secret de Basic Auth, merge del PR #40, deploy y verificación en producción

- El usuario cargó el secret `ARIA_BASIC_AUTH_PASSWORD` en GitHub (≥12 caracteres). El primer intento quedó con el nombre truncado `ARIA_BASIC_AUTH_PASSWOR`; se detectó con `gh secret list` (solo nombres) antes de fusionar y el usuario creó el nombre correcto `ARIA_BASIC_AUTH_PASSWORD`.
- CI del PR #40 **4/4 en verde** sobre `9f7f3a7` (lint/typecheck/unit/build, integración con Postgres, smoke y auditoría). Se fusionó con merge commit `e7423bf` (2026-12-25T23:15:22Z) usando `--match-head-commit`.
- Workflow `Deploy` (run `51862830446`) en verde sobre `e7423bf`: 4/4 CI, migraciones con Neon, `build:worker`, `wrangler deploy` y `wrangler secret put` del secret de Basic Auth. `Build PC` (que actualizó el ZIP de escritorio en `b3c9a9a`) y `Build APK` también terminaron en verde.
- Verificación en producción (`https://ai-assistant.pablo-maximiliano-cocio-estrada.workers.dev`): sin credenciales o con clave incorrecta, `/`, `/api/health`, `/api/ready`, `/icon.svg`, `/descargar.html`, `/cyberpunk-bg?bg=0` y `/desktop/ARIA-Windows-x64.zip` responden **401 Unauthorized** con `WWW-Authenticate: Basic realm="ARIA", charset="UTF-8"` y `Cache-Control: no-store`. La 401 (y no 503) confirma que el secret está cargado en el Worker; la prueba con la clave válida queda del lado del usuario en el navegador/app. No se imprimió ningún secreto.
- Dependabot revisado: #44 (minor-and-patch, CI 4/4 verde) y #39 (`@types/node` 26.6.12, CI 4/4 verde) quedan abiertos esperando decisión; #38 (Tailwind 4.3.5), #37 (React) y #9 (react-dom) tienen CI roja o versión excluida. #11 y #12 fueron cerrados. No se fusionó ni cerró ningún Dependabot.
- Bóveda actualizada (Estado actual, Pendientes, Seguridad, Infraestructura, Inicio, Decisiones, Registro de PRs, Fase 7, Cronología y ROADMAP) en la rama `docs/post-merge-40` (PR #45), sin cambios de código.

## 2026-12-25 - merge del PR #44 (Dependabot), redeploy y actualización del PR #45

- El usuario autorizó fusionar #44 y actualizar el PR #45. Revisión previa en worktree limpio: `npm ci` y `build:worker` (16 imports WASM) OK; auditoría 8 avisos (4 altas, 4 moderadas).
- CI del PR #44 **4/4 en verde** sobre `40aad86` (lint/typecheck/unit/build, integración con Postgres, smoke y auditoría). Se fusionó con merge commit `b111058` (2026-12-26T00:00:51Z) usando `--match-head-commit`.
- #44 actualiza Next 16.5.3 (parches de seguridad de diciembre), `@opennextjs/cloudflare` 1.21.2, `wrangler` 4.177.0, `three`/`@types/three` 0.188.0 y `eslint-config-next` 16.5.3.
- Workflow `Deploy` (run `51867857839`) en verde sobre `b111058`: CI 4/4, migraciones con Neon, `build:worker`, `wrangler deploy` y secrets. Verificación en producción: `/`, `/api/health`, `/api/ready`, `/icon.svg`, `/descargar.html`, `/cyberpunk-bg?bg=0` y `/desktop/ARIA-Windows-x64.zip` siguen devolviendo **401** sin credenciales o con clave incorrecta con `WWW-Authenticate: Basic realm="ARIA", charset="UTF-8"` y `Cache-Control: no-store`.
- Dependabot: #44 cerrado por merge; siguen abiertos #39 (CI verde, fuera de la serie 24.x), #38, #37 y #9. No se fusionó ni cerró ninguno más.
- Validación local post-merge: `lint`, `typecheck`, `test:unit` (61 archivos / 600 tests), `build`, `build:worker` (16 imports WASM) y `npm audit` (8 avisos). PR #45 rebasado sobre `b111058` y actualizado con versiones, deploy, auditoría y estado de Dependabot; queda esperando autorización para fusionar.

## 2026-12-25 - limpieza de obsoletos del login retirado

- Autorizada por el usuario ("es mejor sacar cosas obsoletas del proyecto"). Se borraron del Worker los 6 secrets obsoletos del login retirado: `ARIA_ACCESS_TOKEN`, `ARIA_SESSION_SECRET`, `ARIA_OAUTH_REDIRECT_BASE`, `GITHUB_OAUTH_ALLOWED_LOGIN`, `GITHUB_OAUTH_CLIENT_ID` y `GITHUB_OAUTH_CLIENT_SECRET` (`wrangler secret delete`, sin imprimir valores). Quedan los activos: `ARIA_BASIC_AUTH_PASSWORD`, `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_API_TOKEN`, `DATABASE_URL`, `DATABASE_URL_UNPOOLED`, `GITHUB_TOKEN`, `GITHUB_WRITE_ENABLED` y `GROQ_API_KEY`.
- Se quitaron de `.env.local` las 5 variables OAuth viejas (`GITHUB_OAUTH_CLIENT_ID`, `GITHUB_OAUTH_CLIENT_SECRET`, `GITHUB_OAUTH_ALLOWED_LOGIN`, `ARIA_SESSION_SECRET`, `ARIA_OAUTH_REDIRECT_BASE`); quedaron las activas (`GROQ_API_KEY`, `DATABASE_URL`, `TAVILY_API_KEY`, `VAULT_PATH`, `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`, `DATABASE_URL_UNPOOLED`, `TEST_DATABASE_URL`). `.dev.vars` no se tocó.
- Verificación: producción sigue devolviendo **401** con `WWW-Authenticate: Basic realm="ARIA", charset="UTF-8"` y `Cache-Control: no-store` sin credenciales o con clave incorrecta en `/`, `/api/health`, `/api/ready`, `/icon.svg`, `/descargar.html`, `/cyberpunk-bg?bg=0` y `/desktop/ARIA-Windows-x64.zip`.

## 2026-12-26 - limpieza de `.dev.vars`

- Se quitaron de `.dev.vars` las 6 variables OAuth obsoletas del login retirado (`GITHUB_OAUTH_CLIENT_ID`, `GITHUB_OAUTH_CLIENT_SECRET`, `GITHUB_OAUTH_ALLOWED_LOGIN`, `ARIA_SESSION_SECRET`, `ARIA_OAUTH_REDIRECT_BASE` y `ARIA_ACCESS_TOKEN`); quedaron las activas (`DATABASE_URL`, `GROQ_API_KEY`, `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID` y `DATABASE_URL_UNPOOLED`). `.dev.vars` no está versionado y no se imprimieron valores.

## Regla para futuras sesiones

Al cerrar una sesión, añadir aquí una entrada corta y actualizar [[Estado actual]] + la nota de fase correspondiente.
