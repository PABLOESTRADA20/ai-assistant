---
title: Fase 4 — Modificar memorias y notas
tags: [aria, fase4, datos, auditoria]
estado: hecha
fecha: 2026-10-15 (extensiones de memoria: 2026-12-13, 2026-12-14, 2026-12-15 y 2026-12-30)
---

# Fase 4 — Modificar memorias y notas ✅

## Qué se construyó

- `update_memory` y `update_cloud_note` **por id UUID obligatorio** (validado con regex): sin id no se toca nada.
  - `update_memory`: `content` (≤4000 desde 2026-12-30), `importance` (0..1), `category`, `type`, `tags`.
  - `update_cloud_note`: `title` (≤200), `content` (≤50000), `tags`, `pinned`.
  - Lista blanca: lo que no esté ahí se ignora; si no se envía ningún campo, avisa en vez de escribir.
- `ChangeLog` (migración `20261015120000_add_change_log`, aplicada en Neon) + `app/lib/changelog.ts` con **SQL crudo** como `Note`: `entity`, `entityId`, `action`, `before`/`after` (jsonb), `actor`, `revertedAt`, `createdAt`. Solo se guardan los campos mutables.
- Límites: **30 cambios/min por registro** (`MAX_CHANGES_PER_MINUTE`, ampliado de 12 el 2026-12-30) y **un único id por llamada**. El borrado no se expone como herramienta.
- `revert_change`: reaplica `before` y marca `revertedAt`; se puede pedir por `changeId` o por `entity` + `entityId`. La segunda reversión del mismo cambio se rechaza.
- Tests: 17 en `tests/unit/data-change.test.ts` + casos en `select-tools.test.ts`; total 291 unitarios verdes en su cierre. Añadido el 2026-11-24: `tests/integration/changelog.test.ts` para el SQL crudo (jsonb, reversión única, ventana de tiempo y `NULL`); se omite sin `TEST_DATABASE_URL`.

## Extensión 2026-12-13 — memoria explícita

- `save_memory`: guarda un hecho durable con tipo, categoría, importancia y etiquetas; valida todo contra `MEMORY_TYPES` y `MEMORY_CATEGORIES` y devuelve el id.
- `forget_memory`: archiva (`isCompressed=true`) en vez de borrar. Queda auditado en `ChangeLog` y `revert_change` restaura el estado anterior.
- `memorySave` y `memoryForget` son grupos separados: pedir "recordá que..." no ofrece `update_memory`, y pedir "olvidá..." no ofrece `save_memory`.
- Intención: `RX_MEMORY_SAVE` y `RX_MEMORY_FORGET` cubren voseo (`recordá`, `guardá`, `olvidá`) y evitan falsos positivos como "me olvidé la contraseña".
- `createMemory` guarda aunque falle el embedding: `embedding=NULL`, `embeddingPending=true` y aviso en la API/Inspector; la búsqueda semántica la ignora hasta `db:reindex`.
- `rememberTurn` usa la heurística local si no hay clave o cuota de Groq; el chat web y el correo ya no dependen de esa cuota para actualizar la memoria de trabajo.
- El prompt de extracción acepta órdenes explícitas ("recordá que..."), pero guarda el hecho, no la orden; la heurística quita el imperativo inicial.
- Tests nuevos/actualizados: `memory-create.test.ts` (fail-soft y dedupe), `data-change.test.ts` (save/forget/revertir archivado), `select-tools.test.ts` y `memory-extract.test.ts`.

## Extensión 2026-12-14 — M2: memoria en el chat, filtro y exportación

- **Guardar desde el chat**: el botón **Memoria** de cada respuesta de ARIA abre un editor inline con contenido, categoría e importancia. Usa `POST /api/memory` con `source: 'chat'`, valida el tope de 2.000 caracteres y muestra conflictos sin cerrar el panel.
- **Filtro de texto en el Inspector**: selector **Semántica / Texto**. El modo texto envía `q` y Prisma filtra con `contains` + `mode: 'insensitive'` sobre `content` y `source`; no gasta embeddings. La búsqueda semántica sigue siendo el modo por defecto.
- **Exportación JSON**: descarga las memorias visibles (con los filtros activos) como `aria-memories-YYYY-MM-DD.json`; el archivo coincide con la pantalla.
- **Conflictos conservadores**: al crear una memoria se buscan vecinos con similitud ≥ **0,82**; solo se avisa si hay negación en uno de los dos textos o una marca explícita de cambio (`ahora`, `ya no`, `cambié`…). Los cambios de valor sin esas señales no se marcan.
- **Archivado reversible**: el aviso permite archivar la memoria anterior (`PATCH /api/memory/:id` con `isCompressed: true`). No se borra ni se archiva automáticamente; el Inspector las muestra con **Archivados** y permite restaurarlas.
- **Separación cliente/servidor**: `app/lib/memory-meta.ts` centraliza tipos, categorías, etiquetas y topes sin importar Prisma; `app/lib/memory-export.ts` contiene la serialización y el nombre del archivo.
- Tests: `memory-create.test.ts` (detección de negación/cambio y conflictos), `memory-search.test.ts` (`q` e inclusion de archivados), `memory-export.test.ts` y `data-change.test.ts` (`save_memory` con conflictos). Total en el cierre de M2: **55 archivos / 560 unitarios**.

