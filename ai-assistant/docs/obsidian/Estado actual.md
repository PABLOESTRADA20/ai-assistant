---
title: ARIA — Estado actual
tags: [aria, estado, versiones]
updated: 2026-12-26
---

# Estado actual

> [!tip] Fecha de corte
> 2026-12-25, `main` en `b111058` (merge del PR #44 de Dependabot sobre `e7423bf` del PR #40 y `b3c9a9a` de actualización del ZIP de escritorio). Incluye Fase 8/9, limpieza de WhatsApp, memoria explícita, M2 y **M3 de memoria**; el login propio/OAuth se retiró el 2026-12-21, Cloudflare Access se descartó porque pide tarjeta y **HTTP Basic Auth propio en el Worker** quedó implementado, desplegado y verificado en producción el 2026-12-25; Fase 4 de IA propia cerrada con resultado negativo.

## Repositorio

- `main` está en `b111058` (merge del PR #44 de Dependabot: Next 16.5.3, OpenNext 1.21.2, Wrangler 4.177.0 y `three` 0.188.0); antes quedaron `e7423bf` (merge del PR #40) y `b3c9a9a` (Build PC). La rama `fix/dev-prisma-wasm` quedó fusionada y las ramas ya fusionadas no se borran. Últimos hitos: `12435cf` (Fase 1 de datos), `ecd60a5` (salida v2 y `--out=`), `ce27dfd` (cierre de Fase 2: `--per-file`, auditoría y Gate B), `86aff1c` (preparación de Fase 3: `pilot:package`, cuaderno y docs), cierre de Fase 3 (entrenamiento local), cierre de Fase 4 (evaluación ciega), `9fafcd1` (retirada del login propio), `9f7f3a7` (Basic Auth propio en el Worker), `e7423bf` (merge del PR #40), `b3c9a9a` (Build PC) y `b111058` (merge del PR #44). El detalle de **M3** está en [[Fases/Fase 4]].
- Deploy verificado el **2026-12-25** (workflow `Deploy`, runs `51862830446` sobre `e7423bf` y `51867857839` sobre `b111058`): en producción sin credenciales o con clave incorrecta responden **401** con `WWW-Authenticate: Basic realm="ARIA", charset="UTF-8"` y `Cache-Control: no-store` `/`, `/api/health`, `/api/ready`, `/icon.svg`, `/descargar.html`, `/cyberpunk-bg?bg=0` y `/desktop/ARIA-Windows-x64.zip`. La prueba con la clave válida queda del lado del usuario en el navegador/app. Historial: deploy del 2026-12-13 (versión `0306d5af`), ya reemplazado.
- Las ramas ya fusionadas no se borran: `feat/piloto-signal-quality`, `fix/audit-idempotente`, `feat/testgen-dataset`, `feat/oauth-fase7`, `fix/dev-prisma-wasm` y el resto siguen vivas.
- PRs fusionados con **merge commit**: #3 → `59974dc`, #13 → `c1ea9e3`, #14 → `eb68f0b`, #17 → `c69e070`, #18 → `58250b7`, #19 → `3530f64`, #20 → `1e66de9`, #21 → `1ea90f0`, #16 → `af0032b`, #15 → `b795264`, #22 → `527137b`, #23 → `a835beb`, #24 → `93269a9`, #26 → `d3f64ea`, #27 → `d0c2557`, #28 → `fda75f9`, #29 → `41042bb`, #30 → `2bc43c6`, #32 → `25ab567`, #33 → `4c0f9e4`, #34 → `8335183`, #35 → `3314c7c`, **#40 → `e7423bf`** y **#44 → `b111058`**. Ver [[Registro de PRs]].
- Dependabot revisado el 2026-12-25: **#44 fusionado en `b111058`** (Next 16.5.3, OpenNext 1.21.2, Wrangler 4.177.0, `three`/`@types/three` 0.188.0, `eslint-config-next` 16.5.3); abiertos **#39** (`@types/node` 26.6.12; CI 4/4 verde), **#38** (Tailwind 4.3.5; CI roja), **#37** (React/`@types/react`; CI roja) y **#9** (`react-dom`; CI roja). Se mantienen las versiones acordadas (React 18, `@types/node` 24.x, Tailwind 3.4.x) y no se fusionan ni cierran sin decisión explícita. Ver [[Pendientes]].

## Fases

| Fase | Estado | Nota |
|---|---|---|
| 0 | ✅ | RAM 16 GB, `maxWorkers: 4`, −53 % RAM en tests |
| 1 | ✅ | Parches exactos, PR real #1 en `web_anime` |
| 2 | ✅ | CI consultada antes de decir "listo" |
| 3 | ✅ | Índice completo; detalle de recuentos en [[Fases/Fase 3]] |
| 4 | ✅ | Edición por id, `ChangeLog` y reversión; 2026-12-13: `save_memory`/`forget_memory` y embeddings tolerantes a fallos; 2026-12-14: M2 (memoria desde el chat, filtro/exportación y conflictos reversibles); 2026-12-15: M3 (búsqueda híbrida, dedupe con etiquetas, conflictos más finos y UX de archivar/borrar) |
| 5 | ❌ | Clasificador no construido: las regex bastaron |
| 6 | ❌ | `aria-v1` (chat) entrenado, evaluado, no mejora y borrado; Fase 6 (chat general) sigue cerrada. El pipeline de datos superó Gate B (308 ejemplos) y la **Fase 3 de IA propia** (generador de tests) se entrenó en local el 2026-12-18: 5 épocas, `eval_loss` 0.5582 y adaptador de 46,4 MB; la **Fase 4 ciega** (2026-12-19) dio base 0/38, LoRA 3/38 (7,9 %) y Groq 12/38 (31,6 %), así que el adaptador no se integra ni se sube |
| 7 | 🟦 | Parte A/B de plataformas; login propio/OAuth retirado el 2026-12-21 y reemplazado por **HTTP Basic Auth en el Worker** el 2026-12-22, **desplegado y verificado el 2026-12-25** (`e7423bf`, redeploy en `b111058` tras el PR #44); faltan pruebas de escritura en GitHub y GitLab con tokens reales |

## Versiones instaladas

| Paquete | Versión |
|---|---|
| `next` | 16.5.3 |
| `@opennextjs/cloudflare` | 1.21.2 |
| `prisma` / `@prisma/client` | 7.10.1 |
| `react` | 18.3.x (aviso de deprecación para Next 17) |
| `tailwindcss` | 3.4.x |
| `wrangler` | 4.177.0 (antes 4.173.1) |
| `three` / `@types/three` | 0.188.0 |
| `@types/node` | 24.19.5 |
| `vitest` | 5.1.2 |
| `uuid` | 11.1.1 |
| `react-syntax-highlighter` | 16.1.2 |

## Calidad

- Última corrida local (2026-12-25, tras el merge del PR #44 con Next 16.5.3/OpenNext 1.21.2): `lint` ✅, `typecheck` ✅, `test:unit` ✅ (**61 archivos / 600 tests**), `build` ✅ y `build:worker` ✅ (parchea los 16 imports WASM y genera `.open-next/worker.js`). El 2026-12-22, con Basic Auth en el Worker, `wrangler deploy --dry-run` y `wrangler dev` local validaron el wrapper: sin credenciales 401 con `WWW-Authenticate: Basic realm="ARIA", charset="UTF-8"`, con credenciales 200 en `/`, `/api/health`, `/icon.svg`, `/cyberpunk-bg` y `/descargar.html`, y 503 si falta la clave. `test:integration` no se pudo ejecutar aquí: no hay Docker ni `TEST_DATABASE_URL` en esta PC; la CI de los PR #40 y #44 sí lo corrió en verde.
- PR #40 (`fix/dev-prisma-wasm` → `main`): CI **4/4 en verde** sobre `9f7f3a7` (lint/typecheck/unit/build, integración con Postgres, smoke y auditoría); fusionado el 2026-12-25 en `e7423bf` y desplegado con el workflow `Deploy` (run `51862830446`) en verde. `Build PC` y `Build APK` también quedaron en verde sobre `e7423bf`. PR #44 (`dependabot/.../minor-and-patch-ce2f4988d6` → `main`): CI **4/4 en verde** sobre `40aad86`; fusionado en `b111058` y desplegado con `Deploy` (run `51867857839`) en verde.
- Deploy del 2026-12-25 en Cloudflare (último commit `b111058` tras el PR #44; antes `e7423bf` tras el #40): `/`, `/api/health`, `/api/ready`, `/icon.svg`, `/descargar.html`, `/cyberpunk-bg?bg=0` y `/desktop/ARIA-Windows-x64.zip` → **401** sin credenciales o con clave incorrecta, con `WWW-Authenticate: Basic realm="ARIA", charset="UTF-8"` y `Cache-Control: no-store`. Historial: deploy del 2026-12-13 (versión `0306d5af`), con `/api/health` en 200 y las rutas de WhatsApp/cron en 404.
- CI de #22, #23, #24, #26–#33: 3/3 checks en verde. #15, #16, #21 y los Dependabot #4–#7 y #10 también cerraron con 3/3.
- Variables usadas para validar: `DATABASE_URL=postgres://ci:ci@localhost:5432/ci` y `GROQ_API_KEY=x`.
- Auditoría actual (`npm audit --omit=dev`): **8 avisos** (4 altas: `effect` → `@prisma/config` → `prisma` y `mysql2` transitiva de `prisma`; 4 moderadas de `terser` → `@node-minify/terser` → `@opennextjs/aws` → `@opennextjs/cloudflare`; 0 críticas). `npm audit fix --force` no es una opción: bajaría Prisma a 6.12 o OpenNext a 0.2.1. Las altas se resolverían con Prisma 8 RC, no autorizado; las moderadas dependen de que OpenNext actualice su cadena de minificación.

## Datos y piloto

- `data/lora/aria-chat.jsonl`: 15 turnos reales + 71 ejemplos sintéticos = 86 (ignorado por git).
- `data/traces/pilot.jsonl`: 281 trazas (265 `test-generation`, 16 de resumen de PR, 2 sin evaluar legacy); `data/traces/eval.jsonl`: 309 registros acumulados, se usa la última evaluación por traza.
- Resultado de la línea base del generador (pilot): **89/263 `ci-passed` (33,8 %)**.
- `data/lora/testgen-react/` (v1): 263 ejemplos ReAct/CoT (89 aprobados + 174 correcciones), `203 train / 60 valid` por grupo/PR, 65 grupos, 124 redacciones, `manifest.json` con early stopping y auditoría limpia. Ignorado por git; se conserva como **smoke test de regresión** de 2 vías.
- `data/lora/testgen-v2/gold.jsonl`: **45 ejemplos verificados** desde el historial git (62 tests agregados en 43 candidatos de 46 commits; 17 rechazos estáticos: 11 `too-long`, 3 `unsafe-pattern`, 3 `code-fence`; 0 fallos de entorno/test), 32 grupos, 8 redacciones; `gold-manifest.json` auditable. Ignorado por git; regenerado con `--limit=0` (sin eso trunca a 25 por defecto).
- Dataset v2 (`npm run pilot:dataset:v2 -- --dry`): **308 ejemplos** (45 `gold` / 263 `pilot`; 134 `ci-passed` / 174 `ci-failed`), **81 grupos** (51 train / 17 valid / 13 test), split **210 train / 60 valid / 38 test**, auditoría limpia, línea base **89/263 (33,8 %)** y último commit procesado `5c5a50d` (`pilot`). **Gate B LISTO** (308/300 ejemplos, 134/100 `ci-passed`, 98/75 en `valid`+`test`, 81/30 grupos). Ver [[Piloto/Trazas y evaluación]].
- Paquete de entrenamiento (`npm run pilot:package`): `data/lora/testgen-v2/kaggle/testgen-v2/` con `README.md`, `train.jsonl` (210), `valid.jsonl` (60) y `dataset-manifest.json` (hashes SHA-256: train `13f0ab02…`, valid `e89d2177…`); `test.jsonl` (38) se hashea pero **no se incluye**. Cuaderno `training/aria-testgen-kaggle.ipynb` (Llama 3.2 3B + LoRA `r=8`, `max_seq_length=4096`, early stopping `valid_loss`). Ignorado por git.
- **Fase 3 ejecutada en local (2026-12-18)**: 210 train / 60 valid verificados por hash (longitudes reales: mediana 2107, p99 3593, máximo 3712 tokens ≤ 4096); Llama 3.2 3B Instruct 4 bits + LoRA `r=8`/`alpha=16`, 5 épocas / 135 pasos, batch efectivo 8, `lr=2e-4`, bf16, `adamw_8bit`. `eval_loss`: 0.7807 → 0.6033 → 0.5738 → 0.5638 → **0.5582** (mejor `checkpoint-135`; early stopping no se disparó); VRAM pico 3,15 GB asignados / 4,07 GB reservados. Artefactos en `data/lora/testgen-v2/local-run/` (ignorado por git): `aria-lora/`, `aria-lora.zip` (42,9 MB; `model_type=llama`, base canónica `meta-llama/Llama-3.2-3B-Instruct`, 46,4 MB de pesos), `resultados-entrenamiento.json` y `muestra-valid-0.txt` (marcadores ReAct OK). `test` no se leyó ni tocó; sin subir a HF/Cloudflare ni deploy. El venv local queda en `%LOCALAPPDATA%\aria-lora-venv` (Python 3.13.13, torch 2.14.1+cu126, transformers 5.18.0, trl 1.20.0, unsloth 2026.12.10).
- **Fase 4 de IA propia — evaluación ciega (2026-12-19, resultado negativo)**: `npm run pilot:phase4` reconstruyó los 38 casos `test` con `buildTestgenV2Dataset` y verificó el JSONL por SHA-256 `46bf45abfb9b8620eac08ea672d5afa3d419a2929a70247c9a2d5b7c1ed8177e` (13 grupos, 9 `gold` / 29 `pilot`, sin entrenar con él). Se usaron solo `system`+`user`, `temperature=0.2`, `max_tokens=3000` y 13 worktrees por commit base (2 refs históricas y 1 fallback `HEAD` en `testgen-8af9f1a6`). Resultados con CI real de Vitest: base **0/38 `ci-passed` (0,0 %)** (formato 35/38, prohibidos 1, ejecutados 32, degenerados 3, score 3,08); LoRA `checkpoint-135` **3/38 (7,9 %)** (1/9 gold, 2/29 pilot; formato 13/38 = 34,2 %, prohibidos 0, ejecutados 6, degenerados 3, score 1,42); Groq `openai/gpt-oss-120b` **12/38 (31,6 %)** (1/9 gold, 11/29 pilot; formato 38/38, prohibidos 14, ejecutados 24, degenerados 1, score 4,21). La regla de promoción exigía +10 pp sobre base sin empeorar seguridad ni repetición: LoRA queda en +7,9 pp y hunde formato/score, así que **no se promueve, integra ni sube**; el adaptador queda privado y local. Predicciones y `reporte.json` en `data/lora/testgen-v2/phase4/` (ignorado por git).

## Bloqueos

- **Acceso: Basic Auth desplegado y verificado (2026-12-25).** Se retiró el login propio/OAuth y `ARIA_ACCESS_TOKEN`; Cloudflare Access se descartó porque Zero Trust pide datos de pago aunque el plan sea Free. El Worker (`worker-entry.mjs`) exige **HTTP Basic Auth** (usuario `aria` + `ARIA_BASIC_AUTH_PASSWORD`) antes de OpenNext y `run_worker_first: true` cubre también los assets. El usuario creó el secret `ARIA_BASIC_AUTH_PASSWORD` (≥12 caracteres), la CI del PR #40 quedó 4/4 en verde, el deploy (`e7423bf`) terminó en verde y el redeploy tras el PR #44 (`b111058`) también; sin el secret el deploy aborta y sin clave en el Worker responde 503. Producción devuelve 401 sin credenciales o con clave incorrecta; la prueba con la clave válida queda del lado del usuario. El 2026-12-25 se borraron del Worker los secrets obsoletos del login retirado (`ARIA_ACCESS_TOKEN`, `ARIA_SESSION_SECRET`, `ARIA_OAUTH_REDIRECT_BASE`, `GITHUB_OAUTH_*`) y se quitaron las variables OAuth viejas de `.env.local`; el 2026-12-26 se limpió también `.dev.vars`; tras la limpieza, producción sigue devolviendo 401 en las mismas rutas. Historial: el login propio de GitHub se verificó el 2026-12-16 y quedó retirado el 2026-12-21 (ver [[Fases/Fase 7]]).
- Fase 7 en vivo: faltan `GITHUB_TOKEN` y `GITLAB_TOKEN`. Pendientes: `github_delete_file`, `github_merge_pull_request` con CI verde y GitLab lectura/escritura/MR/pipelines/auto-fusión. Google OAuth ya no aplica.
- Deploy en Cloudflare verificado.
- 4 vulnerabilidades altas quedan en la cadena de Prisma (`effect` → `@prisma/config` → `prisma` y `mysql2` transitiva); solo se resolverían con Prisma 8 RC, que no está autorizado. Las 4 moderadas restantes son de la cadena de `terser` de OpenNext y no tienen parche compatible.
- Dependabot abiertos (revisados 2026-12-25): **#39** (`@types/node` 26.6.12; CI 4/4 verde) espera decisión; **#38** (Tailwind 4.3.5), **#37** (React/`@types/react`) y **#9** (`react-dom`) tienen CI roja o versión excluida. **#44** se fusionó en `b111058` con CI 4/4 y deploy en verde. No se cierran ni fusionan sin autorización.
- Reindexación forzada no ejecutada aquí: sin Docker, `TEST_DATABASE_URL` ni cuota. El recuento vigente (215/215 y 1.344 trozos) ya está en `ROADMAP.md`; el comando es `npm run db:index-code -- --force`. Ver [[Pendientes]].
- Prueba en vivo de M3 pendiente: la búsqueda híbrida y la fusión de etiquetas están cubiertas con mocks, pero falta probarlas contra Postgres/Worker reales. El checklist de pruebas en vivo está en [[Fases/Fase 7#Checklist de prueba en vivo]].
- **IA propia — Gate B superado (2026-12-17), Fase 3 entrenada en local (2026-12-18) y Fase 4 ciega cerrada (2026-12-19)**: 308/300 ejemplos, 134/100 `ci-passed`, 98/75 en `valid`+`test`, 81/30 grupos y auditoría limpia. La Fase 3 (LoRA del generador de tests) se ejecutó en la RTX 3050 local (5 épocas, 135 pasos, `eval_loss` final 0.5582; adaptador de 46,4 MB en `data/lora/testgen-v2/local-run/`, ignorado). La Fase 4 evaluó los 38 ejemplos de `test` con CI real: base **0/38**, LoRA **3/38 (7,9 %)**, Groq **12/38 (31,6 %)**; no alcanza la mejora mínima de +10 pp y empeora el formato, así que **no se integra ni se sube** el adaptador y se mantiene base/Groq como referencia. `test` (38) se usó solo para evaluación, sin entrenar con él; sin subir a Hugging Face/Cloudflare ni deploy. **Fase 6 (chat general) sigue cerrada**. Quedan 499 variantes pendientes de `pilot:batch -- --live --per-file` si se quiere ampliar el dataset.
- **Cuota Groq del acopio**: en el free tier `qwen/qwen3.8-27b` limita 100 RPD/día (ventana móvil) y `gpt-oss-120b`/`gpt-oss-20b` topan 200.000 TPD/día; se usaron lotes reanudables con `--max-tokens=3000` para los `gpt-oss`.

## Reglas operativas

1. Un commit por punto, mensaje en español, rama + PR, nunca `main` directo.
2. Todo cambio de comportamiento lleva tests nuevos en `tests/unit/` con Vitest y `vi.mock`; sin red ni BD real.
3. Después de cada punto: `lint`, `typecheck`, `test:unit`, `build`.
4. No desplegar, no tocar secretos reales, no subir Prisma a v7 sin permiso.
5. El dataset real nunca va a Hugging Face ni a un repo público; ver [[Datos y privacidad]].
