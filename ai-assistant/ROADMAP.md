# ROADMAP — ARIA

> Fuente de verdad del plan de trabajo. Se lee al **empezar** cada sesión y se actualiza al **cerrarla**.
> Una fase por sesión. No se avanza a la siguiente sin cerrar la anterior.
> Última actualización: 2026-11-25 (Fases 1–2 **aceptadas en vivo**; **Fase 3 cerrada**: último recuento real **215/215 ficheros y 1.344 trozos**, pasada sin cambios con 0 embeddings; **Fase 4 hecha** y probada en vivo, con test de integración del SQL crudo añadido; Fase 5 **descartada con evidencia**; **Fase 6 ejecutada y descartada con evidencia**: el LoRA `aria-v1` se entrenó, subió y evaluó con 24 casos nuevos, sin mejora sobre la base; **Fase 7 Parte A hecha** y **Parte B en curso** (GitHub+GitLab, tokens por entorno, distribuidor). OAuth de GitHub/Google implementado y cubierto con mocks; falta probarlo con credenciales reales, igual que la prueba en vivo de GitLab. Corregidos además: WASM en `next dev`/`next start`, distinción PR recién abierto vs. repo sin checks y dependencias de Dependabot #15/#16. OAuth fusionado en PR #24 (`93269a9`, CI 3/3); dataset ReAct/CoT con split por PR y early stopping preparado para el generador de tests, fusionado en PR #26 (`d3f64ea`, CI 3/3); PR #27 (`d0c2557`, CI 3/3) estratificó el held-out y corrigió `--max-output-chars`; Dependabot #4–#7 y #10 fusionados con CI 3/3; PR #29 y #30 fusionados con CI 3/3: prompt anti-invención, auditoría del dataset y 20 trazas LLM nuevas, total 30 → 21 aprobadas / 9 rechazadas).

## Objetivo

1. Que ARIA pueda **modificar código y archivos** con cambios pequeños y seguros, y verifique el resultado.
2. Que ARIA **conozca el código del repo** por significado, sin leer archivo por archivo.
3. (Opcional) Un **modelo propio** afinado (fine-tuning, no un modelo desde cero) dentro de ARIA.
4. Todo **sin sobrecargar la PC**: lo pesado va a la nube o es incremental.

## Estado general

| Fase | Nombre | Estado | Prioridad |
|------|--------|--------|-----------|
| 0 | Ajustes del PC (WSL, Next, Vitest) | ✅ Hecha | Alta |
| 1 | Edición precisa por parches | ✅ Hecha | Máxima |
| 2 | Verificar antes de dar por bueno (CI) | ✅ Hecha | Alta |
| 3 | Índice de código + mapa del repo | ✅ Hecha (215/215 ficheros) | Media |
| 4 | Modificar memorias y notas por id | ✅ Hecha | Media |
| 5 | Clasificador de herramientas (opcional) | ❌ Descartada (2026-10-16) | Baja |
| 6 | LoRA de estilo/código (opcional) | ❌ Descartada (2026-11-13, no mejora) | Baja |
| 7 | Escritura avanzada: borrar, ramas libres y auto-fusión | 🟦 En curso (Parte A hecha; Parte B GitHub+GitLab) | Alta |
| 8 | ARIA observable: health, readiness, logs y eval en CI | ✅ Hecha (2026-11-29) | Media |
| 9 | Resumen diario proactivo por WhatsApp | 🟦 En curso (código + tests; falta plantilla Meta y cron real) | Media |

Estados: ⬜ Pendiente · 🟦 En curso · ✅ Hecha · ⏸️ Pausada · ❌ Descartada

> Nota (2026-10-14): las Fases 1 y 2 ya estaban implementadas cuando se creó este archivo (quedaron sin
> commitear). Se marcan ✅ porque los ítems están hechos, los tests unitarios están en verde y su
> **aceptación en vivo ya se hizo** (PR real + CI sobre `PABLOESTRADA20/web_anime`; ver Fases 1 y 2).

---

## Fase 0 — Ajustes del PC ✅ (2026-10-14)

- [x] Preguntar la RAM real antes de fijar límites — **confirmado por varias fuentes del sistema**: 2 módulos de **8 GB + 8 GB = 16 GB** (`Win32_PhysicalMemory`), `TotalPhysicalMemory = 15,63 GiB` visibles (`Win32_ComputerSystem`/`Win32_OperatingSystem`), 2 ranuras ocupadas, **máximo 64 GB**. CPU **Intel Core 5 210H**, **8 núcleos / 12 hilos**.
- [x] `.wslconfig` propuesto (memoria, procesadores, `autoMemoryReclaim`) — escrito en `C:\Users\pablo\.wslconfig`: `memory=6GB`, `processors=6`, `swap=4GB` y `[experimental] autoMemoryReclaim=gradual`.
- [x] `next.config.js` con `experimental.webpackMemoryOptimizations: true` (verificar que no rompe el build de Workers) — aplicado. `next build` ✅ y `opennextjs-cloudflare build` ✅ ("OpenNext build complete"). Medición: pico **1811 MB → 1751 MB (−3 %)** → **no aporta ahorro real**.
- [x] `vitest.config.mts` con workers limitados — `maxWorkers: 4` (el nombre exacto en vitest 5.0.3 es `maxWorkers`, no `maxThreads`).
- [x] Medir RAM antes y después — tests unitarios: pico **790 MB → 373 MB (−417 MB, −53 %)** por +0,2 s. Build: sin cambio significativo.

**Aceptación:** `npm run dev` ✅ (HTTP 200 en menos de 15 s), `typecheck` ✅, `test:unit` ✅ (257 tests). El consumo **baja de forma medible** en los tests (−53 %); en el build no.

**Notas:** WSL no tiene ninguna distro instalada (`wsl -l -q` vacío), así que el efecto real de `.wslconfig` no se pudo comprobar. Fuera del roadmap se añadieron, además, `poweredByHeader: false` y cabeceras de seguridad base en `next.config.js` (aprobado por el usuario).

## Fase 1 — Edición precisa por parches (prioridad máxima) ✅

- [x] `github_apply_patch` con `{path, search, replace}` (parche simple, no diff unificado: `search` exacto hace imposible aplicar en el sitio equivocado)
- [x] Falla si `search` coincide 0 veces o más de 1
- [x] Rechaza parches que borran bloques grandes (`patchMaxRemovedLines = 120`)
- [x] Detecta si el archivo cambió entre lectura y escritura (SHA del blob)
- [x] Subir `writeFiles` a un valor razonable (`10`) y paginar `readFile` por rango de líneas
- [x] Evaluar si `MAX_TOOL_ROUNDS = 5` alcanza — se subió a `8`
- [x] Actualizar prompt de sistema, `RX_GITHUB_WRITE` y `TOOL_GROUPS`
- [x] Mantener protecciones: rama `aria/*`, sin merge, sin borrar, sin `.github/workflows`, rutas validadas, `GITHUB_WRITE_ENABLED=true` *(revisado en la Fase 7: nombre de rama libre, borrar y auto-fusión tras CI; la rama principal sigue intacta)*
- [x] Tests: ambigua, cero coincidencias, archivo cambiado, ruta prohibida, límite de tamaño, borrado excesivo, selección de herramienta en español

**Aceptación:** tests en verde ✅ y **prueba en vivo hecha (2026-10-14)**. Sobre `PABLOESTRADA20/web_anime`, ARIA leyó `README.md` (`github_read_file`) y llamó `github_apply_patch` → creó la rama `aria/anadir-linea-de-prueba-...-mv8ecrab` y el **PR #1** (`pull_request:1`, `merged:false`), con diff mínimo (**+2/−0**, solo `README.md`); `main` quedó **intacta**. La prueba se hizo desde el **Worker local** (`npm run preview`, mismo código/runtime workerd que lo desplegado) con `GITHUB_TOKEN` (token de `gh`) y `GITHUB_WRITE_ENABLED=true`; `next dev` **no** sirve para esto (su engine WASM de Prisma no se resuelve fuera de workerd).

## Fase 2 — Verificar antes de dar por bueno ✅

- [x] `github_get_check_runs` (solo lectura) con resumen del fallo
- [x] Regla en el prompt: consultar checks tras abrir o parchar un PR; nunca decir "listo" sin verlos
- [x] Parche de corrección en la misma rama, con límite de intentos (2 por PR, `MAX_FIX_ATTEMPTS = 2`)
- [x] Tests: `success`, `failure`, `pending`, sin checks, límite de reintentos

**Aceptación:** **prueba en vivo hecha (2026-10-14)** en el mismo PR #1. `github_get_check_runs` devolvió `state:"failure"` con el check fallido y sus anotaciones (tests `useComments`/`useGamification`, aviso de Node 20), y ARIA **reportó qué falló** sin darlo por bueno y **explicó por qué no parcheaba** (fallo preexistente ajeno a su cambio de README). Un 2.º `github_apply_patch` **con `branch`** commiteó en la MISMA rama (`pull_request:null`, `fix_attempts` 1→2) y el 4.º intento fue **rechazado** por `MAX_FIX_ATTEMPTS=2` ("ya recibió 2 correcciones automáticas"). Hallazgo de temporización: consultado justo tras abrir el PR, los checks aún no existían y el resumen dijo "sin checks configurados" en vez de "pendiente". **Corregido (2026-11-24)**: si el PR (o el commit de la rama) tiene menos de 2 minutos, `getCheckRuns` devuelve `state:"pending"` con `checks_registered:false` y avisa de que GitHub aún no registró los checks; `mergePullRequest` bloquea la fusión en ese caso en vez de darla por válida.

## Fase 3 — Índice de código + mapa del repo ✅

- [x] Migración Prisma + modelo `CodeChunk` con índices HNSW y GIN (siguiendo el patrón de `20261007120000_brain_hnsw` y `20261011003000_search_and_storage_indexes`) → `prisma/migrations/20261014120000_code_index/` (tabla + `CodeChunk_embedding_hnsw_idx` + `CodeChunk_fts_idx`).
- [x] `scripts/index-code.ts`: troceo por función/clase/archivo, salta ficheros sin cambios por `fileHash` (y `contentHash` por trozo), reutiliza `EmbeddingCache`, swap atómico por fichero, lotes pequeños y respeta la reserva diaria de Workers AI (`fallbackBudgetLeft`).
- [x] Búsqueda en `app/lib/code-index.ts` (`searchCode`: vectorial + léxica fundidas con `orFuse`) y herramienta `search_code` (registrada en `tools.ts`, en `selectTools` y en `TOOL_GROUPS.code`).
- [x] `REPO_MAP.md` generado por el script, reescrito SOLO si cambia su contenido (sin timestamp, para que no cambie solo).
- [x] Tests del troceado (`chunkCode`) y de la fusión (`fuseCodeScores`): 16 tests en `tests/unit/code-index.test.ts`; selección de la herramienta en español en `tests/unit/select-tools.test.ts`.
- [x] Medir neuronas de Workers AI del indexado inicial — **1.ª pasada contra Neon (2026-10-14)**: 48/185 ficheros, 248 trozos, 248 embeddings por API (0 de caché), **≈7.999 neuronas estimadas**, 13,7 min. Se cortó sola al agotar el tope diario (8.000) y es reanudable por `fileHash`. Quedan ~137 ficheros para las próximas pasadas diarias.

  **2.ª pasada (2026-10-15 UTC)**: +4 ficheros → **92/187**, 574 trozos, `repoMap: "actualizado"`. Esa noche una primera ejecución se cayó a mitad por un `P1001` transitorio de Neon ("Database not reachable") después de sumar ~40 ficheros (48→88), y la segunda ya encontró la cuota del día casi agotada (`8032/8000`), así que volvió a cortarse sola por cuota. Sin daño: el índice es reanudable por `fileHash`.

  **3.ª pasada (2026-10-16 UTC)**: `scanned 220`, `candidates 191`, `indexed 43` (los ~5 re-indexados por los cambios de Fase 4 + 38 nuevos), `unchanged 87`, 334 trozos, `embeddings.api 279` + `cache 65`, **8.028 neuronas** en 9,9 min; se cortó sola por cuota. **Índice real en la BD: 130/191 ficheros y 829 trozos** (verificado por SQL; 0 trozos sin embedding). Quedan **~61 ficheros** para la próxima pasada. Un fichero (`public/aria-countach.html`) quedó sin indexar porque su embedding falló justo en el borde de la cuota (se reintenta solo la próxima vez).

- [x] Validar la consulta real de `search_code` contra Postgres (nunca se había ejecutado): nuevo `scripts/smoke-code-search.ts` + `npm run db:smoke-code`. Contra Neon: la vía léxica (GIN + `websearch_to_tsquery('simple')`) devuelve filas, la vectorial (HNSW `<=>` + cast `::vector`) responde, y `searchCode()` devuelve hits reales (`0.857 app/api/notes/route.ts:1-20 GET`).

  **4.ª pasada (2026-10-30)**: `scanned 235`, `candidates 204`, `indexed 44`, `unchanged 160`, 236 trozos, `embeddings.api 174` + `cache 62`, **5.907 neuronas** en 478 s; `failed 0`, `quota: ok`. Índice tras esa pasada: **203/203 ficheros y 1.229 trozos** (144 con símbolos), verificado por el propio `REPO_MAP.md`. `REPO_MAP.md` quedó **excluido** del índice (`GENERATED_FILES`) porque, al indexarse a sí mismo, sus "Trozos" entraban en la cuenta y el mapa cambiaba en cada pasada.
- [x] Cerrar la aceptación (2026-10-30): pasada sin cambios → `indexed 0`, `unchanged 203`, `embeddings.api 0`, `repoMap: "sin cambios"` en 2 s. `tests/unit` en verde (335).
- [x] Reindexado final (2026-11-02): tras los cambios de Fase 6, `indexed 4` (47 trozos, `api 35` + `cache 12`, **1.078 neuronas**) y la pasada siguiente dio `indexed 0`, `unchanged 204`, `embeddings.api 0`, `repoMap: "sin cambios"`. Índice final de esa fecha: **204/204 ficheros y 1.245 trozos** (145 con símbolos).
- [x] Reindexado tras el arreglo del troceador (2026-11-23): **215/215 ficheros y 1.344 trozos** (155 con símbolos), `failed 0`; `search_code` validado de nuevo en vivo. El recuento quedó reflejado en `REPO_MAP.md`.

**Aceptación:** la ejecución sin cambios no debe llamar a ningún embedding (el `fileHash` del fichero coincide → se salta antes de trocear/embeber). La migración `20261014120000_code_index` está aplicada en Neon y el índice está **completo: 215/215 ficheros y 1.344 trozos** ✅. Verificado (2026-11-02): pasada sin cambios → `embeddings.api: 0` + `repoMap: "sin cambios"` en 2 s. Tras cualquier cambio del chunker hay que repetir la indexación con `npm run db:index-code -- --force` (añadido el 2026-11-24).

**Nota:** `REPO_MAP.md` no existe hasta la primera indexación; lo crea el script. El workflow de Actions para reindexar sigue sin crearse (solo si se pide). El troceo es heurístico (no un parser): puede partir un trozo de más, nunca perder código. Corregido (2026-10-16): su cabecera decía "Ficheros indexados: 99" pero contaba solo los ficheros **con símbolos**; ahora muestra el total real y, aparte, cuántos tienen símbolos (markdown/JSON/config no extraen símbolos). Corregido (2026-10-30): `REPO_MAP.md` se excluye del índice para que el mapa no se reindexe a sí mismo en cada pasada. Corregido (2026-11-24): `npm run db:index-code -- --force` ignora el `fileHash` y reindexa todo; la decisión está en `needsCodeReindex()` y cubierta por unitarios.

## Fase 4 — Modificar memorias y notas ✅

- [x] `update_memory` y `update_cloud_note` por id, con campos acotados. **Id obligatorio (uuid)**, validado con una regex: sin él no se toca nada (evita ediciones accidentales). `update_memory`: `content` (≤2000), `importance` (0..1), `category`, `type`, `tags`. `update_cloud_note`: `title` (≤200), `content` (≤50000), `tags`, `pinned`. Lista blanca: lo que no esté ahí se ignora. Si no se indica ningún campo, la herramienta avisa en vez de escribir.
- [x] Registro de cambios (quién, cuándo, valor anterior): tabla **`ChangeLog`** (migración `20261015120000_add_change_log`, **aplicada en Neon**) + `app/lib/changelog.ts` (SQL crudo, como `Note`): `entity`, `entityId`, `action`, `before`/`after` (jsonb), `actor`, `revertedAt`, `createdAt`. Los snapshots guardan solo los campos mutables.
- [x] Límites contra borrado o edición masiva: **12 cambios/min por registro** (`MAX_CHANGES_PER_MINUTE`, contados desde `ChangeLog` en la última ventana) y **un único id por llamada**; el borrado (`deleteMemory`/`deleteNote`) **no** se expone como herramienta.
- [x] Tests: `tests/unit/data-change.test.ts` (**17 tests**: id, campos, topes, límite, auditoría, reversión y el caso de embedding fallido) + casos nuevos en `tests/unit/select-tools.test.ts`. Total: **291 unitarios en verde** en el cierre de la fase, `typecheck` y `lint` limpios. Añadido (2026-11-24): `tests/integration/changelog.test.ts` cubre el SQL crudo contra Postgres (jsonb, reversión única, ventana de tiempo y `NULL`), con `describe.skipIf(!TEST_DATABASE_URL)`.
- [x] Reversible: **`revert_change`** reaplica `before` y marca `revertedAt`; la segunda reversión del mismo cambio se rechaza. Se puede pedir por `changeId` o por `entity` + `entityId` (último cambio de ese registro).

**Aceptación:** **prueba en vivo hecha (2026-10-15)** con el nuevo `npm run db:smoke-changelog` contra **Neon** y las herramientas reales: crea una memoria de prueba → `update_memory` → la fila de `ChangeLog` guarda antes/después (`importance 0.5→0.9`) → la memoria refleja el cambio → `revert_change` restaura el valor anterior → la 2.ª reversión se bloquea ("ya estaba revertido"). Limpieza total al terminar (no queda nada de prueba en la base). Cubre lo que los unitarios no pueden: el **SQL crudo** de `changelog.ts` contra Postgres.

**Además, probada en vivo desde el Worker local (2026-10-15)** con `npm run preview` (mismo runtime **workerd** que producción) y `/api/chat` por SSE, con `EMBEDDING_PROVIDER=local` (la cuota diaria de Workers AI estaba agotada, así que no se gastó red): ARIA llamó `list_cloud_notes` → `update_cloud_note` (nota editada) → `revert_change` (nota restaurada), y `update_memory` (memoria editada) → `revert_change` por `entity`+`entityId` (memoria restaurada); las **dos** filas de `ChangeLog` quedaron en Neon con `before`/`after` y su `revertedAt`. También se verificó que `recall_memory` devuelve el `id`. Esto confirma el **bundling de `changelog.ts` en workerd** y que `selectTools` ofrece las herramientas nuevas de verdad.

La prueba **destapó dos huecos reales** (ninguno detectable con smoke ni unitarios), ya corregidos: (1) `recall_memory` **no devolvía el `id`**, sin el cual `update_memory` era inusable por el modelo; (2) la señal de escritura de notas exigía "nube"/"mis notas", así que `update_cloud_note` era **inalcanzable** en lenguaje natural ("editá mi nota titulada X"); de paso, `RX_MEMORY` no reconocía el voseo "recordás". Ver decisiones.

**Nota:** el `SYSTEM_PROMPT` está en **897/900 tokens**, así que **no** se le añadió texto (el test `aria-core.test.ts` lo vigila): la guía vive en las descripciones de las herramientas, que solo viajan cuando `selectTools` las ofrece. Señales nuevas: `RX_MEMORY_WRITE` (verbo de cambio + "memoria/recuerdo"), `RX_WRITE_VERB` (verbo de cambio), `RX_REVERT` y `RX_NOTE_MENTION` (menciona "nota(s)" + verbo de cambio → ofrece las notas de la nube); `RX_MEMORY` se amplió a "recordás/recordar/acordate" (voseo). La escritura va en grupos **aparte** (`memoryWrite`, `cloudNotesWrite`) para que una simple lectura no ofrezca una herramienta que modifica datos.

**Pendiente de verificar (Fase 4):** ver "Pendiente de verificar" (ruta de embedding con la cuota agotada y el solapamiento "nota" con el vault de Obsidian). El test de integración del SQL crudo ya existe desde el 2026-11-24; solo falta ejecutarlo con `TEST_DATABASE_URL`.

## Fase 5 (opcional) — Clasificador de herramientas ❌ Descartada (2026-10-16)

- [x] Decidir primero si vale la pena → **no vale**. Medido con una sonda local (0 API) sobre 34 frases reales: la selección por regex daba **4 fallos de cobertura y 0 ofertas indebidas**, y los 4 eran **morfológicos** (voseo `abrí`/`buscá`/`sabés`, plural `se guardan`), no semánticos. Coste de los 25 schemas: **4.777 tok** (solo `github`: 1.027), frente a los 897 del system prompt.
- [x] Alternativa aplicada (la que este punto ya nombraba): **ampliar las regex + tests** en vez de construir el clasificador. Se cerraron los 4 huecos, se corrigió la causa raíz (**`\b` no cierra palabra tras vocal acentuada** → `(?!\w)`, como ya hacía `RX_GITHUB_WRITE`) y se añadió un test de regresión en `select-tools.test.ts`. $0, 0 latencia, determinista; 292 tests verdes.
- [ ] ~~Si seguimos: `scripts/build-tool-dataset.ts` (limpiando secretos y datos personales), notebook en Colab/Kaggle, evaluación contra regex, degradación segura a regex~~ **No aplica**: no se construye el clasificador.

**Aceptación:** ~~iguala o supera a las regex~~ **No se integra** (decisión con evidencia): un clasificador solo se justifica con muchas más herramientas y presupuesto; los fallos medidos eran morfológicos (la regex los cubre) y el fallback a regex habría que mantenerlo igualmente. Revisable si el catálogo de herramientas crece mucho.

## Fase 6 (opcional) — LoRA de estilo/código ❌ Descartada (2026-11-13)

- [x] Verificar antes de entrenar: modelos base compatibles con LoRA en Workers AI y si acepta adaptadores QLoRA.
  - **LoRA y QLoRA: sí.** Open beta y gratis; se suben con `wrangler ai finetune create` o REST (permiso *Workers AI: Edit*) y se sirven con `env.AI.run(modelo, {…, lora})`. Límites: rank `r ≤ 8` (hasta 32), adaptador < 300 MB, ficheros `adapter_config.json` + `adapter_model.safetensors`, ≤100 adaptadores/cuenta, no editable tras subir.
  - **Bases con LoRA: 9** (no 4). La primera lectura miró solo los nombres con sufijo `-lora` y **se equivocó**; la fuente correcta es el facet `?capabilities=LoRA` del catálogo: **`@cf/qwen/qwen2.5-coder-32b-instruct` (32B, de código)**, `@cf/qwen/qwq-32b` (32B, razonamiento), `@cf/meta/llama-3.2-11b-vision-instruct`, `@cf/meta/llama-3.2-3b-instruct`, `@cf/meta/llama-guard-3-8b`, `@cf/google/gemma-2b/7b-it-lora`, `@cf/meta-llama/llama-2-7b-chat-hf-lora`, `@cf/mistral/mistral-7b-instruct-v0.2-lora`.
  - **Prueba en vivo (2026-10-30, API REST):** la base `@cf/mistral/mistral-7b-instruct-v0.2-lora` **ya responde 200 sin adaptador** (antes daba 500). Con adaptadores **propios** también responde **200**: se subió el adaptador público `predibase/magicoder` corregido (`model_type: mistral`, `base_model_name_or_path: mistralai/Mistral-7B-Instruct-v0.2`) y se probó con pesos reales; además se validó Llama 3.2 3B con un adaptador de pesos cero y base `meta-llama/Llama-3.2-3B-Instruct` → 200. Los **públicos `cf-public-*` siguen dando 500** (sus metadatos apuntan a una base antigua), pero eso **no bloquea** a los adaptadores propios. Ruta de subida correcta: `POST /ai/finetunes/{id}/finetune-assets` **sin barra final** (con barra da 404).
  - **`model_type` (resuelto, 2026-10-30):** la guía de fine-tunes exige `adapter_config.json` con `model_type` ∈ {`mistral`,`gemma`,`llama`}. Aunque el catálogo marque **Qwen** como base LoRA, un adaptador Qwen **no se puede subir** con esa validación → para un adaptador propio hay que entrenar Llama o Mistral. Queda verificar en vivo si Cloudflare acepta `qwen2` igualmente. Además, `base_model_name_or_path` debe ser la base canónica (`meta-llama/Llama-3.2-3B-Instruct`, `mistralai/Mistral-7B-Instruct-v0.2`), **no** la ruta de Unsloth (`unsloth/...-bnb-4bit`): Cloudflare la valida contra su lista y rechaza/500 si no coincide.
- [x] Dataset sin secretos ni datos personales; nunca en repos públicos de Hugging Face.
  - **Hecho (2026-10-16):** `scripts/build-lora-dataset.ts` (`npm run db:dataset`) exporta las conversaciones a JSONL de chat, pasándolas por `app/lib/scrub.ts`, que tapa claves, correos, IPs, rutas con nombre de usuario, teléfonos, DNI, tarjetas y hashes. Escribe en `data/lora/` (en `.gitignore`) e imprime un informe de cuánto borró. Autoprueba sin base de datos: `npm run db:dataset -- --fake`. Tests: `tests/unit/scrub.test.ts` (14).
  - **Export real hecho (2026-10-16):** `npm run db:dataset` sobre la base real → **6 conversaciones, 6 ejemplos, 32 mensajes, 46.719 bytes**, con 1 dato anonimizado (una IP). Verificado que no se colaron claves ni correos. *(Ojo: `data/lora/aria-chat.jsonl` ya no es el de la autoprueba `--fake`.)*
  - **Dataset ampliado (2026-11-02):** el generador ahora separa la lógica pura (`scripts/lora-dataset-lib.ts`) del CLI y añade un set sintético curado (`scripts/lora-seed.ts`, 69 conversaciones / 71 ejemplos). Por defecto genera **un ejemplo por respuesta del asistente** (15 reales) + **71 sintéticos = 86**, con 1 IP anonimizada y 0 secretos detectados. Opciones: `--no-seed`, `--seed-only`, `--by-conversation`, `--with-tools` (listo para cuando haya trazas; en esta base `tools` es JSON `null`), `--min-assistant-chars`, `--max-context-messages` y `--dry`. Tests nuevos: `tests/unit/lora-dataset.test.ts` (14), incluida la comprobación de que el set sintético no dispara el scrub. El JSONL real sigue en `data/lora/` (ignorado); el set sintético sí se versiona porque no tiene datos personales.
  - **Hecho y descartado (2026-11-13):** el entrenamiento se ejecutó en Kaggle con los 86 ejemplos y el adaptador `aria-v1` se subió a Cloudflare. La comparación con **24 casos nuevos** (no usados en entrenamiento) dio **base 16 / LoRA 7 / empate 1** con el prompt de entrenamiento y **base 11 / LoRA 9 / empate 4** con el prompt de producción. El LoRA perdió corrección y completitud, y mostró repetición degenerada; no se integra. Detalle en `training/README.md`.
- [x] Puente documentación → Obsidian (cerebro).
  - **Hecho (2026-10-16):** `scripts/docs-to-vault.ts` (`npm run docs:vault`) copia `README.md`, `ROADMAP.md` y `REPO_MAP.md` a `ARIA/Repositorio ai-assistant/` del vault de Obsidian y los indexa en `VaultNote` (en el Worker no hay disco: la tabla es la única vía para el cerebro). Tests: `tests/unit/vault-docs.test.ts` (5).
  - **Ojo:** quedaron **sin vector** (cuota de embeddings agotada); con solo texto el cerebro **no** los inyecta (0,17 < umbral 0,4). Re-ejecutar `npm run docs:vault` cuando se reponga la cuota para añadir el vector (quedó programado para las 00:00 UTC).
  - **Reindexado incremental (2026-10-16):** `reindexVaultEmbeddings` ahora **omite las notas sin cambios** (`needsReindex`): una pasada sobre el vault casi no gasta cuota, y `limit` cuenta vectores **nuevos**. Forzar todo con `?force=1` (API) o `npm run db:reindex -- --force`. Test: `tests/unit/vault-reindex.test.ts` (5).
- [x] Entrenamiento en Colab/Kaggle, nunca en la PC. **Ojo:** un QLoRA de 32B (Qwen-Coder/QwQ) pide ≳24 GB de VRAM → **no cabe en GPU gratuita**; lo entrenable gratis es 3B–11B.
  - **Cuaderno completo (2026-10-30):** `training/aria-lora-kaggle.ipynb` (+ `training/README.md`) entrena un adaptador LoRA (**r=8**) en la GPU gratuita de Kaggle. Base por defecto **Llama-3.2-3B-Instruct** (`model_type: llama`), con opción **Mistral-7B-Instruct-v0.2** (`model_type: mistral`); se descarta Qwen porque su `model_type` no es subible. Incluye validación del JSONL, cálculo de longitud, separación train/eval, checkpoints por época, reanudación tras reinicio, prueba de inferencia y verificación del adaptador (rank, `model_type`, <300 MB). **Ejecutado (2026-11-13)** en Kaggle con los 86 ejemplos; el adaptador se subió como `aria-v1`, se evaluó y se borró.
  - **Opciones sin gastar la PC (2026-10-16):** (a) **Kaggle gratis**: ~30 h/semana de GPU (P100/T4 de 16 GB) → QLoRA de 7B; (b) **Colab gratis**: T4 de 16 GB; (c) **LocalAI con backend TRL en CPU**: entrena sin GPU, pero lentísimo (solo ~1B); (d) **Ollama local**: no entrena, pero *usa* un 3B cuantizado en ~2–3 GB de RAM, sin GPU, para tareas simples.
- [x] Comparación lado a lado en 20 o más casos reales.
  - **Hecha (2026-11-13):** 24 casos nuevos, 2 condiciones (prompt de entrenamiento y prompt de producción), 96 generaciones y 48 comparaciones ciegas. Resultado: no hay mejora; `aria-v1` se descarta.

**Aceptación:** mejora medible o se recomienda no integrarlo. **Cierre (2026-11-13):** se ejecutó el entrenamiento y la comparación; `aria-v1` no mejora a la base, pierde corrección/completitud y muestra repetición degenerada, así que **no se integra**. La primera evaluación (2026-10-16, "❌ Descartada") partía de un dato falso ("solo bases 2B–7B"); el bloqueo de serving quedó **resuelto (2026-10-30)**. Para reintentar haría falta un dataset mucho mayor (cientos o miles de ejemplos), un set held-out y early stopping; con 86 ejemplos no se justifica. Un 32B no cabe en GPU gratuita, así que el objetivo realista sigue siendo 3B–7B.

**Seguimiento (2026-11-19/20):** piloto para crear señal antes de reintentar un LoRA. `npm run pilot:demo` usa un completor determinista (sin red) y `npm run pilot:llm -- --live` usa Groq con `GROQ_API_KEY`; ambos toman el diff de git, anonimizan con `scrubText` antes de enviarlo, usan el system prompt de producción y guardan trazas en `data/traces/` (ignorado). Aplicaciones: propuesta de test unitario y resumen de PR, con veredicto `--verdict=` y `--score=`. El modo real es opt-in (`--live`), no despliega, no toca la BD y **no reabre la Fase 6**. Si `gpt-oss` intenta llamar herramientas, se usa `qwen/qwen3.8-27b` con `--max-tokens=900`. **Ejecución real (2026-11-20):** trazas generadas con `qwen/qwen3.8-27b` y veredicto `needs-review`. `npm run pilot:eval` evalúa esas trazas con una rúbrica de 0-5 y ejecuta los tests propuestos en un worktree temporal; los veredictos van a `data/traces/eval.jsonl`. Primera corrida: 4 trazas, 1 `ci-passed` (resumen de PR) y 3 `ci-failed` (dos tests proponían paths existentes y uno asumía `Object.isFrozen`). **No se reabre la Fase 6** hasta tener veredictos y un dataset con held-out. Para acumular señal sobre cambios reales, `pilot:llm -- --ref=<commit>` toma el diff de un PR ya fusionado contra su primer padre y `--retries=` reintenta los 429 respetando el tiempo de Groq. **Lote 2026-11-23:** 10 trazas LLM sobre PRs #17/#18/#19 y working tree → 6 aprobadas y 4 rechazadas; por tarea, tests **2/6** y resúmenes **4/4**. El fallo del test restante fue inventar una API (`evaluatePilot`) que no existe. **Dataset ReAct/CoT listo (2026-11-24):** `npm run pilot:dataset` cruza trazas con su última evaluación, guarda solo `test-generation`, convierte los 4 fallos en correcciones (sin repetir el código malo), separa por PR (`meta.ref`) y escribe `data/lora/testgen-react/{train,valid}.jsonl` y `manifest.json` con early stopping (`valid_loss`, `patience=2`); corrida inicial 6 ejemplos, 4/2 con `valid` estratificado (un aprobado y un fallo). **Actualización (2026-11-25):** el prompt pide verificar símbolos contra el diff y el dataset ejecuta `auditTestgenExamples` (fuga de grupos, veredictos en `valid`, secretos, `evaluatePilot(` y paths); `groupOf` usa `meta.ref`, luego `changedFiles` y nunca el repo. Con 20 trazas nuevas hay **30 trazas → 21 aprobadas / 9 rechazadas**, tests **7/16** y resúmenes **14/14**; el dataset quedó en **16 ejemplos** (7 OK / 9 corrección), `12 train / 4 valid`, 16 grupos, auditoría limpia. Sigue sin abrirse la Fase 6.

## Fase 7 — Escritura avanzada: borrar, ramas libres y auto-fusión 🟦 En curso (2026-10-16)

**Petición del usuario:** que ARIA pueda **agregar, borrar y modificar** archivos, **conectarse con varias plataformas** e **iniciar sesión**, y crear ramas. Decisiones tomadas con el usuario (preguntas del 2026-10-16):
- Llegar a la rama principal: **fusionar sola, SOLO si las pruebas pasan** (no escritura directa).
- Capacidades nuevas: **borrar archivos**, **ramas con nombre libre**, **modificar** archivos.
- Plataformas/login: **solo GitHub por ahora** + **tokens por plataforma** + **OAuth** — aclaró que es **solo para él** (una sola persona), no multiusuario.

Se partió en dos: **Parte A** (esta fase) y **Parte B** (plataformas/login, más abajo, sin empezar).

### Parte A — hecho en esta sesión

- [x] `github_delete_file`: borra archivos abriendo un PR (una rama nueva o una existente). Nunca borra carpetas enteras ni `.github/workflows`; respeta el tope de 10 archivos. (`deleteFiles` en `app/lib/github.ts`)
- [x] **Ramas con nombre libre**: `applyPatch`, `createPullRequest` y `deleteFiles` aceptan cualquier nombre válido (`isValidBranchName`), **salvo la rama principal** (`validateBranch`). Se quitó el requisito del prefijo `aria/*`.
- [x] `github_merge_pull_request`: fusiona el PR **solo si el CI pasó**; vuelve a consultar los checks antes de fusionar, rechaza si están en cola o fallidos, avisa si el repo no tiene checks, y no fuerza si hay conflictos. Interruptor **aparte** `GITHUB_AUTO_MERGE=true` (activar la escritura no arrastra la fusión).
- [x] Prompt de sistema, `RX_GITHUB`/`RX_GITHUB_WRITE` y `TOOL_GROUPS.githubWrite` actualizados (el prompt sigue ≤900 tokens, recortado al añadir dos herramientas).
- [x] Docs: `README.md` (GitHub seguro + tabla de variables) y `.dev.vars.example` (`GITHUB_AUTO_MERGE=false`).
- [x] Tests: `tests/unit/github-write.test.ts` (15) — borrado, rechazo de la rama principal, rutas prohibidas, fusión con CI en verde/en cola/fallido/ausente/conflicto, y validación de nombres de rama; `github-patch.test.ts` y `select-tools.test.ts` actualizados.

**Aceptación:** tests en verde ✅ (pendiente: **prueba en vivo** y `npm run lint`/`typecheck`). Garantía central que **no** se relaja: ARIA **nunca** escribe directo en la rama principal; todo pasa por un PR, y la fusión (si se habilita) exige CI en verde.

### Parte B — en curso (plataformas y login)

- [x] **Capa de proveedores**: interfaz compartida en `app/lib/git-hosts.ts` + `app/lib/git-common.ts`, distribuidor `app/lib/git.ts`. Implementados **GitHub** y **GitLab** (v4). **Bitbucket** registrado como "reconocida pero no implementada".
- [x] **Tokens por plataforma**: por variables de entorno (`GITHUB_TOKEN`, `GITLAB_TOKEN`, `BITBUCKET_TOKEN`). Sin almacenamiento en BD. Documentado en `.dev.vars.example`.
- [x] **Ruteo unificado**: las herramientas `github_*` siguen con el mismo nombre pero enrutan por plataforma (`owner/repo` = GitHub, `gitlab:grupo/proyecto` o URL de GitLab).
- [x] **GitLab funcional a nivel código**: leer/escribir por rama, abrir MR, consultar pipelines/checks, auto-fusión con CI en verde (mismos guardarraíles que GitHub).
- [x] **Endpoint `/api/platforms`**: muestra qué plataformas tienen token/configuración.
- [x] **UI actualizada**: panel "Repositorios (GitHub / GitLab)" acepta `gitlab:` y URLs, cabecera actualizada.
- [x] **OAuth en código (FASE 7)**: `/api/auth` anuncia los proveedores configurados; `/api/auth/oauth/start` guarda un `state` anti-CSRF en cookie HttpOnly y redirige; `/api/auth/oauth/callback` canjea el código, lee el perfil, exige que la identidad esté en la lista blanca **de un solo usuario** y entrega una sesión firmada (HMAC-SHA256) que viaja en `Authorization: Bearer` (el SSE no cambia). La cookie `aria_token` sigue sin autorizar. Botones GitHub/Google en el login y tests con `fetch` inyectado (`tests/unit/oauth*.test.ts`, `auth-client.test.ts`).
- [ ] **OAuth real**: falta crear las apps en GitHub/Google, definir `*_OAUTH_CLIENT_ID`, `*_OAUTH_CLIENT_SECRET`, `*_OAUTH_ALLOWED_*`, `ARIA_OAUTH_REDIRECT_BASE` y `ARIA_SESSION_SECRET`, y probar el flujo de extremo a extremo. **La Fase 7 no se cierra hasta entonces**.
- [ ] **Prueba en vivo con GitLab**: validar lectura/escritura+MR con un token real.

## Fase 8 — ARIA observable ✅ (2026-11-29)

- [x] `/api/health`: liveness barato y público, sin BD ni secretos.
- [x] `/api/ready`: readiness protegido con BD, IA y estado de integraciones opcionales.
- [x] `app/lib/observability.ts`: `requestId`, logs JSON y redacción de secretos.
- [x] `app/lib/readiness.ts`: comprobaciones testeables sin red ni Prisma.
- [x] Instrumentación de chat y WhatsApp con `requestId`, duración, tool calls y errores.
- [x] Smoke de CI ampliado con `/api/health`.
- [x] `eval:retrieval` en CI.
- [x] Tests: `observability`, `readiness` y rutas; total 559 unitarios en verde.
- [x] `npm run build` y `npm run build:worker` verdes.

**Aceptación:** una petición fallida deja un log con `requestId`; `/api/health` responde 200 y `/api/ready` 503 si falta BD o IA; el Worker bundle incluye las nuevas rutas.

## Fase 9 — Resumen diario proactivo (en curso, 2026-11-29)

- [x] Custom worker `worker.ts` con `scheduled` para Cron Triggers.
- [x] `wrangler.jsonc`: `main` y `triggers.crons` (07:00 America/Lima).
- [x] `/api/cron/daily-summary`: protegido con `CRON_SECRET`, idempotente por fecha.
- [x] Colectores de PRs/MRs abiertos con estado de CI (GitHub y GitLab).
- [x] Pendientes de conversaciones y compromisos desde memoria.
- [x] Plantilla de WhatsApp + envío y fallback de texto.
- [x] Tests de render y del cron.
- [ ] Crear y aprobar la plantilla `aria_resumen_diario` en Meta.
- [ ] Probar el cron real con `wrangler dev --test-scheduled`.
- [ ] Verificar idempotencia y "Ver detalle" en WhatsApp.

---

## Registro de decisiones

| Fecha | Decisión | Motivo |
|-------|----------|--------|
| 2026-10-14 | Parches (Fase 1) y verificación por CI (Fase 2) van antes que el índice | El objetivo principal es poder modificar archivos; el índice mejora el contexto pero no es requisito |
| 2026-10-14 | Mapa del repo se fusiona con la Fase 3 | El índice ya cubre gran parte de lo que daría el mapa |
| 2026-10-14 | Modelo propio pasa a opcional y al final | No mejora la edición de código; el modelo actual razona mejor |
| 2026-10-14 | Fase 0: se conserva `webpackMemoryOptimizations: true` pese a no medir ahorro | No rompe nada y ayuda cuando la RAM es escasa (p. ej. CI); el ahorro real está en `maxWorkers` |
| 2026-10-14 | Fase 0: no se usa `isolate: false` en Vitest | Compartiría el registro de módulos entre archivos; `github-patch` y `github-checks` mockean Prisma con estados distintos y se pisarían |
| 2026-10-14 | Fase 3: un solo modelo `CodeChunk` (el hash del fichero se repite por trozo), sin tabla `CodeFile` aparte | El `fileHash` basta para saltar la reindexación de lo que no cambió; una tabla extra no aporta y suma mantenimiento |
| 2026-10-14 | Fase 3: índice léxico con configuración `simple` (sin stemming) | El código se busca por identificadores literales (`saveNote` debe casar con `saveNote`), no por raíces de español |
| 2026-10-14 | Fase 3: `search_code` NO se gatea por repos configurados | El índice vive en la BD y lo llena un script local; no depende de GitHub |
| 2026-10-14 | Fase 3: se recortó el system prompt (búsqueda web y GitHub) al añadir `search_code` | El prompt no puede crecer de 900 tokens; el detalle ya vive en las descripciones de las herramientas |
| 2026-10-14 | Fases 1–2: aceptación en vivo desde el **Worker local** (`npm run preview`) con token de `gh`, no desde la app desplegada | Evita depender de `ARIA_ACCESS_TOKEN` y usa el mismo runtime (workerd) que producción; `next dev` no resuelve el engine WASM de Prisma |
| 2026-10-15 | Fase 4: auditoría en tabla nueva `ChangeLog` con acceso por **SQL crudo** (no se regenera el cliente Prisma) | Mismo patrón que `Note`: el cliente generado (workerd) ya quedó sin `CodeChunk`; regenerarlo tocaría 43 ficheros versionados y arriesga el build |
| 2026-10-15 | Fase 4: la escritura va en grupos aparte (`memoryWrite`, `cloudNotesWrite`), no dentro de `memory`/`cloudNotes` | Leer no debe ofrecer una herramienta que modifica datos; cada schema de más cuesta tokens y empuja al modelo a usarlo |
| 2026-10-15 | Fase 4: no se añadió texto al `SYSTEM_PROMPT` (está en 897/900 tokens) | El detalle vive en las descripciones de las herramientas, que solo viajan cuando `selectTools` las ofrece |
| 2026-10-15 | Fase 4: se arrancó **en paralelo** a la Fase 3 (que solo espera cuota diaria) | El índice es I/O y reanudable; el código de Fase 4 no depende de él. Excepción puntual a "una fase por sesión", autorizada por el usuario |
| 2026-10-15 | Fase 4: `update_memory` audita el cambio aunque falle el recálculo del embedding | `updateMemory` escribe los campos antes de embeber; si `embed` lanza (cuota agotada) la fila ya cambió: mejor auditarla con un `warning` que dejarla sin registro |
| 2026-10-15 | Fase 4: `recall_memory` ahora devuelve el `id` de cada memoria | Sin id, `update_memory` (que trabaja por id) era **inusable por el modelo**: lo demostró la prueba en vivo. El id no es sensible y era imprescindible |
| 2026-10-15 | Fase 4: `update_cloud_note` se ofrece con solo mencionar "nota(s)" + un verbo de cambio (`RX_NOTE_MENTION`), sin exigir "nube" | La prueba en vivo mostró que "editá mi nota titulada X" **no** ofrecía la herramienta (inalcanzable en lenguaje natural). Si el mensaje también habla del vault, el modelo ve las dos familias y elige por las descripciones |
| 2026-10-15 | Fase 4: se amplió `RX_MEMORY` a "recordás/recordar/acordate" (voseo) | La prueba en vivo mostró que "¿Recordás ...?" no ofrecía `recall_memory` (la regex solo cubría "recuerd-"): una orden en voseo caía en el olvido |
| 2026-10-16 | Fase 3: `REPO_MAP.md` se deja **solo como documento** (ni herramienta ni inyección en el contexto) | Pesa ≈2.282 tokens (144 líneas) y el prompt no puede crecer de 900; `search_code` ya encuentra símbolos por significado. El fichero se sigue generando y versionando, así que la opción queda abierta sin coste |
| 2026-10-16 | Fase 5: **no se construye el clasificador**; se amplían las regex + tests | Sonda local sobre 34 frases: 4 fallos de cobertura y 0 falsos positivos, todos **morfológicos** (voseo `abrí`/`buscá`/`sabés`, plural `se guardan`) y arreglables por regex. Los 25 schemas cuestan 4.777 tok, así que la selección importa, pero un clasificador añadiría latencia/cuota y exigiría fallback a regex igualmente. Evidencia temporal (no commiteada) |
| 2026-10-16 | Fase 5: se usa `(?!\w)` en vez de `\b` al final de un grupo que puede terminar en vocal acentuada | En JS `\w` = `[A-Za-z0-9_]`: `\b` NO ve el final de palabra tras `á`/`í`/`é`, así que `abrí\b` o `buscá\b` fallaban. Afectaba a `LOOKS_LIKE_ORDER`, `RX_APPS` y `RX_CODE_SEARCH`; `RX_GITHUB_WRITE` ya usaba `(?!\w)` |
| 2026-10-16 | Fase 6: se **corrige** la verificación y la fase **se reabre** (no se descarta) | El primer veredicto "solo 5 bases 2B–7B" salió de mirar los nombres `-lora` y era **falso**: el facet `?capabilities=LoRA` del catálogo lista **9** bases, incluidas `@cf/qwen/qwen2.5-coder-32b-instruct` (32B, de código) y `@cf/qwen/qwq-32b` (32B). Probado en vivo: la base Qwen-Coder-32B → 200; el LoRA público (Mistral) → **500**. Bloqueo real: inferencia LoRA rota (beta) + entrenar un 32B no cabe en GPU gratis |
| 2026-10-16 | Fase 6: el artefacto de despliegue es un adaptador **LoRA estándar** (también si se entrena con QLoRA) | Unsloth/PEFT ya exportan `adapter_config.json` + `adapter_model.safetensors` con `target_modules` (p. ej. `q_proj`/`v_proj`); basta cumplir rank ≤8, <300 MB y el `model_type`. Entrenar con QLoRA no cambia el formato aceptado |
| 2026-10-16 | Fase 6: el **conjunto de datos** se genera local y anonimizado (`npm run db:dataset`); el **entrenamiento** irá a GPU gratuita en la nube | Datos personales y secretos fuera (y nunca en repos públicos de Hugging Face); la PC no tiene GPU, así que un QLoRA de 7B se hace en Kaggle/Colab |
| 2026-10-16 | Fase 6: la documentación del proyecto se copia al vault de Obsidian (`npm run docs:vault`) y se indexa en `VaultNote` | El Worker no ve el disco del PC: copiar el `.md` solo lo muestra en Obsidian; para que el cerebro lo use hay que indexarlo en la tabla |
| 2026-10-16 | Fase 6: el reindexado del vault es **incremental** (`needsReindex`) | Reembeber todo el vault en cada pasada quema la cuota de Workers AI; omitir las notas cuyo contenido limpio no cambió (y las que ya tienen vector) la reserva para lo nuevo. `force` queda para forzar |
| 2026-10-16 | Fase 6: el cuaderno de entrenamiento se versiona en `training/` (`.ipynb` + README), con los datos **fuera** del repo | El cuaderno no contiene datos personales (el JSONL vive en `data/lora/`, ignorado por git); versionarlo deja el procedimiento listo para repetirlo en Kaggle/Colab |
| 2026-11-13 | Fase 6: se **descarta** el adaptador `aria-v1` después de evaluarlo | 24 casos nuevos, juez ciego: base 16 / LoRA 7 / empate 1 con prompt de entrenamiento; base 11 / LoRA 9 / empate 4 con prompt de producción. LoRA perdió corrección/completitud y repitió líneas; no se integra |
| 2026-10-16 | Fase 7: "llegar a la rama principal" se hace **fusionando el PR tras CI en verde**, no escribiendo directo | Lo pidió así el usuario ("fusionar sola tras pasar las pruebas"). Escribir directo en `main` no tiene revisión ni red de seguridad; la fusión condicionada al CI mantiene el flujo actual y añade la garantía de que no entra nada roto |
| 2026-10-16 | Fase 7: la auto-fusión usa un interruptor **aparte** (`GITHUB_AUTO_MERGE`) | Poder escribir en una rama no debe implicar poder meter cambios en la principal; sumar una capacidad destructiva exige una activación explícita distinta |
| 2026-10-16 | Fase 7: ramas con **nombre libre**, validado y **nunca la rama principal** (`isValidBranchName`/`validateBranch`) | El usuario pidió nombres libres; se quita el prefijo `aria/*` sin perder la única garantía que importa: no escribir directo en `main`. El validador evita inyección de referencias en la API de GitHub |
| 2026-10-16 | Fase 7: si el repositorio **no tiene checks**, la auto-fusión permite fusionar (avisando) | "Fusionar tras pasar las pruebas" no aplica cuando no hay pruebas configuradas; exigir `success` bloquearía para siempre a los repos sin CI. Se distingue `none` (sin checks) de `pending` (en cola), que sí bloquea |
| 2026-10-16 | Fase 7: plataformas/login (GitLab, OAuth) van a una **Parte B** separada, sin empezar | El usuario aclaró que es **solo para él** (no multiusuario); montar la abstracción de proveedores + OAuth es un trabajo grande y de otro tipo, que no debe bloquear las tres capacidades concretas que pidió (borrar, ramas libres, auto-fusión) |
| 2026-10-30 | Fase 3: `REPO_MAP.md` se **excluye** del índice (`GENERATED_FILES` en `isIndexedFile`) | Se genera a partir del propio índice: al indexarlo, sus "Trozos" entraban en la cuenta y el mapa cambiaba en cada pasada, así que la aceptación (`embeddings.api: 0`) nunca llegaba. Excluido, la pasada sin cambios ya da cero |
| 2026-11-25 | El WASM de Prisma 7 se externaliza **solo** en el build del worker | En workerd hay que entregar un `WebAssembly.Module` precompilado; en Node (`next dev`/`next start`) ese externalizado buscaba el `.wasm` bajo `.next/server/...` y no lo copiaba ahí. La decisión vive en `scripts/next-wasm.cjs` y se activa por `OPENNEXT_WASM=1` o por `NEXT_PRIVATE_STANDALONE=true`, que es lo que OpenNext marca al construir. El parche de `build:worker` reescribe los 16 imports de `query_compiler_fast_bg.wasm?module`. |
| 2026-11-24 | PR recién abierto sin checks = `pending`, no `none` | GitHub publica los check runs segundos después; decir "sin CI" hacía que la auto-fusión aceptara un PR que aún no había corrido las pruebas. Se usa la fecha del PR/commit con margen de 2 min; `checks_registered:false` bloquea la fusión |
| 2026-11-24 | `npm run db:index-code -- --force` para reindexar todo tras cambiar el chunker | El salto por `fileHash` es la puerta de costo normal, pero un cambio en `chunkCode` altera los trozos sin cambiar los ficheros: hacía falta una salida explícita. La regla es `needsCodeReindex()` y tiene unitarios |
| 2026-11-24 | Fusionar Dependabot #15 y #16; no saltar a Actions mayores antiguos | #16 (CI verde) trae Next 15.5.29, OpenNext 1.20.17, Prisma 6.19.3, wrangler 4.164.0 y Vitest 5.1.0 dentro de las series permitidas y reduce la auditoría de 20 a 18 avisos; #15 mueve `action-gh-release` a v3 (Node 24) con CI verde. #4–#7 y #10 se fusionaron el 2026-11-25 con CI 3/3; #11 (@types/node 26) y #12 (Tailwind 4) quedan fuera por las versiones acordadas; #9 (react-dom) falla CI; #8 estaba cerrado |
| 2026-11-25 | Puerta de calidad en `pilot:dataset` antes de escribir | El dataset falla el CLI si hay fuga de grupo, veredictos ausentes en `valid`, secreto sin limpiar, `evaluatePilot(` o path fuera de `tests/unit/`; el informe queda en `manifest.audit`. Así una corrección no convierte el fallo conocido en dato de entrenamiento |
| 2026-11-25 | La auditoría de secretos compara texto, no conteo de redacciones | `scrubText` es idempotente en el texto: una ruta ya anonimizada vuelve a contar una redacción sin cambiar nada. Solo marcar si el contenido cambia evita falsos positivos y permite regenerar el dataset con 16 ejemplos |
| 2026-11-25 | Next 16 con webpack explícito y ESLint CLI, sin cambiar React | Next 16 activa Turbopack por defecto, pero `next.config.js` externaliza el WASM de Prisma: se fuerza `next dev/build --webpack` y se migran `next lint` (eliminado) y `.eslintrc.json` a `eslint.config.mjs` con ESLint 9. Las reglas experimentales de React Compiler se desactivan para no reescribir componentes en este salto. React 18 sigue admitido (aviso de deprecación para Next 17) |

### Dependabot y versiones (2026-11-24)

- **Fusionados**: #15 (`softprops/action-gh-release` 2→3, runtime Node 24) y #16 (13 actualizaciones: Next 15.5.29, `@opennextjs/cloudflare` 1.20.17, Prisma 6.19.3, `wrangler` 4.164.0, Vitest 5.1.0, `diff` 9). Ambos con los 3 checks del workflow en verde y merge commit.
- **Fusionados (2026-11-25)**: #4–#7 (Actions: upload-artifact 7, checkout 7, setup-node 7, setup-java 6) y #10 (dotenv 18); los cinco con CI 3/3 y sin cambios de Prisma/Next/Tailwind/React. Auditoría estable: 18 avisos (5 altas, 13 moderadas, 0 críticas).
- **Abiertos y excluidos**: #11 (`@types/node` 26, la decisión fija 24.19.1), #12 (Tailwind 4, la decisión fija 3.4.x) y #9 (`react-dom`/`@types/react-dom`, CI roja). #8 ya estaba cerrado. No se cierran sin una decisión explícita, para no reescribir el historial de Dependabot.
- **OpenNext 1.20.16**: evaluado; su peer exige `next >=15.5.29 <16`, así que no se puede subir solo desde 15.5.28. #16 trae 1.20.17 junto con Next 15.5.29. Más adelante se confirmó que 1.20.17 también admite `next >=16.4.5`, por lo que permitió el salto a Next 16.4.6 sin cambiar OpenNext ni quitar el parche de WASM.
- **Auditoría tras #16**: 18 vulnerabilidades (5 altas, 13 moderadas, 0 críticas); antes eran 20 (5 altas, 15 moderadas). El 2026-11-25 el usuario **autorizó explícitamente** Prisma 7 y Next 16. Tras #32 (Prisma 7.10.1) bajó a 17 (4 altas); tras este salto (Next 16.4.6 + ESLint 9) queda en **10 (3 altas, 7 moderadas, 0 críticas)**. Las 3 altas restantes vienen de `effect` → `@prisma/config` → `prisma` y solo se resolverían con Prisma 8 RC, no autorizado; el parche de WASM sigue aplicando (16 imports).

## Pendiente de verificar

- ~~**RAM real**: confirmar.~~ **Resuelto (2026-10-14)**: 16 GB (2×8 GB), 8C/12T; verificado con `Win32_PhysicalMemory`, `Win32_ComputerSystem` y `Win32_OperatingSystem`.
- **`.wslconfig`**: sin distro WSL instalada no se pudo medir su efecto; requiere instalar/arrancar una distro tras `wsl --shutdown`.
- ~~**Fases 1 y 2**: falta la prueba en vivo (edición real en rama `aria/*` y PR con CI).~~ **Resuelto (2026-10-14)**: aceptación en vivo hecha sobre `PABLOESTRADA20/web_anime` (PR #1: rama `aria/*` + diff mínimo `+2/−0`; CI detectado como `failure` y reportado; parche de corrección en la misma rama; tope de 2 correcciones enforced). Ver Fases 1 y 2.
- ~~**Fase 2 — matiz de temporización** (mejora posible, no bloquea): al llamar `github_get_check_runs` **inmediatamente** tras abrir el PR, GitHub todavía no había creado el check (0 checks) y el resumen respondió `state:"none"` ("sin checks configurados"), cuando lo correcto sería "pendiente, reintenta". Opciones: que la herramienta distinga "sin checks configurados" de "checks aún no registrados", o que el prompt pida reintentar antes de concluir.~~ **Resuelto (2026-11-24)**: se distingue por la fecha de creación del PR (o del commit de la rama) con un margen de 2 minutos; si no hay checks y es reciente, devuelve `pending` + `checks_registered:false` y la auto-fusión espera. Ver Fase 2.
- **CI de `web_anime` ya roto en `main`**: sus tests (`useComments`, `useGamification`) fallan desde antes de la prueba (y los `Deploy` de `main` también salen en rojo); por eso cualquier PR sale en rojo. No es un fallo de ARIA y no se tocó.
- ~~**Fase 3**: el índice iba por 130/191 ficheros y faltaba terminarlo.~~ **Resuelto**: `npm run db:index-code` lo terminó el 2026-11-02 (**204/204 ficheros y 1.245 trozos**) y, tras el arreglo del troceador, el 2026-11-23 quedó en **215/215 ficheros y 1.344 trozos** (155 con símbolos, `failed 0`). La consulta real de `search_code` contra Postgres está validada (`npm run db:smoke-code`). Si vuelve a cambiar el chunker, repetir con `npm run db:index-code -- --force` (2026-11-24). Nota: hoy **nada lee `REPO_MAP.md`**; la app usa `search_code` y el mapa queda solo como documento (el prompt no puede crecer de 900 tokens).
- **Neon — `P1001` transitorio (2026-10-15)**: una pasada del índice se cayó a mitad con "Database not reachable" y volvió a responder segundos después (posible cold start del pooler). El indexado es reanudable; si reaparece, reintentar.
- ~~**Fase 4 — prueba desde el Worker local**: la aceptación se hizo con `npm run db:smoke-changelog` (herramientas reales contra Neon) + 291 tests unitarios, pero **no** desde `npm run preview` chateando con ARIA.~~ **Resuelto (2026-10-15)**: hecha desde el Worker local (workerd) por `/api/chat` (SSE) con `EMBEDDING_PROVIDER=local`. Verificados `list_cloud_notes` → `update_cloud_note` → `revert_change` (nota restaurada) y `update_memory` → `revert_change` por `entity`+`entityId` (memoria restaurada), con las dos filas de `ChangeLog` (`before`/`after` + `revertedAt`) en Neon, y `recall_memory` devolviendo el `id`. Destapó y arregló dos huecos (id de `recall_memory` y señal de escritura de notas) + el voseo de `RX_MEMORY`; ver decisiones.
- **Fase 4 — solapamiento "nota"** (a vigilar; no bloquea): ofrecer las notas de la nube con solo "nota(s)" + verbo de cambio puede chocar con el **vault de Obsidian** (que ya se ofrece con `RX_VAULT`). En la prueba el modelo eligió bien (el mensaje nombraba la herramienta); vigilar si en uso real edita la nota equivocada. Alternativa: exigir "nube"/"ARIA" o desambiguar por título conocido.
- **Fase 4 — cuota de Workers AI agotada**: si `update_memory` cambia el `content` con la cuota del día agotada, `updateMemory` escribe los campos y **después** falla al recalcular el embedding (`embed` lanza). El tool relee y **audita igual** el cambio, devolviendo un `warning` (hay test unitario; **la prueba en vivo usó `EMBEDDING_PROVIDER=local`, así que esta ruta sigue sin probar en vivo**). Decidir si conviene reencolar el embedding para la pasada siguiente.
- ~~**Fase 4 — test de integración**: falta un test en `tests/integration` que valide el SQL crudo de `changelog.ts` contra Postgres; hoy es imposible en esta PC (sin Docker ni `TEST_DATABASE_URL`). El smoke `db:smoke-changelog` lo cubre a mano.~~ **Resuelto (2026-11-24)**: añadido `tests/integration/changelog.test.ts`; se omite sin `TEST_DATABASE_URL` y se ejecuta con `npm run test:integration` cuando haya Postgres de pruebas. En esta PC sigue sin poder correrse (no hay Docker).
- ~~**Versión de Next** (**confirmado 2026-10-14**): el árbol instalado es `next@15.5.25` ... `npm ci` lo alinearía a 15.5.27 cuando convenga.~~ **Resuelto (2026-11-25)**: con autorización explícita se subió a **Next 16.4.6**, **Prisma 7.10.1** y **ESLint 9.39.5**; `@opennextjs/cloudflare` sigue en 1.20.17, `wrangler` 4.164.0, Vitest 5.1.0 y React 18.3.1. El build de Node y el de Worker (`build:worker`, con los 16 imports WASM parcheados) pasan.
- ~~**Compatibilidad de Next con `@opennextjs/cloudflare` 1.20.6**~~ **Resuelto (2026-11-25)**: `@opennextjs/cloudflare` 1.20.17 declara el peer `next >=15.5.29 <16 || >=16.4.5`, así que cubre Next 16.4.6 sin bandera de versión. Se conserva `webpack` explícito por el WASM de Prisma.
- ~~Datos del repo tomados del prompt original (líneas de código, migraciones, límites): confirmar al leer el repo (Fase 3).~~ **Resuelto (2026-10-14)**: leídos directamente del repo durante la Fase 3.
- ~~**Fase 6 — bases `-lora` caídas (2026-10-16)**~~ **Resuelto (2026-10-30)**: la base `mistral-7b-instruct-v0.2-lora` ya responde **200 sin adaptador**, y un adaptador **propio** con la base canónica también responde **200** (probado con `predibase/magicoder` corregido y con pesos cero para Llama 3.2 3B). Los **públicos `cf-public-*` siguen dando 500**, pero no bloquean a los propios. La ruta de subida es `/finetunes/{id}/finetune-assets` **sin barra final**.
- ~~**Fase 6 — falta de evaluación real**~~ **Resuelto (2026-11-13)**: se entrenó `aria-v1`, se subió y se comparó con 24 casos nuevos. No supera a la base y se descarta; el finetune se borró de Cloudflare. No reintentar sin un dataset mucho mayor y un set held-out.
- **Fase 6 — `model_type` para Qwen**: la guía de fine-tunes (abr-2026) solo menciona `mistral`/`gemma`/`llama`, pero el catálogo marca Qwen como base LoRA. Verificar si un adaptador Qwen (`model_type: qwen2`) se acepta al subirlo.
- **Cifras de Unsloth/Colab (Fase 6): son de terceros** (no verificadas).
- **Fase 7 — prueba en vivo pendiente**: las funciones nuevas (`github_delete_file`, `github_merge_pull_request` y las ramas libres) están cubiertas por tests unitarios. **Falta probar contra GitHub real** desde `npm run preview` (borrar archivo + fusionar PR con CI en verde). `GITHUB_AUTO_MERGE` debe quedar en `false` salvo durante la prueba. **GitLab** implementado pero **sin prueba en vivo**. `lint`, `typecheck`, `test:unit` y `build` pasan. **OAuth** implementado y probado con mocks (sin red); sigue pendiente el flujo real con credenciales.

## Cómo se mantiene este archivo

1. Al empezar una sesión: leer este archivo y confirmar la fase en curso.
2. Al cerrar: marcar los puntos hechos, actualizar el estado general y la fecha de arriba, y anotar decisiones nuevas.
3. Si algo no se pudo verificar, va a "Pendiente de verificar", no se marca como hecho.
