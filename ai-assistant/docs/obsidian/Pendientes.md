---
title: ARIA — Pendientes
tags: [aria, pendientes, bloqueos]
updated: 2026-12-22
---

# Pendientes

> [!warning] Fase 7 no se cierra
> El 2026-12-21 el usuario pidió **quitar el login propio**: se retiraron la pantalla de acceso, OAuth, las sesiones firmadas y `ARIA_ACCESS_TOKEN`. Después se descartó Cloudflare Access (pide tarjeta) y el 2026-12-22 se implementó **HTTP Basic Auth propio en el Worker** (`aria` + `ARIA_BASIC_AUTH_PASSWORD`). Queda definir ese secret en GitHub y desplegar con autorización explícita. Siguen pendientes las pruebas de escritura en GitHub y GitLab con tokens reales.

## Bloqueos externos

1. **Basic Auth pendiente de configurar el secret** (acción del usuario): crear el secret `ARIA_BASIC_AUTH_PASSWORD` (mínimo 12 caracteres) en GitHub → Settings → Secrets and variables → Actions → Secrets. Sin él el deploy aborta para no publicar la app abierta; el Worker también falla cerrado (503) si le falta la clave. No hace falta activar nada en Cloudflare ni pegar tarjeta.
2. Token de **GitLab** y prueba en vivo de lectura/escritura, MR, pipelines y auto-fusión.
3. Prueba real en GitHub de `github_delete_file` y `github_merge_pull_request` con CI verde (`GITHUB_AUTO_MERGE=false` salvo durante la prueba).
4. Credenciales y entorno: faltan `GITHUB_TOKEN`, `GITLAB_TOKEN` y `kaggle.json` (este último ya no bloquea la Fase 3, que se entrenó en local). Las variables OAuth (`GITHUB_OAUTH_*`, `GOOGLE_OAUTH_*`, `ARIA_SESSION_SECRET`, `ARIA_OAUTH_REDIRECT_BASE`, `ARIA_ACCESS_TOKEN`) y `CLOUDFLARE_ACCESS_ENABLED` ya no se usan; el login propio de GitHub verificado el 2026-12-16 quedó como historial en [[Fases/Fase 7]].

## Deuda técnica

