---
title: ARIA — Decisiones
tags: [aria, decisiones, adr]
updated: 2026-12-26
---

# Decisiones

| Fecha | Decisión | Motivo |
|---|---|---|
| 2026-10-14 | Parches (F1) y CI (F2) antes que el índice | El objetivo es modificar archivos |
| 2026-10-14 | Mapa del repo fusionado con F3 | El índice ya cubre esa necesidad |
| 2026-10-14 | Modelo propio pasa a opcional y al final | El modelo actual razona mejor para editar |
| 2026-10-14 | Conservar `webpackMemoryOptimizations` aunque no ahorre | No rompe y ayuda con RAM escasa |
| 2026-10-14 | No usar `isolate: false` en Vitest | Los mocks de Prisma se pisarían |
| 2026-10-14 | Un solo `CodeChunk`, sin `CodeFile` | El `fileHash` basta |
| 2026-10-14 | Índice léxico `simple`, sin stemming | Los identificadores se buscan literales |
| 2026-10-14 | `search_code` sin gateo por repos | El índice vive en la BD local |
| 2026-10-14 | Recortar el prompt al añadir herramientas | Tope estricto de 900 tokens |
| 2026-10-15 | `ChangeLog` con SQL crudo | Regenerar Prisma tocaría 43 ficheros |
| 2026-10-15 | Escritura en grupos aparte | Leer no debe ofrecer herramientas que escriben |
| 2026-10-15 | No añadir texto al prompt en Fase 4 (897/900) | La guía vive en descripciones de tools; la extensión de memoria añadió una sección breve y el test sigue en ≤900 |
| 2026-10-15 | Auditar aunque falle el embedding | La fila ya cambió: mejor con `warning` |
| 2026-10-15 | `recall_memory` devuelve el `id` | Sin id, `update_memory` era inusable |
| 2026-10-15 | "nota(s)" + verbo basta para ofrecer notas | La prueba en vivo mostró que era inalcanzable |
| 2026-10-15 | Voseo `recordás` añadido | La regex solo cubría `recuerd-` |
| 2026-10-16 | No construir el clasificador (F5) | 4 fallos morfológicos, 0 falsos positivos; 4.777 tok de schemas |
| 2026-10-16 | Usar `(?!\w)` en vez de `\b` tras vocal acentuada | `\b` no cierra palabra tras `á/í/é` |
| 2026-10-16 | Fase 6 reabierta: 9 bases LoRA, no 5 | La primera lectura miró sufijos `-lora` |
| 2026-10-16 | Adaptador estándar, `r ≤ 8`, <300 MB | Formato aceptado por Workers AI |
| 2026-10-16 | Dataset local anonimizado, entrenamiento en Kaggle | Privacidad y PC sin GPU |
| 2026-10-16 | `docs:vault` indexa la doc en `VaultNote` | El Worker no ve el disco |
| 2026-10-16 | Reindexado incremental del vault | Ahorra cuota de embeddings |
| 2026-10-30 | `REPO_MAP.md` excluido del índice | Si no, el mapa cambiaba en cada pasada |
| 2026-11-13 | Descartar `aria-v1` | No supera a la base y repite líneas |
| 2026-11-23 | `next@15.5.28` y `wrangler@4.158.0` | Reducir vulnerabilidades sin saltos mayores |
| 2026-11-23 | Prisma 7 / Next 16 quedan documentados | Saltos no autorizados |
| 2026-11-23 | `build:worker` centraliza OpenNext | Bandera y parche WASM en un solo sitio |
| 2026-11-23 | Auth solo `Bearer` | La cookie `aria_token` ya no autoriza |
| 2026-11-23 | `TOOL_ROUND_MAX_TOKENS = 1024` y `max_tokens = TPM − 256` | Evita 429 del free tier de Groq |
| 2026-11-23 | Respetar el SSE del chat en el refactor | Cambio puramente estructural |
| 2026-12-13 | `save_memory` y `forget_memory` explícitos | El usuario pidió guardar/olvidar sin depender solo de la extracción automática |
| 2026-12-13 | Olvidar archiva (`isCompressed`), no borra | Es reversible con `revert_change` y no pierde datos |
| 2026-12-13 | Guardar sin embedding si Workers AI falla | Perder la memoria es peor que guardarla sin vector y reindexar después |
| 2026-12-13 | Callback OAuth canónica sin query | El proveedor ya viaja en `state`; se registra una sola URL pública |
| 2026-12-13 | El login de producción exige callback pública | La OAuth App tenía `localhost`; GitHub devolvía `redirect_uri_mismatch` |
| 2026-12-14 | Conflictos de memoria conservadores (similitud ≥ 0,82 + negación/cambio) | Evita archivar memorias complementarias por un simple cambio de valor |
| 2026-12-14 | Archivar la memoria anterior, nunca borrarla | La decisión es del usuario y se puede restaurar desde el Inspector |
| 2026-12-14 | Exportar solo las memorias visibles | El JSON coincide con los filtros de la pantalla y no sorprende |
| 2026-12-15 | Búsqueda de memoria híbrida (vectorial + léxica) fundida con OR probabilístico | La semántica cubre paráfrasis; la léxica rescata nombres propios, siglas y términos exactos que el embedding diluye. `match` explica de dónde salió cada resultado |
| 2026-12-15 | Si falla el embedding, buscar solo por texto | Es preferible una búsqueda parcial a un error o a una lista vacía cuando Workers AI agota cuota |
| 2026-12-15 | Al deduplicar (≥ 0,92), unir etiquetas y devolver `merged` | Reforzar la memoria existente sin perder el contexto nuevo; el aviso evita que el usuario crea que se creó otra fila |
| 2026-12-15 | Filtro de texto del Inspector con debounce de 350 ms | Busca mientras se escribe sin lanzar una consulta por tecla ni gastar embeddings |
| 2026-12-15 | Afinar conflictos: excluir "sin"/"no solo" y sumar verbos de cambio | "Sin azúcar" no es una negación lógica y "no solo" suma; los verbos ("me mudé", "dejé de") expresan cambios reales sin abrir la puerta a falsos positivos por valores aislados |
| 2026-12-15 | El Inspector separa Archivar de Borrar definitivamente | Archivar es reversible y debe ser la acción visible; el borrado duro queda con confirmación explícita y no se confunde con "Olvidar" |
| 2026-12-15 | Actualizar OpenNext/Wrangler/uuid/resaltador sin `audit fix --force` | Reduce avisos reales sin aceptar los downgrades rotos que propone npm; Prisma 8 RC y React 19 siguen sin autorización |
| 2026-12-16 | Usar la GitHub App `ARIA` con varias Redirect URIs (pública + `localhost`) | Una OAuth App clásica solo admite una callback; con la pública registrada, el login real de producción quedó verificado |
| 2026-12-16 | `meta.baseCommit` es el commit candidato (donde existe el cambio de producción), no su padre | El test propuesto debe correr en el árbol donde el código nuevo existe; el padre (`meta.parent`) solo sirve para reconstruir el diff y los tests existentes |
| 2026-12-16 | La fuente `gold` usa tests reales del historial, sin tests en el diff de entrada y verificados en worktree | Aporta ejemplos 100 % reales sin gastar cuota de Groq; los rechazos estáticos se informan aparte y no se cuentan como fallos del modelo |
| 2026-12-16 | Split v2 por grupo en 3 vías (`train`/`valid`/`test`), con `test` reservado, y Gate B obligatorio antes de entrenar | Evita fugas entre splits por commit/PR; con 58 ejemplos el entrenamiento no se justifica y Fase 6 sigue cerrada |
| 2026-12-16 | Preservar SHA completos en `meta` de las trazas sin pasarlos por `scrubText` | Sin el SHA completo no se puede crear el worktree en `baseCommit`; se preserva solo si tiene forma de SHA y no infla las redacciones |
| 2026-12-17 | `pilot:batch -- --per-file`: variante `full` + una variante enfocada por archivo de producción por commit multiarchivo | Multiplica la señal por commit sin romper el split por grupo; todas comparten `baseCommit` y se reanudan por commit + variante |
| 2026-12-17 | Lotes de acopio multi-modelo con cuota free tier y `--max-tokens=3000` para `gpt-oss` | `qwen` topa 100 RPD/día y los `gpt-oss` 200.000 TPD/día; `gpt-oss-20b` con 900 fallaba; cada traza guarda `meta.model` y se evalúa igual por CI |
| 2026-12-17 | `auditTestgenExamples` ignora literales de texto al buscar `evaluatePilot(` | Evita el falso positivo en el test legítimo de la propia auditoría; fuera de literales la llamada sigue bloqueada |
| 2026-12-18 | Cuaderno dedicado `training/aria-testgen-kaggle.ipynb` para la Fase 3, sin reescribir `aria-lora-kaggle.ipynb` | El cuaderno de chat (Fase 6) tiene otro dataset y otro split y no debe reabrirse; el de tests usa `train`/`valid` del v2 y nunca lee `test` |
| 2026-12-18 | `pilot:package` valida Gate B, auditoría y conteos, hashea `test` pero lo excluye del paquete | Evita fugas del set reservado y detecta datasets desactualizados por hash; el paquete se sube solo como dataset privado de Kaggle |
| 2026-12-18 | `max_seq_length=4096` y early stopping por `valid_loss` (`patience=2`, `minDelta=0.001`) con Llama 3.2 3B + LoRA `r=8` | El dataset tiene mediana ~1.896 y máximo ~3.341 tokens; 4096 evita truncar y el early stopping evita sobreajustar con 210 ejemplos de train |
| 2026-12-18 | Entrenar la Fase 3 en local en la RTX 3050 (6 GB) con un runner espejo del cuaderno y el workdir fuera de OneDrive | El usuario eligió probar en local; con tokenizer real las longitudes son mediana 2107 / p99 3593 / máximo 3712 tokens (caben en 4096) y en OneDrive el paso tardaba ~100–130 s; Unsloth 2026.12.10 + torch 2.14.1+cu126 funcionó con atención PyTorch y VRAM pico 3,15 GB |
| 2026-12-18 | No integrar ni subir el adaptador hasta la Fase 4 y conservar `training/aria-testgen-kaggle.ipynb` como cuaderno Kaggle | El entrenamiento local completó 5 épocas (`eval_loss` 0.7807 → 0.5582, mejor `checkpoint-135`); el set `test` sigue reservado y la evaluación ciega con CI real decidirá si sirve |
| 2026-12-19 | Fase 4 ciega con los 38 casos `test` verificados por SHA-256, mismo prompt `system`+`user` (`temperature=0.2`, `max_tokens=3000`) y un worktree por commit base para base, LoRA y Groq | Solo `test` mide generalización; nunca se entrena con él. Reconstruir los metadatos y verificar el JSONL evita mirar el archivo reservado a mano y garantiza el árbol/histórico correcto (`baseCommit`/`commit`/ref/fallback) |
| 2026-12-19 | No promover ni integrar el LoRA de la Fase 3; mantener base abierta y Groq como referencia | 3/38 `ci-passed` (7,9 %) vs 0/38 base y 12/38 (31,6 %) Groq; no alcanza los +10 pp anunciados y el formato cae de 35/38 a 13/38; prohibidos y degenerados no mejoran. El adaptador queda local, sin subir ni desplegar |
| 2026-12-21 | Cerrar sesión local explícito en la barra lateral, visible solo si la app exige auth | Limpia el token y el estado en memoria, y corta streaming/voz antes de volver al login; evita depender de borrar `localStorage` a mano o esperar los 7 días o un 401 |
| 2026-12-21 | Retirar el login propio/OAuth y delegar el acceso a Cloudflare Access | Solo el usuario usa la app: sin pantalla de login, botones GitHub/Google, sesiones firmadas ni `ARIA_ACCESS_TOKEN`; el Worker queda protegido en el borde y el deploy falla cerrado si falta `CLOUDFLARE_ACCESS_ENABLED=true`. Se retira también el botón de cerrar sesión añadido ese día |
| 2026-12-22 | Descartar Cloudflare Access e implementar HTTP Basic Auth propio en el Worker | Zero Trust pide datos de pago aunque el plan sea Free. `worker-entry.mjs` valida usuario fijo `aria` + secret `ARIA_BASIC_AUTH_PASSWORD` (SHA-256 en tiempo constante) antes de OpenNext y `assets.run_worker_first: true` cubre también los estáticos; sin clave responde 503 y el deploy falla cerrado si falta el secret |
| 2026-12-25 | Fusionar el PR #40 y desplegar Basic Auth tras cargar el usuario el secret `ARIA_BASIC_AUTH_PASSWORD` en GitHub | CI 4/4 en verde sobre `9f7f3a7`, merge commit `e7423bf` y workflow `Deploy` en verde (migraciones, `build:worker`, `wrangler deploy`, secrets). En producción sin credenciales o con clave incorrecta responde 401 con `WWW-Authenticate: Basic realm="ARIA", charset="UTF-8"` y `Cache-Control: no-store`; la prueba con clave válida la hace el usuario |
| 2026-12-25 | Fusionar el PR #44 de Dependabot y mantener #39 fuera de la serie 24.x | Next 16.5.3 incluye los parches de seguridad de diciembre, junto con OpenNext 1.21.2, Wrangler 4.177.0, `three`/`@types/three` 0.188.0 y `eslint-config-next` 16.5.3; CI 4/4 en verde sobre `40aad86`, merge commit `b111058` y `Deploy` (run `51867857839`) en verde. Auditoría: 8 avisos (4 altas: `effect` → `@prisma/config` → `prisma` y `mysql2` transitiva de Prisma; 4 moderadas de terser/OpenNext; 0 críticas). #39 (`@types/node` 26.6.12) no se fusiona por romper la serie acordada 24.x |
| 2026-12-25 | Limpiar los secrets obsoletos del Worker y las variables OAuth viejas de `.env.local` | Ningún código lee ya `ARIA_ACCESS_TOKEN`, `ARIA_SESSION_SECRET`, `ARIA_OAUTH_REDIRECT_BASE` ni `GITHUB_OAUTH_*`; se borraron del Worker y de `.env.local`, se conservó `ARIA_BASIC_AUTH_PASSWORD` y producción siguió respondiendo 401 en las mismas rutas. `.dev.vars` no se tocó |
| 2026-12-26 | Limpiar también `.dev.vars` de variables OAuth obsoletas | Se quitaron `GITHUB_OAUTH_CLIENT_ID`, `GITHUB_OAUTH_CLIENT_SECRET`, `GITHUB_OAUTH_ALLOWED_LOGIN`, `ARIA_SESSION_SECRET`, `ARIA_OAUTH_REDIRECT_BASE` y `ARIA_ACCESS_TOKEN`; quedaron las claves activas (`DATABASE_URL`, `GROQ_API_KEY`, `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`, `DATABASE_URL_UNPOOLED`). Ningún código lee las retiradas |

## Enlaces

[[Inicio]] · [[Cronología]] · [[Registro de PRs]] · [[Estado actual]]