## Extensión 2026-12-15 — M3: búsqueda híbrida y dedupe con etiquetas

- **Búsqueda híbrida** (`searchMemoriesHybrid`): corre en paralelo la vía vectorial y la léxica (`ts_rank_cd` en español sobre contenido + fuente), funde por id con `orFuse` y marca cada resultado con `match: 'semantic' | 'text' | 'both'`. `recall_memory` y `/api/memory/search` la usan.
- **Degradación a texto**: si el embedding falla (cuota o red), la búsqueda sigue con la vía léxica; no devuelve vacío. Los helpers puros (`orFuse`, `lexicalSim`, `normalizeLexical`) se movieron a `app/lib/search-fusion.ts` y `brain.ts` los reexporta para no romper tests.
- **Dedupe con etiquetas**: al detectar una memoria casi idéntica (≥ 0,92) se refuerza la existente, se **unen las etiquetas** (máx. 8) y se devuelve `merged: true`; la API, el chat y el Inspector lo muestran como "memoria existente reforzada".
- **Conflictos más finos**: `sin` ya no cuenta como negación (aparece en complementos como "sin azúcar") y "no solo" tampoco; las marcas de cambio cubren verbos habituales ("me mudé", "dejé de", "cambié", "pasé a/de", "empecé/comencé a", "renuncié", "terminé"). Sigue siendo conservador: no archiva nada solo.
- **UX del Inspector**: el filtro de texto busca mientras se escribe (debounce de 350 ms), cada tarjeta indica si vino por semántica, texto o ambas, y ofrece **Archivar** (reversible) o **Borrar definitivamente** con confirmación explícita.
- Tests: `memory-hybrid.test.ts` (fusión, solo-léxica, fallback y umbral), `memory-create.test.ts` (etiquetas fusionadas y conflictos) y `data-change.test.ts` (`merged`). Total: **56 archivos / 568 unitarios**.

## Aceptación en vivo (2026-10-15)

- `npm run db:smoke-changelog` contra Neon: crear memoria → `update_memory` → `ChangeLog` guarda `importance 0.5 → 0.9` → `revert_change` restaura → segunda reversión bloqueada. Limpieza total; no quedó nada de prueba.
- Desde el Worker local (`npm run preview`) por `/api/chat` (SSE) con `EMBEDDING_PROVIDER=local`: `list_cloud_notes` → `update_cloud_note` → `revert_change`, y `update_memory` → `revert_change` por entidad+id. Dos filas de `ChangeLog` con `before`/`after` y `revertedAt`.

## Huecos que destapó la prueba en vivo

1. `recall_memory` **no devolvía el `id`** → `update_memory` era inusable por el modelo. Corregido.
2. La señal de escritura de notas exigía "nube"/"mis notas" → "editá mi nota titulada X" no ofrecía la herramienta. Corregido con `RX_NOTE_MENTION`.
3. `RX_MEMORY` no reconocía el voseo "recordás". Ampliado a `recordás/recordar/acordate`.

## Decisiones

- SQL crudo en vez de regenerar el cliente Prisma: regenerarlo tocaría 43 ficheros versionados y arriesga el build de workerd.
- Escritura en grupos aparte (`memoryWrite`, `cloudNotesWrite`): leer no debe ofrecer una herramienta que modifica datos.
- No se añadió texto al `SYSTEM_PROMPT` en el cierre original (897/900 tokens): la guía vive en las descripciones de las herramientas. La extensión 2026-12-13 añadió una sección breve de memoria y el test sigue exigiendo ≤900 tokens.
- Se auditó el cambio aunque fallara el embedding: si `embed` lanza por cuota, la fila ya cambió y mejor registrar un `warning`.
- Se arrancó en paralelo a la Fase 3 (excepción autorizada): el índice es I/O y reanudable.

## Pendientes de esta fase

Ver [[Pendientes]]: la ruta de embedding con cuota agotada está implementada y cubierta con unit tests, pero no se probó en vivo con la cuota agotada; sigue el solapamiento "nota" con el vault de Obsidian. El test de integración del SQL crudo ya existe (2026-11-24), pero no se ha corrido en esta PC por falta de Docker/`TEST_DATABASE_URL`.

## Enlaces

[[Inicio]] · [[Fases/Fase 3]] · [[Datos y privacidad]] · [[Pendientes]]