- [x] Prisma 7 y Next 16 ejecutados el 2026-11-25 con autorización explícita (PR #32, #33 y salto de Next). La auditoría bajó de 18 a **10** avisos: 3 altas (`effect` → `@prisma/config` → `prisma`), 7 moderadas, 0 críticas. Prisma 8 RC sigue sin autorizarse.
- [x] Dependencias actualizadas el 2026-12-15 sin saltos mayores: OpenNext 1.21.0, Wrangler 4.173.1, Vitest 5.1.2, uuid 11.1.1, `react-syntax-highlighter` 16.1.2 y ajustes de tipos/PostCSS/tsx. Auditoría: **7 avisos** (3 altas de `effect` vía Prisma, 4 moderadas de `terser` vía OpenNext; 0 críticas). `npm audit fix --force` no se aplica porque propone bajar Prisma a 6.12 o OpenNext a 0.2.1.
- Dependabot actualizado el 2026-11-25: fusionados #15, #16, #4–#7, #10, #32 y #33 (todos con CI verde). Siguen abiertos #9 (CI roja), #11 (`@types/node` 26) y #12 (Tailwind 4), excluidos por las versiones acordadas; #8 estaba cerrado. No se cierran sin decisión explícita.
- [x] M3 de memoria (2026-12-15): búsqueda híbrida vectorial+léxica con `match`, degradación a solo-texto si falla el embedding, dedupe con unión de etiquetas (`merged`) y filtro con debounce en el Inspector. Tests: `memory-hybrid.test.ts`, `memory-create.test.ts` y `data-change.test.ts`; **56 archivos / 568 unitarios**.
- [x] Login propio retirado y acceso delegado a Cloudflare Access (2026-12-21): se eliminaron `LoginScreen`, `app/api/auth/*`, `auth.ts`, `auth-client.ts`, `oauth.ts`, el botón de cerrar sesión y `ARIA_ACCESS_TOKEN`; las rutas `/api/*` ya no piden `Authorization`. Tests nuevos: `http.test.ts`, `api.test.ts` y dos casos fail-closed en `build-scripts.test.ts`; se retiraron `auth.test.ts`, `oauth.test.ts`, `oauth-routes.test.ts`, `auth-client.test.ts` y `sidebar-logout.test.ts`.
- [x] **Cloudflare Access descartado y HTTP Basic Auth propio en el Worker (2026-12-22)**: Zero Trust pedía datos de pago aunque el plan sea Free. Se añadió `app/lib/basic-auth.ts` (SHA-256 + comparación en tiempo constante, 401 con desafío Basic, 503 fail-closed sin clave), `worker-entry.mjs` como `main` de `wrangler.jsonc` con `assets.run_worker_first: true`, guard fail-closed del secret `ARIA_BASIC_AUTH_PASSWORD` en `deploy.yml`, tests `basic-auth.test.ts` y actualización de la app móvil. Se borró la variable de GitHub `CLOUDFLARE_ACCESS_ENABLED`. Total: **61 archivos / 600 tests unitarios**. Falta definir el secret y desplegar (bloqueo 1).
- [ ] Prueba en vivo de M3 contra Postgres/Worker: confirmar la consulta `websearch_to_tsquery('spanish', …)`, la fusión de puntajes y la unión de etiquetas en una fila real. Requiere BD y cuota de Workers AI.
- [x] OpenNext 1.21.0 admite Next 16.4.6 (`>=16.4.5`); se quitó `--dangerouslyUseUnsupportedNextVersion` y el parche de WASM sigue aplicando. `next dev/build` fuerzan webpack por el externalizado del WASM de Prisma.
- [x] `ROADMAP.md` actualizado al recuento real: 215/215 ficheros y 1.344 trozos. Existe `npm run db:index-code -- --force` para repetir la indexación tras cambiar el chunker.
- [x] Matiz de Fase 2 resuelto: PR recién abierto sin checks → `pending` + `checks_registered:false`; la auto-fusión espera.
- [x] Fase 4: añadido `tests/integration/changelog.test.ts` para el SQL crudo (se omite sin `TEST_DATABASE_URL`). 2026-12-13: `save_memory`/`forget_memory`, olvido reversible y guardado sin embedding; falta la prueba en vivo con cuota de Workers AI agotada y sigue el solapamiento "nota" con el vault.
- [x] WhatsApp/Meta eliminado por completo el 2026-12-13 (webhook, envío, parseo, dedupe, resumen diario, cron y worker propio). En producción `/api/whatsapp/webhook` y `/api/cron/daily-summary` responden 404.
- [x] `next dev` y `next start` ya no buscan el `.wasm` en `.next/server`: el externalizado es solo del build del worker.
- [x] Fase 8 cerrada: `/api/health`, `/api/ready`, logs con `requestId`, instrumentación de chat, smoke de CI y `eval:retrieval` en CI.
- WSL sin distro instalada: `.wslconfig` no se pudo medir.
- CI de `web_anime` ya roto en `main` antes de las pruebas; no es culpa de ARIA.
- Sin Docker ni `TEST_DATABASE_URL` en esta PC: el test de integración no se ha ejecutado aquí; la reindexación forzada tampoco (requiere BD + cuota).

## Señal de modelo

- [x] Acumular más trazas con veredicto real: 30 LLM sobre commits reales (21 aprobadas / 9 rechazadas; tests 7/16).
- [x] Dataset **ReAct/CoT** con held-out, early stopping y auditoría listo para el **generador de tests** (16 ejemplos: 7 aprobados y 9 correcciones; 12 train / 4 valid). Ver [[Piloto/Trazas y evaluación]].
- [x] **Fase 1 de IA propia (2026-12-16)**: recolector `gold`, `pilot:batch` reanudable, `pilot:eval` por `baseCommit` histórico (verificado en `aba7abe`), dataset v2 con split por grupo, `pilot:status` y auditoría. El `gold` se regeneró con `--limit=0` a **45 ejemplos** (62 tests de 43 candidatos en 46 commits; 17 rechazos estáticos: 11 `too-long`, 3 `unsafe-pattern`, 3 `code-fence`; 0 fallos de entorno/test).
- [x] **Fase 2 — acopio (2026-12-17)**: `--per-file` (variante `full` + una por archivo de producción, mismo `baseCommit` y grupo; 142 commits / 755 variantes, 499 pendientes), 281 trazas (265 `test-generation`), baseline 89/263 (33,8 %), cuotas free tier respetadas con lotes reanudables (`qwen` RPD 100/día; `gpt-oss` TPD 200.000/día; `--max-tokens=3000` en los `gpt-oss`). Dataset v2: **308 ejemplos** (45 `gold` / 263 `pilot`; 134 `ci-passed` / 174 `ci-failed`), **81 grupos**, **210 train / 60 valid / 38 test** (51/17/13 grupos), auditoría limpia. v1 regenerado a 263 ejemplos (89 OK / 174 correcciones; 203/60) como smoke test. Ver [[Piloto/Trazas y evaluación]].
- [x] **Gate B superado (2026-12-17)**: 308/300 ejemplos, 134/100 `ci-passed`, 98/75 en `valid`+`test`, 81/30 grupos y auditoría limpia.
- [x] **Fase 3 completada en local (2026-12-18)**: `npm run pilot:package` (`app/lib/testgen-package.ts` + `scripts/package-testgen-kaggle.ts`) valida Gate B, auditoría y conteos, y empaqueta `train`/`valid` (210/60) + `dataset-manifest.json` con hashes SHA-256; `test` (38) se hashea pero no se incluye. Cuaderno `training/aria-testgen-kaggle.ipynb` (Llama 3.2 3B, LoRA `r=8`, `max_seq_length=4096`, early stopping `valid_loss` patience 2 minDelta 0.001) y entrenamiento ejecutado en la RTX 3050 local: 5 épocas / 135 pasos, `eval_loss` 0.7807 → 0.6033 → 0.5738 → 0.5638 → **0.5582** (sin disparar early stopping), mejor `checkpoint-135`. Adaptador de 46,4 MB (`model_type=llama`, base canónica `meta-llama/Llama-3.2-3B-Instruct`, `r=8`), ZIP (42,9 MB), `resultados-entrenamiento.json` y `muestra-valid-0.txt` en `data/lora/testgen-v2/local-run/` (ignorado por git). `test` (38) nunca se leyó ni tocó.
- [x] **Fase 4 — evaluación ciega (2026-12-19, resultado negativo)**: `npm run pilot:phase4` reconstruyó y verificó los 38 casos `test` por SHA-256 (`46bf45abfb9b8620eac08ea672d5afa3d419a2929a70247c9a2d5b7c1ed8177e`, 13 grupos, 9 `gold` / 29 `pilot`) y evaluó base vs LoRA vs Groq con prompts `system`+`user` (`temperature=0.2`, `max_tokens=3000`) y Vitest real en 13 worktrees por commit base (2 refs históricas y 1 fallback `HEAD` documentado en `testgen-8af9f1a6`). Resultados: base **0/38 `ci-passed` (0,0 %)** (formato 35/38, prohibidos 1, ejecutados 32, degenerados 3, score 3,08); LoRA `checkpoint-135` **3/38 (7,9 %)** (1/9 gold, 2/29 pilot; formato 13/38 = 34,2 %, prohibidos 0, ejecutados 6, degenerados 3, score 1,42); Groq `openai/gpt-oss-120b` **12/38 (31,6 %)** (1/9 gold, 11/29 pilot; formato 38/38, prohibidos 14, ejecutados 24, degenerados 1, score 4,21). No alcanza la regla previa de +10 pp y empeora formato/score: **no se promueve, integra ni sube** el adaptador; se mantiene base abierta y Groq como referencia. Predicciones y `reporte.json` en `data/lora/testgen-v2/phase4/` (ignorado por git). `test` se usó solo para evaluación, nunca para entrenar; sin push ni deploy.
- [ ] **Opcional**: repetir el entrenamiento en Kaggle (subir `data/lora/testgen-v2/kaggle/testgen-v2/` como dataset privado y correr `training/aria-testgen-kaggle.ipynb`) si se quiere comparar o liberar la PC; el paquete ya está generado.
- **Fase 6 (chat general) sigue cerrada**; la Fase 4 ciega se completó sin promoción y no se integra nada en ARIA. Si se quiere ampliar el dataset, quedan 499 variantes reanudables con `pilot:batch -- --live --per-file`.

## Enlaces

[[Inicio]] · [[Estado actual]] · [[Piloto/Trazas y evaluación]] · [[Registro de PRs]]
