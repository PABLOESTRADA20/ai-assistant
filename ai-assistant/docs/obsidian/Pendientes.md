---
title: ARIA — Pendientes
tags: [aria, pendientes, bloqueos]
updated: 2026-12-16
---

# Pendientes

> [!warning] Fase 7 no se cierra
> El login real de GitHub quedó **verificado en producción** el 2026-12-16 (GitHub App `ARIA`, Redirect URI pública). Siguen pendientes las pruebas de escritura en GitHub, GitLab con token real y Google OAuth.

## Bloqueos externos

1. **OAuth de GitHub: ✅ verificado el 2026-12-16.** La GitHub App `ARIA` tiene la Redirect URI pública y el login real completó con sesión firmada (`provider: github`, usuario `PABLOESTRADA20`); una llamada autenticada a `/api/conversations` respondió 200. Google OAuth sigue sin credenciales. Checklist detallado en [[Fases/Fase 7#Checklist de prueba en vivo]].
2. Token de **GitLab** y prueba en vivo de lectura/escritura, MR, pipelines y auto-fusión.
3. Prueba real en GitHub de `github_delete_file` y `github_merge_pull_request` con CI verde (`GITHUB_AUTO_MERGE=false` salvo durante la prueba).
4. Credenciales y entorno: faltan `GITHUB_TOKEN`, `GITLAB_TOKEN` y `kaggle.json`; las credenciales de GitHub OAuth (`GITHUB_OAUTH_CLIENT_ID`/`SECRET`, `GITHUB_OAUTH_ALLOWED_LOGIN`, `ARIA_SESSION_SECRET`, `ARIA_OAUTH_REDIRECT_BASE`) ya están cargadas.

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
- [x] **Fase 1 de IA propia (2026-12-16)**: recolector `gold` (42 ejemplos verificados de 58 tests en 45 commits; 16 rechazos estáticos), `pilot:batch` reanudable (140 commits con producción, 9 procesados, 131 pendientes), `pilot:eval` por `baseCommit` histórico (verificado en `aba7abe`), dataset v2 con split por grupo (58 ejemplos: 49 `ci-passed` / 9 `ci-failed`; 37 train / 12 valid / 9 test; 46 grupos; auditoría limpia; baseline 7/16) y `pilot:status`. El v1 de 16 ejemplos queda como smoke test.
- [ ] **Gate B bloqueado**: faltan 58/300 ejemplos, 49/100 `ci-passed`, 21/75 en `valid`+`test` y 46/30 grupos. Siguiente paso: lotes chicos opt-in con `pilot:batch -- --live --limit=...` sobre los 131 commits pendientes, `pilot:eval` y regenerar `pilot:dataset:v2`.
- **No reabrir Fase 6 ni entrenar** hasta superar Gate B con auditoría limpia y sin fugas entre splits; los 16 ejemplos de v1 solo validan el formato y los 58 de v2 todavía son pocos.

## Enlaces

[[Inicio]] · [[Estado actual]] · [[Piloto/Trazas y evaluación]] · [[Registro de PRs]]
