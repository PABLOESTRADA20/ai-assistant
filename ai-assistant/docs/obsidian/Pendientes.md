---
title: ARIA — Pendientes
tags: [aria, pendientes, bloqueos]
updated: 2026-12-18
---

# Pendientes

> [!warning] Fase 7 no se cierra
> El login real de GitHub quedó **verificado en producción** el 2026-12-16 (GitHub App `ARIA`, Redirect URI pública). Siguen pendientes las pruebas de escritura en GitHub, GitLab con token real y Google OAuth.

## Bloqueos externos

1. **OAuth de GitHub: ✅ verificado el 2026-12-16.** La GitHub App `ARIA` tiene la Redirect URI pública y el login real completó con sesión firmada (`provider: github`, usuario `PABLOESTRADA20`); una llamada autenticada a `/api/conversations` respondió 200. Google OAuth sigue sin credenciales. Checklist detallado en [[Fases/Fase 7#Checklist de prueba en vivo]].
2. Token de **GitLab** y prueba en vivo de lectura/escritura, MR, pipelines y auto-fusión.
3. Prueba real en GitHub de `github_delete_file` y `github_merge_pull_request` con CI verde (`GITHUB_AUTO_MERGE=false` salvo durante la prueba).
4. Credenciales y entorno: faltan `GITHUB_TOKEN`, `GITLAB_TOKEN` y `kaggle.json` (este último ya no bloquea la Fase 3, que se entrenó en local); las credenciales de GitHub OAuth (`GITHUB_OAUTH_CLIENT_ID`/`SECRET`, `GITHUB_OAUTH_ALLOWED_LOGIN`, `ARIA_SESSION_SECRET`, `ARIA_OAUTH_REDIRECT_BASE`) ya están cargadas.

## Deuda técnica

- [x] Prisma 7 y Next 16 ejecutados el 2026-11-25 con autorización explícita (PR #32, #33 y salto de Next). La auditoría bajó de 18 a **10** avisos: 3 altas (`effect` → `@prisma/config` → `prisma`), 7 moderadas, 0 críticas. Prisma 8 RC sigue sin autorizarse.
- [x] Dependencias actualizadas el 2026-12-15 sin saltos mayores: OpenNext 1.21.0, Wrangler 4.173.1, Vitest 5.1.2, uuid 11.1.1, `react-syntax-highlighter` 16.1.2 y ajustes de tipos/PostCSS/tsx. Auditoría: **7 avisos** (3 altas de `effect` vía Prisma, 4 moderadas de `terser` vía OpenNext; 0 críticas). `npm audit fix --force` no se aplica porque propone bajar Prisma a 6.12 o OpenNext a 0.2.1.
- Dependabot actualizado el 2026-11-25: fusionados #15, #16, #4–#7, #10, #32 y #33 (todos con CI verde). Siguen abiertos #9 (CI roja), #11 (`@types/node` 26) y #12 (Tailwind 4), excluidos por las versiones acordadas; #8 estaba cerrado. No se cierran sin decisión explícita.
- [x] M3 de memoria (2026-12-15): búsqueda híbrida vectorial+léxica con `match`, degradación a solo-texto si falla el embedding, dedupe con unión de etiquetas (`merged`) y filtro con debounce en el Inspector. Tests: `memory-hybrid.test.ts`, `memory-create.test.ts` y `data-change.test.ts`; **56 archivos / 568 unitarios**.
- [ ] Botón visible de cerrar sesión: hoy no existe; `clearToken()` se usa al recibir 401 (verificado con un token alterado) y la sesión caduca a los 7 días. Cerrar sesión manualmente exige borrar `aria_access_token` de `localStorage`.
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
- [ ] **Fase 4 — evaluación ciega**: comparar base vs LoRA vs Groq sobre los 38 ejemplos de `test` con ejecución real de CI (% `ci-passed`) antes de integrar o subir el adaptador. No integrado ni desplegado.
- [ ] **Opcional**: repetir el entrenamiento en Kaggle (subir `data/lora/testgen-v2/kaggle/testgen-v2/` como dataset privado y correr `training/aria-testgen-kaggle.ipynb`) si se quiere comparar o liberar la PC; el paquete ya está generado.
- **Fase 6 (chat general) sigue cerrada**; la autorización del 2026-12-18 es solo para la Fase 3 de IA propia (generador de tests) y no se integra nada antes de la Fase 4. Si se quiere ampliar el dataset, quedan 499 variantes reanudables con `pilot:batch -- --live --per-file`.

## Enlaces

[[Inicio]] · [[Estado actual]] · [[Piloto/Trazas y evaluación]] · [[Registro de PRs]]
