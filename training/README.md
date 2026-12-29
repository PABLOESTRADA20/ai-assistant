# Entrenamiento del modelo (Fases 3-4 de IA propia y Fase 6 cerrada)

Aquí vive el material para **entrenar un adaptador LoRA** de ARIA. Los cuadernos están
pensados para la GPU gratuita de Kaggle (o Colab), pero la Fase 3 del generador de tests se
ejecutó además en local el 2026-12-18 con la RTX 3050 de 6 GB (ver abajo). La Fase 6 (chat
general) sigue cerrada.

> [!note] Estado 2026-12-19
> **Fase 6 (chat general) sigue cerrada.** El pipeline de datos del generador de
> tests superó Gate B (308 ejemplos, 134 `ci-passed`, 98 en `valid`+`test`, 81
> grupos y auditoría limpia) y la **Fase 3 de IA propia se entrenó en local** el
> 2026-12-18 con el dataset v2: 5 épocas, `eval_loss` final **0.5582** y adaptador
> de 46,4 MB en `data/lora/testgen-v2/local-run/` (ignorado por git). La **Fase 4
> ciega** se completó el 2026-12-19 con resultado negativo: base 0/38 `ci-passed`
> (0,0 %), LoRA 3/38 (7,9 %) y Groq 12/38 (31,6 %); el adaptador **no se integra
> ni se sube**. Ver [Fase 3](#fase-3--entrenamiento-lora-del-generador-de-tests-2026-12-18-ejecutado-en-local)
> y [Fase 4](#fase-4--evaluación-ciega-2026-12-19-resultado-negativo).

## Qué hay

- `aria-lora-kaggle.ipynb`: el cuaderno de entrenamiento del chat general (Fase 6). Se sube a Kaggle y se ejecuta.
- `aria-testgen-kaggle.ipynb`: el cuaderno de la Fase 3 de IA propia para el **generador de tests** (Llama 3.2 3B + LoRA `r=8`, early stopping con `valid_loss`, `test` reservado). Ya se ejecutó en local con un runner espejo y sigue listo para repetir en Kaggle.
- `../scripts/training/package-testgen-kaggle.ts`: `npm run pilot:package`, empaqueta `train`/`valid` + manifest verificado para Kaggle y excluye `test.jsonl`.
- `../scripts/training/testgen-phase4.ts`: `npm run pilot:phase4`, evaluación ciega de la Fase 4 sobre los 38 casos `test` (base vs LoRA vs Groq, con CI real y `--dry`/`--prepare`/`--groq --live`/`--eval`).
- `data/lora/testgen-v2/local-run/` (ignorado por git): artefactos del entrenamiento local: `aria-lora/`, `aria-lora.zip`, `resultados-entrenamiento.json` y `muestra-valid-0.txt`; **sin `test.jsonl`**.
- `data/lora/testgen-v2/phase4/` (ignorado por git): casos reconstruidos, predicciones crudas (`predictions/{base,lora,groq}.jsonl`) y `reporte.json` de la evaluación ciega; nunca se suben.
- `../scripts/training/build-lora-dataset.ts`: genera el JSONL desde la base y el set sintético.
- `../scripts/training/lora-seed.ts`: 69 conversaciones sintéticas curadas (71 ejemplos), sin datos
  personales, para enseñar el estilo de ARIA.
- `../tests/unit/lora-dataset.test.ts`: tests del generador y del set sintético.

## Qué entrena (y qué no)

El adaptador solo sirve sobre una **base LoRA de Cloudflare**, y la documentación exige que
`adapter_config.json` tenga `model_type` ∈ {`mistral`, `gemma`, `llama`}. Por eso el cuaderno
**no** entrena Qwen (aunque aparezca en el catálogo): no se podría subir. Usa una de estas dos
(la misma regla vale para `aria-testgen-kaggle.ipynb`):

| Opción | Base para entrenar (4 bits) | Base canónica al subir | Base Cloudflare | `model_type` | VRAM |
|---|---|---|---|---|---|
| `llama-3.2-3b` (por defecto) | `unsloth/Llama-3.2-3B-Instruct-bnb-4bit` | `meta-llama/Llama-3.2-3B-Instruct` | `@cf/meta/llama-3.2-3b-instruct` | `llama` | ~8 GB |
| `mistral-7b` | `unsloth/mistral-7b-instruct-v0.2-bnb-4bit` | `mistralai/Mistral-7B-Instruct-v0.2` | `@cf/mistral/mistral-7b-instruct-v0.2-lora` | `mistral` | ~14 GB |

**Ojo con la base:** Cloudflare valida `base_model_name_or_path` contra su lista de bases
permitidas. La ruta de Unsloth (`unsloth/...-bnb-4bit`) **no** sirve; hay que usar la base
canónica de la tabla. El cuaderno y el script de subida ya la corrigen.

Se cambia con una línea en la celda de "Cargar el modelo base" (`ELEGIDO`).

## Cómo se usa (paso a paso)

1. **Generá el conjunto de datos** en el repositorio:

   ```
   npm run db:dataset
   ```

   Deja el archivo en `data/lora/aria-chat.jsonl` (esa carpeta **no** se sube a git).
   Por defecto genera **un ejemplo por respuesta del asistente** (con contexto) y suma
   los ejemplos sintéticos. Al 2026-11-02 salen **15 reales + 71 sintéticos = 86**.

   Opciones útiles:

   ```
   npm run db:dataset -- --dry                 # solo el informe, no escribe
   npm run db:dataset -- --no-seed             # solo conversaciones reales
   npm run db:dataset -- --seed-only           # solo el set sintético
   npm run db:dataset -- --by-conversation     # una charla = un ejemplo (antiguo)
   npm run db:dataset -- --with-tools          # incluye trazas de herramientas
   npm run db:dataset -- --fake                # autoprueba sin base de datos
   ```

   Revisá el informe: si hay datos personales o secretos, **no entrenes** hasta limpiarlos.
   El set sintético está versionado y no contiene datos tuyos; el JSONL real sí, y por eso
   nunca se sube al repositorio.

2. Entrá a https://www.kaggle.com y creá un **Dataset privado** subiendo ese archivo.
   (*Datasets → New Dataset → Private*). No lo hagas público.

3. Creá un **cuaderno** nuevo (Notebook), subí `aria-lora-kaggle.ipynb` y adjuntá tu
   dataset privado.

4. En la barra lateral derecha:
   - **Internet**: activado.
   - **Accelerator**: `GPU T4 x2` (o P100).

5. Ejecutá las celdas de arriba hacia abajo. Al final te queda `aria-lora.zip` para bajar.
   La celda de instalación **no toca** el PyTorch con CUDA que ya trae Kaggle.
6. Hacé **Save Version → Save & Run All** para que el `.zip` quede en el *Output* del cuaderno.

## Subir el adaptador a Cloudflare

El circuito ya está probado en vivo (2026-10-30): un adaptador propio con la base canónica
se sube y responde **200**. Los adaptadores públicos `cf-public-*` siguen dando 500, pero eso
no afecta a los tuyos.

1. Descomprimí `aria-lora.zip` en una carpeta, por ejemplo `aria-lora/`.
2. Asegurate de que `.env.local` tiene `CLOUDFLARE_ACCOUNT_ID` y `CLOUDFLARE_API_TOKEN`
   (permiso **Workers AI: Edit**).
3. Subilo y probalo:

   ```
   npm run lora:upload -- --dir=aria-lora --name=aria-v1
   ```

   El script valida `model_type`, `r`, la base y el tamaño; crea el finetune, sube los dos
   archivos y hace una inferencia de prueba. Si todo va bien, imprime el nombre que hay que
   usar como `lora` (por ejemplo `aria-v1`).

Para borrar una prueba:

```
npm run lora:upload -- --delete --name=aria-v1
```

Notas de la API: la ruta de subida es `/finetunes/{id}/finetune-assets` **sin barra final**
(con barra devuelve 404) y Cloudflare **no permite reescribir** un finetune: si el nombre ya
existe, hay que borrarlo o usar otro.

## Evaluación y decisión (2026-11-13)

El entrenamiento se ejecutó de punta a punta en Kaggle con los 86 ejemplos. El adaptador
`aria-v1` se subió a Cloudflare y se evaluó con **24 casos nuevos**, no usados en
entrenamiento, en dos condiciones: el system prompt corto de entrenamiento y el
`SYSTEM_PROMPT` largo de producción.

| Condición | Gana base | Gana LoRA | Empates |
|---|---:|---:|---:|
| Prompt de entrenamiento | 16 | 7 | 1 |
| Prompt de producción | 11 | 9 | 4 |

Puntajes promedio (1–5), base / LoRA:

| Criterio | Entrenamiento | Producción |
|---|---:|---:|
| Corrección | 2,63 / 1,88 | 2,50 / 2,21 |
| Completitud | 3,21 / 2,13 | 3,08 / 2,54 |
| Claridad | 3,71 / 2,67 | 3,33 / 3,29 |
| Criterio | 2,71 / 1,96 | 2,58 / 2,17 |
| Formato | 4,13 / 3,21 | 4,04 / 3,71 |

El LoRA aprendió a ser más breve, pero perdió corrección y completitud. Además, 8 respuestas
mostraron repetición degenerada (hasta 8 líneas iguales) y un caso entró en bucle. A
temperatura 0,7 la repetición baja, pero no desaparece.

**Decisión:** no se integra. Con 86 ejemplos, `r=8` y 3 épocas el adaptador sobreajusta y no
supera a la base. El finetune `aria-v1` se borró de Cloudflare después de la evaluación. Para
reintentar haría falta un dataset mucho mayor (cientos o miles de ejemplos), separar un set
held-out y usar early stopping.

## Piloto de aplicación (2026-11-19/20)

Antes de volver a entrenar, el repo incluye un piloto para producir señal medible.

Prueba sin red:

```
npm run pilot:demo
```

Modo real con Groq (**opt-in**, requiere `GROQ_API_KEY` en `.env.local`):

```
npm run pilot:llm -- --live
npm run pilot:llm -- --live --model=qwen/qwen3.8-27b --max-tokens=900 --verdict=ci-passed --score=4
npm run pilot:llm -- --live --ref=3530f64 --verdict=ci-passed
```

`--ref=<commit>` usa el diff de ese commit contra su primer padre (útil para PRs ya
fusionados) en vez del working tree. `--retries=` (por defecto 2) reintenta los 429 y 5xx
esperando el tiempo que indica Groq.

El prompt recorta el system prompt a 1.500 caracteres y el diff a 4.000 para entrar en el
límite de tokens por minuto del free tier; el tope de salida se ajusta con `--max-tokens=`.
En la Fase 2: `qwen/qwen3.8-27b` funcionó con `--max-tokens=900` y `openai/gpt-oss-120b` /
`openai/gpt-oss-20b` con `--max-tokens=3000` (con 900 `gpt-oss-20b` devolvía respuestas
vacías o intentaba llamar herramientas). `allam-2-7b` no respeta el formato y se descartó.
Revisá la cuota del free tier antes de lotes grandes: `qwen/qwen3.8-27b` tiene **RPD
100/día** con ventana móvil y los `gpt-oss` topan **200.000 tokens/día (TPD)**;
`--retries=4` reintenta 429/5xx respetando el `try again in` de Groq.

Ambos toman el `git diff` de la working tree, construyen los prompts con el
`SYSTEM_PROMPT` de producción, anonimizan el diff con `scrubText` **antes** de enviarlo y
guardan las trazas en `data/traces/pilot.jsonl` (ignorado por git). Las dos aplicaciones son
**proponer un test unitario** y **resumir un PR**. El veredicto por defecto es
`needs-review`; con `--verdict=` se registra el resultado real (por ejemplo `ci-passed`) y
con `--score=` una nota opcional.

El modo real envía el diff anonimizado a Groq: revisá el cambio antes de correrlo. No
despliega, no consulta la BD, no imprime la clave y no reabre la Fase 6. Es el primer paso
del volante aplicación → trazas → evaluación → escala.

### Evaluación de las trazas

```
npm run pilot:eval            # solo trazas del modo LLM
npm run pilot:eval -- --all   # incluye el demo determinista
```

`pilot:eval` aplica una rúbrica de 0-5 (seguridad, import de Vitest, aserciones, path nuevo y
referencia a los archivos cambiados), ejecuta los tests propuestos en un **worktree temporal**
creado desde `HEAD` y guarda los veredictos en `data/traces/eval.jsonl` (ignorado). Antes de
ejecutar descarta código con red, BD, procesos o secretos. El worktree apunta a la raíz del
proyecto para que el alias `@/` y `vitest.config.mts` se resuelvan igual que en el proyecto real.

Primera corrida (2026-11-20): 4 trazas, 1 `ci-passed` (resumen de PR) y 3 `ci-failed` (dos
tests proponían paths que ya existen y el tercero asumía que `PILOT_VERDICTS` estaba congelado
en runtime). Esa es la señal que faltaba: con veredictos ya se puede decidir qué aplicación
ampliar y cuándo construir un dataset con held-out.

Lote del 2026-11-23 (`--ref=c69e070`, `--ref=58250b7` y `--ref=3530f64`): 10 trazas LLM,
6 `ci-passed` y 4 `ci-failed`. Por tarea: **resúmenes de PR 4/4** y **tests generados 2/6**.
Los dos tests aprobados vinieron de los PRs `#17` y `#18`; el fallo del `#19` fue inventar
`evaluatePilot` en vez de usar `evaluateTestProposal`. El resumidor es consistente en formato
(4/4), pero su rúbrica no ejecuta código; el generador de tests es donde hay fallos medibles
y es por ahí donde conviene construir el dataset con held-out.

**Lote del 2026-11-25 (señal nueva):** 20 trazas LLM sobre 10 commits reales (`8d16a42`, `f434fc7`, `b4023f1`, `9b4bb71`, `f922590`, `a6e4a97`, `34fe287`, `7eee59a`, `a168fd3` y `ae80a18`) usando la clave ya presente en `.env.local`, sin imprimirla ni desplegar. Tras `pilot:eval`: **30 trazas → 21 `ci-passed` / 9 `ci-failed`**; por tarea, tests **7/16** y resúmenes **14/14**. El prompt de generación ahora pide verificar cada símbolo contra el diff antes de importarlo, pero el generador sigue siendo el cuello de botella; el resumidor mantiene 14/14 solo de formato.

### Dataset ReAct/CoT del generador de tests

```
npm run pilot:dataset -- --dry          # solo informe
npm run pilot:dataset                   # escribe train/valid/manifest
npm run pilot:dataset -- --held-out=20 --patience=2
```

El generador (`app/lib/testgen-dataset.ts` + `scripts/training/build-testgen-dataset.ts`) cruza
`data/traces/pilot.jsonl` con `data/traces/eval.jsonl`, conserva la **última** evaluación de
cada traza y solo usa `test-generation` con veredicto `ci-passed`/`ci-failed`. Cada ejemplo es
un chat con `system` (formato ReAct), `user` (prompt anonimizado del piloto) y `assistant`
(`Pensamiento:` / `Acción:` / `Observación:` / `Respuesta:`). Los fallos **no repiten el código
rechazado**: convierten el log de vitest en una corrección, para no premiar el error de #19.

El split es por **grupo**: `meta.ref` (el PR de origen), luego el hash FNV-1a del conjunto de
`changedFiles` y, si no hay ninguno, la traza individual. Así un mismo diff nunca aparece en
`train` y `valid`, pero las trazas sin PR no se agrupan todas bajo el repo. El held-out se
estratifica por veredicto: si con el 20% configurado no aparecen ambos tipos, se añade el grupo
pequeño que falta para que `valid` tenga al menos un `ci-passed` y un `ci-failed`.
`--max-output-chars=` limita la respuesta guardada (por defecto 8.000). La salida es
`data/lora/testgen-react/{train,valid}.jsonl` y `manifest.json` (ignorada por git); el manifest
fija `earlyStopping: { monitor: "valid_loss", mode: "min", patience: 2, minDelta: 0.001 }`.
Todo vuelve a pasar por `scrubText` y el informe cuenta las redacciones.

Antes de escribir, `auditTestgenExamples` aplica la puerta de calidad: rechaza fuga de grupo
entre splits, veredictos ausentes en `valid`, texto que cambia al re-scrubear (secreto sin
limpiar), la llamada `evaluatePilot(` del fallo conocido y paths fuera de `tests/unit/`. El
resultado se guarda en `manifest.audit` y el CLI falla si hay incidencias. La comprobación de
secretos compara el texto antes y después: las rutas ya anonimizadas como `C:\Users\<usuario>`
cuentan una redacción al re-scrubear, pero no cambian y por eso no se marcan.

Corrida actual de v1 (`npm run pilot:dataset`, regenerada el 2026-12-17): **263 ejemplos**
(89 `ci-passed` / 174 `ci-failed`), 65 grupos, **203 train / 60 valid** con 20% held-out,
124 redacciones y auditoría limpia. La primera corrida, con 16 ejemplos, sirvió para cerrar
el formato, la puerta de calidad y el protocolo de evaluación. La señal para decidir si se
escala sigue siendo el generador de tests, no el resumidor (14/14 solo de formato). El comando
`npm run pilot:dataset` (v1) se conserva como **smoke test de regresión** del formato de 2 vías.

### Fase 1 — datos verificados (2026-12-16)

Pipeline de la Fase 1 para construir un dataset verificado del generador de tests, **sin
entrenar** y sin red en `--dry`, tests ni build. Todo se guarda en `data/` (ignorado por git)
y pasa por `scrubText` antes de escribirse.

```
npm run pilot:gold -- --dry            # escanea el historial y estima candidatos sin worktrees
npm run pilot:gold -- --limit=0        # verifica todo (sin --limit=0 topa en 25 por defecto)
npm run pilot:batch -- --dry           # lista commits pendientes sin red ni BD
npm run pilot:batch -- --dry --per-file --limit=10
npm run pilot:batch -- --live --limit=25
npm run pilot:batch -- --live --per-file --limit=20 --model=qwen/qwen3.8-27b --retries=4
npm run pilot:eval                     # evalúa cada traza en su baseCommit histórico
npm run pilot:dataset:v2 -- --dry      # informe de gold + pilot, splits y Gate B
npm run pilot:dataset:v2               # escribe train/valid/test + manifest auditable
npm run pilot:status                   # estado corto, línea base y progreso de Gate B
```

- **`pilot:gold`** (`app/lib/git-history.ts`, `app/lib/testgen-gold.ts`,
  `scripts/training/build-gold-testgen.ts`): busca commits que agregaron archivos
  `tests/unit/*.test.ts` junto con cambios de producción, excluye tests del diff de
  entrada y deja en el output el test real. Verifica cada test en un worktree del
  **commit candidato** (`meta.baseCommit`/`meta.commit`; el padre se guarda aparte en
  `meta.parent` para reconstruir el diff y los tests existentes). Salida:
  `data/lora/testgen-v2/gold.jsonl` y `gold-manifest.json`.
- **`pilot:batch`** (`app/lib/pilot-batch.ts`, `scripts/training/pilot-batch.ts`): recorre commits
  históricos con cambios de producción, corre **solo `test-generation`** con `--live`,
  saltea variantes ya procesadas por `ref`/`commit` + variante (reanudable), respeta
  `--limit` y guarda `meta.baseCommit`/`meta.commit`/`meta.parent` con SHA completo. Los
  SHA de commit se preservan en `meta` aunque el resto del texto pase por `scrubText`.
  Con `--per-file`, cada commit multiarchivo suma el diff completo (`meta.variant: full`)
  más una variante enfocada por archivo de producción (`meta.variant: file`,
  `meta.focusFile`); todas comparten commit base y grupo, y se evalúan por separado.
  Las trazas anteriores sin `meta.variant` cuentan como variante `full`; `--limit` cuenta
  llamadas/variantes, no commits (máximo 50). El modelo por defecto es `gpt-oss-20b`, pero
  en este pipeline necesita `--max-tokens=3000`; el modelo usado queda en `meta.model`.
- **`pilot:eval`**: agrupa por `meta.baseCommit`, reutiliza un worktree por commit, borra
  el test propuesto tras ejecutar y mantiene el fallback a `HEAD` para trazas viejas sin
  `baseCommit`. Acepta `--traces=` y `--evals=` para corridas aisladas.
- **`pilot:dataset:v2`**: une `gold` + `pilot`, unifica grupos por commit/ref, asigna
  `train`/`valid`/`test` por grupo (3 vías, `test` reservado), audita y escribe
  `data/lora/testgen-v2/{train,valid,test}.jsonl` + `manifest.json` con baseline,
  `gateProgress` y `lastProcessed`. `pilot:dataset` (v1) sigue intacto.
- **`pilot:status`**: resume fuentes, veredictos, splits, auditoría, línea base y
  progreso de Gate B; no modifica nada.

Primera corrida real (2026-12-16) y correcciones de la Fase 2 (2026-12-17):

- `pilot:gold -- --limit=0`: **46 commits** con tests unitarios nuevos → **43 candidatos**
  con producción → **62 tests** agregados → **45 ejemplos verificados** escritos en
  `gold.jsonl` (32 grupos, 8 redacciones: 1 IP, 3 bearer, 1 teléfono y 3 hashes largos).
  **17 tests** rechazados estáticamente (11 `too-long`, 3 `unsafe-pattern`, 3
  `code-fence`); 0 fallos de entorno o de test. Sin `--limit=0`, `pilot:gold` usa un tope
  por defecto de 25 y truncaba la regeneración (la primera corrida quedó en 42 ejemplos).
- `pilot:batch -- --dry --per-file`: **142 commits** con producción y **755 variantes**
  posibles (diff completo + una variante enfocada por archivo de producción); tras el acopio
  quedan **499 pendientes** de 256 procesadas. Sin `--per-file`, cada commit sigue siendo
  una sola propuesta.
- `pilot:dataset:v2 -- --dry`: **308 ejemplos** (45 `gold` / 263 `pilot`; 134 `ci-passed` /
  174 `ci-failed`), **81 grupos**, split **210 train / 60 valid / 38 test** (51/17/13
  grupos), auditoría limpia, línea base del piloto **89/263 (33,8 %)** y último commit
  procesado `5c5a50d` (`pilot`).
- **Gate B LISTO**: 308/300 ejemplos, 134/100 `ci-passed`, 98/75 en `valid`+`test` y
  81/30 grupos, con auditoría sin incidencias. El 2026-12-17 no se entrenó y Fase 6 sigue
  cerrada; la Fase 3 de IA propia se autorizó y entrenó en local el 2026-12-18 (ver abajo).
- El acopio usó lotes chicos reanudables con `--per-file` y modelo registrado en cada traza
  (`meta.model`); al agotarse la cuota diaria de un modelo se continuó con otro. La corrida
  dejó **281 trazas** (265 `test-generation`, 2 sin evaluar) y **309 registros** en
  `eval.jsonl` (se usa la última evaluación por traza).
- La auditoría detectó un falso positivo de `known-bad-symbol` cuando el test legítimo de
  `auditTestgenExamples` contenía `evaluatePilot()` dentro de un literal; ahora se quitan
  literales de texto antes de buscar la llamada real y se añadió un test de regresión.
- El dataset v1 (`pilot:dataset`) se regeneró a **263 ejemplos** (89 `ci-passed` / 174
  `ci-failed`, 203 train / 60 valid, 65 grupos) y sigue en verde como smoke test.
- Se verificó `pilot:eval` con una traza temporal sobre un `baseCommit` histórico
  (`aba7abe`, módulo `whatsapp.ts` ausente en `HEAD`) usando `--traces=`/`--evals=`:
  `ci-passed` en el worktree histórico, que se limpió después.

### Fase 2 — acopio hasta Gate B (2026-12-17)

- **`--per-file`**: cada commit multiarchivo encola el diff completo (`meta.variant: full`)
  más una variante enfocada por archivo de producción (`meta.variant: file`,
  `meta.focusFile`), con el mismo `baseCommit` y grupo; la reanudación distingue `full` de
  `file:<ruta>` y `--limit` cuenta llamadas/variantes. El historial ofrece **755 variantes**
  en 142 commits; quedaron **499 pendientes** de 256 procesadas.
- **Modelos y cuotas**: `qwen/qwen3.8-27b` (RPD 100/día, ventana móvil) y los `gpt-oss`
  (TPD 200.000/día) se usaron en lotes reanudables; `--retries=4` respetó los 429. `allam-2-7b`
  no respeta el formato.
- **Resultado Gate B**: **LISTO** con 308/300 ejemplos, 134/100 `ci-passed`, 98/75 en
  `valid`+`test` y 81/30 grupos, auditoría limpia y baseline 89/263 (33,8 %). El
  2026-12-17 **no se entrenó** y Fase 6 sigue cerrada; la Fase 3 de IA propia se autorizó
  y ejecutó en local el 2026-12-18 (ver abajo).

### Fase 3 — entrenamiento LoRA del generador de tests (2026-12-18, ejecutado en local)

Autorización explícita del usuario (2026-12-18): se inició la Fase 3 del plan de IA propia con
el dataset v2. **Fase 6 (chat general) sigue cerrada**: no se toca su cuaderno ni su dataset.
El usuario eligió probar el entrenamiento en esta PC; se ejecutó en la **RTX 3050 6 GB** con
un runner local espejo de `training/aria-testgen-kaggle.ipynb` y los datos/artefactos quedan
en `data/` (ignorado por git).

- **Paquete para Kaggle**: `npm run pilot:package` lee
  `data/lora/testgen-v2/{train,valid}.jsonl` + `manifest.json`, valida Gate B, auditoría y
  conteos, y escribe `data/lora/testgen-v2/kaggle/testgen-v2/{README.md,train.jsonl,valid.jsonl,dataset-manifest.json}`.
  `test.jsonl` se hashea (SHA-256) pero **no se incluye**. Hashes actuales: train
  `13f0ab02fbc60b3b…`, valid `e89d2177fa24eb51…`; test reservado `46bf45abfb9b8620…`.
  `--dry` imprime el resumen sin escribir. Queda listo para repetir en Kaggle.
- **Cuaderno**: `training/aria-testgen-kaggle.ipynb` (24 celdas) entrena **Llama 3.2 3B
  Instruct** en 4 bits (`unsloth/Llama-3.2-3B-Instruct-bnb-4bit`) con LoRA `r=8`,
  `alpha=16`, hasta 5 épocas, batch efectivo 8, `lr=2e-4` y `max_seq_length=4096`.
  Early stopping sobre `valid_loss` (`patience=2`, `minDelta=0.001`) con el mejor
  checkpoint; `test` no se lee en ninguna celda.
- **Entorno local real**: venv en `%LOCALAPPDATA%\aria-lora-venv` (Python 3.13.13,
  `torch 2.14.1+cu126`, `transformers 5.18.0`, `trl 1.20.0`, `unsloth 2026.12.10`,
  `bitsandbytes 0.51.0`, `peft 0.22.0`); workdir y checkpoints en
  `%LOCALAPPDATA%\aria-lora-run` (fuera de OneDrive); sin versionar. El cuaderno de Kaggle
  mantiene su pin de Unsloth 2026.11.4.
- **Datos verificados**: hashes y conteos OK (210 train / 60 valid, 0 errores de formato;
  270/270 con `Pensamiento:`/`Respuesta:`). Longitudes reales con el tokenizer: mediana
  **2107**, p90 2631, p99 3593, máximo **3712** tokens ≤ 4096 (la estimación previa por
  caracteres era ~1896 / ~3123 / ~3341).
- **Entrenamiento**: 135 pasos (5 épocas), batch efectivo 8, `lr=2e-4`, `adamw_8bit`,
  bf16, gradient checkpointing de Unsloth, `save_strategy="epoch"` con
  `load_best_model_at_end=True` y `metric_for_best_model="eval_loss"`; VRAM pico
  **3,15 GB asignados / 4,07 GB reservados**. Un reinicio del servidor cortó el primer
  tramo en el paso 103; se reanudó desde `checkpoint-81` y terminó en el paso 135.
- **Resultado**: `eval_loss` por época **0,7807 → 0,6033 → 0,5738 → 0,5638 → 0,5582**;
  todas las épocas mejoraron más de 0,001, así que el early stopping (patience=2) no se
  disparó. Mejor checkpoint: `salida\checkpoint-135` (época 5), `bestMetric`
  `0.5582140684127808`.
- **Adaptador y artefactos** (en `data/lora/testgen-v2/local-run/`, ignorado por git):
  `aria-lora/` y `aria-lora.zip` (42,9 MB; `adapter_model.safetensors` 46,4 MB) con
  `model_type=llama`, base canónica `meta-llama/Llama-3.2-3B-Instruct`, `r=8`,
  `alpha=16`, target modules q/k/v/o/gate/up/down; `resultados-entrenamiento.json`
  (métricas, hiperparámetros, hashes, versiones y entorno); `muestra-valid-0.txt` con la
  generación sobre `valid[0]` (marcadores `Pensamiento:`, `Respuesta:` y
  `ARCHIVO: tests/unit/` OK, sin ejecutar CI). SHA-256 del ZIP:
  `40d982fd796074d483dd51471a1577555a1dcef538a8f206329682d7dc980c2c`; del resumen:
  `faebd049edac15c7790b3349fe08b41ec03fda0d71fb8a5d542e6eae51561540`.
- **Estado y siguientes pasos**: Fase 3 **completada en local** con el set `test` (38
  ejemplos) reservado, sin leer y sin tocar; no se subió el adaptador a Hugging Face ni a
  Cloudflare, y no hay push ni deploy. La **Fase 4 ciega** se completó el 2026-12-19 con
  resultado negativo (ver abajo), así que el adaptador **no se integra**. El paquete y el
  cuaderno de Kaggle siguen disponibles para repetir el entrenamiento en la nube si se
  desea.

### Fase 4 — evaluación ciega (2026-12-19, resultado negativo)

El usuario continuó con la Fase 4: medir si el adaptador de la Fase 3 merece integrarse
antes de subirlo o tocar el flujo del piloto. **Fase 6 (chat general) sigue cerrada** y el
cuaderno de Kaggle no se modificó. Los 38 casos de `test` se usaron solo para evaluación,
nunca para entrenar.

- **Verificación del split y del árbol**: `npm run pilot:phase4 -- --dry` reconstruyó los 38
  casos con `buildTestgenV2Dataset` a partir de `gold.jsonl`, `data/traces/pilot.jsonl` y
  `data/traces/eval.jsonl`, y comprobó que `test.jsonl` coincide byte a byte (SHA-256
  `46bf45abfb9b8620eac08ea672d5afa3d419a2929a70247c9a2d5b7c1ed8177e`, 13 grupos, 9 `gold` /
  29 `pilot`). Se resolvieron 13 commits base distintos: `gold` en el commit que agregó el
  test, `pilot` en `baseCommit`, dos refs históricas con git y un fallback explícito a `HEAD`
  para `testgen-8af9f1a6` (traza vieja sin commit, documentado como limitación).
- **Generación**: solo mensajes `system`+`user` del ejemplo, mismo `temperature=0.2` y
  `max_tokens=3000` para los tres brazos. Base abierta y LoRA (`checkpoint-135`,
  `r=8`/`alpha=16`) se generaron con la RTX 3050 local y un runner temporal en `.tmp/`
  (mediana 18,4 s / 25,0 s por propuesta); Groq `openai/gpt-oss-120b` se generó con
  `--groq --live` (mediana 18,8 s; `testgen-8af9f1a6` falló una vez con `tool_use_failed` y
  se reintentó con éxito). Las propuestas crudas quedaron en
  `data/lora/testgen-v2/phase4/predictions/{base,lora,groq}.jsonl` (ignorado por git).
- **CI real** (`npm run pilot:phase4 -- --eval`): 114 propuestas escritas y ejecutadas con
  Vitest en worktrees por commit base (13 worktrees, limpieza del test tras cada corrida):

  | Brazo | `ci-passed` | Formato | Prohibidos | Ejecutados | Degenerados | Score medio | Mediana chars |
  |---|---:|---:|---:|---:|---:|---:|---:|
  | base abierta | 0/38 (0,0 %) | 35/38 (92,1 %) | 1 | 32/38 | 3 | 3,08 | 1326 |
  | LoRA Fase 3 | 3/38 (7,9 %) | 13/38 (34,2 %) | 0 | 6/38 | 3 | 1,42 | 996 |
  | Groq `gpt-oss-120b` | 12/38 (31,6 %) | 38/38 (100 %) | 14 | 24/38 | 1 | 4,21 | 2164 |

  Por fuente, LoRA pasó 1/9 `gold` y 2/29 `pilot`; la base 0/9 y 0/29; Groq 1/9 y 11/29. La
  mayoría de los formatos inválidos de LoRA son continuaciones del estilo
  `Pensamiento:`/`Respuesta:` sin el bloque `ARCHIVO: tests/unit/...test.ts` exigido.
- **Decisión**: la regla anunciada antes de medir era promover solo con al menos +10 pp de
  `ci-passed` sobre la base, sin empeorar patrones prohibidos ni repetición degenerada. LoRA
  queda en +7,9 pp (3/38 vs 0/38), con formato y score muy por debajo de la base y los
  mismos 3 degenerados; **no se promueve**. Se mantiene la base abierta y Groq como
  referencia; el adaptador sigue privado en `data/lora/testgen-v2/local-run/`, sin subir a
  Hugging Face/Cloudflare, y no se integró en el piloto ni en ARIA. El reporte completo está
  en `data/lora/testgen-v2/phase4/reporte.json` (ignorado por git).
- **Verificación**: `lint`, `typecheck`, `test:unit` (62 archivos / 643 tests) y `build` en
  verde; commit local sin push ni deploy.

## Si Kaggle se reinicia

Kaggle borra `/kaggle/working` al reiniciar o expirar la sesión. Lo que sobrevive es el
cuaderno guardado y el *Output* de una versión guardada. Para no perder el avance:

- El cuaderno guarda un **checkpoint al final de cada época** en `salida/`.
- Al reabrir, ejecutá instalación (si el kernel es nuevo), datos, modelo y LoRA; la celda de
  entrenamiento **reanuda sola** si encuentra `salida/checkpoint-*`.
- Subí el `aria-lora.zip` como **dataset privado** para conservar el adaptador entre reinicios.

## Si `torch` aparece roto en Kaggle

Si ves `AttributeError: module 'torch' has no attribute 'cuda'` (o `Tensor`, `library`),
la sesión quedó con una instalación a medias. **No desinstales ni reinstales PyTorch** en
Kaggle: la imagen ya trae una build CUDA compatible y al reemplazarla se rompen `peft`,
`bitsandbytes` y `unsloth`.

El cuaderno actual ya lo evita:

- no ejecuta `pip uninstall torch...`;
- instala `unsloth==2026.11.4` y `unsloth_zoo==2026.11.4`, que resuelven `transformers`/`trl`
  compatibles (el `trl==0.15.2` anterior ya no sirve para Unsloth);
- importa `unsloth` antes que `transformers`/`trl`;
- falla con un mensaje claro si `torch` no tiene CUDA.

Para recuperar una sesión ya rota: **Factory reset** o abrí una sesión nueva, volvé a subir el
cuaderno corregido y ejecutá desde la celda de instalación. No sigas en la sesión rota.

## Avisos importantes

- **El entrenamiento se ejecutó de punta a punta (2026-11-13)** y el adaptador se evaluó; el
  resultado fue negativo y se descartó (ver "Evaluación y decisión"). La subida y la
  inferencia ya estaban probadas en vivo (2026-10-30). Las librerías (`unsloth`, `trl`,
  `peft`) cambian de versión seguido; si una celda falla por el nombre de un parámetro, el
  propio cuaderno explica dónde moverlo.
- **Privacidad**: `aria-chat.jsonl` tiene tus conversaciones. Mantené el dataset de
  Kaggle **privado** y **nunca** lo subas a un repositorio público de Hugging Face.
- **Con pocos datos reales el modelo memoriza** en vez de aprender. Hoy hay 15 turnos
  reales + 71 ejemplos sintéticos: alcanza para comprobar el circuito y enseñar estilo,
  no para un modelo robusto. Los sintéticos **no** sirven como set de evaluación; la
  comparación final debe hacerse con casos reales que el modelo no haya visto. La evaluación
  del 2026-11-13 confirmó que 86 ejemplos no alcanzan para un adaptador que supere a la base.
- El adaptador se configura con **rango 8**, que es lo recomendado por Cloudflare (acepta hasta
  32, pero 8 deja el archivo bien por debajo de los 300 MB).
- La celda de guardado **corrige y verifica** `model_type`, `r`, los nombres exactos de los
  archivos y el tamaño antes de comprimir.
- **Estado de Cloudflare (2026-10-30):** la base `mistral-7b-instruct-v0.2-lora` ya responde
  200 sin adaptador, y un adaptador **propio** con la base canónica también responde 200
  (probado con un adaptador real y con uno de pesos cero para Llama 3.2 3B). Los únicos que
  siguen dando 500 son los **públicos** `cf-public-*`, por metadatos con una base antigua.
- La celda de guardado **corrige** `model_type` y `base_model_name_or_path`, y verifica `r`,
  los nombres exactos y el tamaño. Si usás el `.zip` a mano, revisá que la base sea la
  canónica: `meta-llama/Llama-3.2-3B-Instruct` o `mistralai/Mistral-7B-Instruct-v0.2`.

## Enlaces

- Unsloth: https://github.com/unslothai/unsloth
- TRL (`SFTTrainer`): https://huggingface.co/docs/trl
- LoRA en Cloudflare: https://developers.cloudflare.com/workers-ai/fine-tunes/
