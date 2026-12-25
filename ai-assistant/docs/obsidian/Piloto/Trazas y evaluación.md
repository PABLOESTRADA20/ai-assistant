---
title: Piloto — Trazas y evaluación
tags: [aria, piloto, evaluacion, veredictos]
updated: 2026-12-19
---

# Trazas y evaluación

## Cómo se evalúa

`npm run pilot:eval` aplica una rúbrica 0-5: seguridad, import de Vitest, aserciones, path nuevo y referencia a archivos cambiados. Descarta código con red, BD, procesos o secretos, ejecuta los tests propuestos en un worktree temporal apuntando al subdirectorio `ai-assistant/`, y guarda veredictos en `data/traces/eval.jsonl`.

Para la evaluación ciega de la Fase 4, `npm run pilot:phase4 -- --eval` aplica la misma rúbrica y ejecuta Vitest en worktrees por commit base sobre los 38 casos reservados de `test`, sin reutilizar el veredicto original del ejemplo. El reporte queda en `data/lora/testgen-v2/phase4/reporte.json` (ignorado por git).

## Primera corrida (2026-11-20)

4 trazas LLM: **1 `ci-passed`** (resumen de PR) y **3 `ci-failed`** (dos proponían paths existentes; la tercera asumía `Object.isFrozen(PILOT_VERDICTS)`).

## Lote del 2026-11-23

Se generaron 6 trazas con `--ref=` sobre los PRs #17 (`c69e070`), #18 (`58250b7`) y #19 (`3530f64`) con veredicto `ci-passed`. Total evaluado: **10 trazas LLM → 6 aprobadas, 4 rechazadas**.

| Tarea | Aprobadas | Rechazadas |
|---|---:|---:|
| Resumen de PR | 4/4 | 0 |
| Test generado | 2/6 | 4 |

- Los dos tests aprobados vinieron de **#17** y **#18**.
- El fallo de **#19** fue inventar `evaluatePilot`, que no existe (debió usar `evaluateTestProposal`).
- Los otros fallos son del working tree inicial: paths ya existentes y la suposición falsa de `Object.isFrozen`.

## Lectura

El resumidor es consistente en formato (4/4), pero su rúbrica **no ejecuta código**: 4/4 no prueba corrección. El **generador de tests** tiene fallos reales y verificables (2/6): es donde se construyó el dataset con **held-out** y **early stopping**.

## Lote del 2026-11-25

20 trazas nuevas sobre 10 commits reales con la clave de `.env.local`, sin imprimirla ni desplegar. Total acumulado: **30 trazas → 21 aprobadas / 9 rechazadas**.

| Tarea | Aprobadas | Rechazadas |
|---|---:|---:|
| Resumen de PR | 14/14 | 0 |
| Test generado | 7/16 | 9 |

El prompt de generación pide ahora verificar cada símbolo contra el diff antes de importarlo; aun así el generador sigue siendo el cuello de botella. El resumidor mantiene 14/14 solo de formato.

## Dataset ReAct/CoT (2026-11-25)

`npm run pilot:dataset` une cada traza con su última evaluación y conserva solo propuestas de tests con veredicto. Los 7 casos `ci-passed` guardan el código aprobado; los 9 `ci-failed` guardan el razonamiento y la corrección, **sin repetir el código rechazado** (el fallo de #19 enseña a usar `evaluateTestProposal`, no `evaluatePilot`).

Antes de escribir, la auditoría rechaza fuga de grupo entre splits, veredictos ausentes en `valid`, secretos sin limpiar, `evaluatePilot(` y paths fuera de `tests/unit/`. El split agrupa por `meta.ref` → hash de `changedFiles` → traza individual, y estratifica `valid`. Resultado de esa primera versión (2026-11-25): **16 ejemplos** (7 OK / 9 corrección), `12 train / 4 valid`, 16 grupos, auditoría limpia, `early stopping` sobre `valid_loss` con `patience=2`. Archivos en `data/lora/testgen-react/` (ignorado); la fuente de verdad del formato está en [[Fuentes]] → `training/README.md`.

## Fase 1 de IA propia (2026-12-16)

Pipeline de datos verificado, **sin entrenar** y sin push/deploy:

```
npm run pilot:gold -- --dry            # escanea el historial sin worktrees
npm run pilot:gold                     # verifica en worktrees y escribe gold.jsonl
npm run pilot:batch -- --dry           # commits pendientes, sin red ni BD
npm run pilot:batch -- --live --limit=25
npm run pilot:eval                     # usa el meta.baseCommit de cada traza
npm run pilot:dataset:v2 -- --dry
npm run pilot:dataset:v2
npm run pilot:status
```

- **Oro desde git**: `pilot:gold -- --limit=0` dejó **45 ejemplos verificados** (62 tests agregados en 43 candidatos de 46 commits; 17 rechazos estáticos: 11 `too-long`, 3 `unsafe-pattern`, 3 `code-fence`; 0 fallos de entorno o test), 32 grupos y 8 redacciones en `data/lora/testgen-v2/gold.jsonl`. La primera corrida sin `--limit=0` había quedado en 42 por el tope por defecto de 25. El diff de entrada excluye tests; la verificación corre en un worktree del commit que introdujo el cambio (`baseCommit`), con el padre solo para reconstruir el diff.
- **Batch reanudable**: `--per-file` suma variantes por archivo de producción (142 commits, **755 variantes; 499 pendientes** tras el acopio); solo `test-generation`, con `--live` obligatorio y `--limit` (máximo 50). Saltea variantes ya procesadas por commit + variante y guarda `meta.baseCommit`/`commit`/`parent` con SHA completo.
- **Evaluador**: agrupa por `baseCommit`, reutiliza worktree por commit, borra el test propuesto tras ejecutar y mantiene `HEAD` para trazas viejas. Verificado con una traza temporal en `aba7abe` (donde existía `whatsapp.ts`, ausente en `HEAD`): `ci-passed` en el worktree histórico, luego limpiado.
- **Snapshot al cierre de Fase 1** (`2026-12-16`): dataset v2 con 58 ejemplos (42 `gold` / 16 `pilot`; 49 `ci-passed` / 9 `ci-failed`), 46 grupos, split **37 train / 12 valid / 9 test**, auditoría limpia, baseline 7/16 (43,8 %) y `manifest.json` con `gateProgress` y `lastProcessed` (`3847c0b`). El v1 de 16 ejemplos quedaba como smoke test.
- **Gate B al cierre de Fase 1**: bloqueado (58/300 ejemplos, 49/100 `ci-passed`, 21/75 en `valid`+`test`, 46/30 grupos). Se superó en la Fase 2.

## Fase 2 — Acopio hasta Gate B (2026-12-17)

```
npm run pilot:gold -- --limit=0          # regeneración completa del gold
npm run pilot:batch -- --dry --per-file  # 755 variantes en 142 commits
npm run pilot:batch -- --live --per-file --limit=20 --model=qwen/qwen3.8-27b --retries=4
npm run pilot:batch -- --live --per-file --limit=20 --model=openai/gpt-oss-20b --max-tokens=3000 --retries=4
npm run pilot:eval -- --traces=<delta> --evals=data/traces/eval.jsonl
npm run pilot:dataset:v2
npm run pilot:status
```

- **`--per-file`**: cada commit multiarchivo encola el diff completo (`meta.variant: full`) más una variante enfocada por archivo de producción (`meta.variant: file`, `meta.focusFile`); todas comparten `baseCommit` y grupo. La reanudación distingue `full` de `file:<ruta>` y `--limit` cuenta llamadas/variantes, no commits. Historial: **142 commits / 755 variantes**; tras el acopio, **256 procesadas y 499 pendientes**.
- **Cuotas y modelos**: `qwen/qwen3.8-27b` funcionó con `--max-tokens=900` pero tiene **RPD 100/día** en ventana móvil; `openai/gpt-oss-120b` y `openai/gpt-oss-20b` funcionaron con `--max-tokens=3000` y topan **200.000 TPD/día** (con 900 el 20b devolvía vacío o formato inválido). `allam-2-7b` no respeta el formato. Cada traza guarda `meta.model`; `--retries=4` respeta el `try again in` de Groq.
- **Estado final**: **281 trazas** (265 `test-generation`, 2 sin evaluar) y **309 registros** en `eval.jsonl`; línea base del piloto **89/263 (33,8 %)**. Dataset v2: **308 ejemplos** (45 `gold` / 263 `pilot`; 134 `ci-passed` / 174 `ci-failed`), **81 grupos**, split **210 train / 60 valid / 38 test** (51/17/13 grupos), auditoría limpia, `lastProcessed` `5c5a50d` (`pilot`).
- **Gate B LISTO**: 308/300 ejemplos, 134/100 `ci-passed`, 98/75 en `valid`+`test`, 81/30 grupos y auditoría sin incidencias. El 2026-12-18 se autorizó la Fase 3 de IA propia (ver abajo); Fase 6 (chat general) sigue cerrada.
- **Auditoría**: se corrigió el falso positivo de `known-bad-symbol` cuando `evaluatePilot()` aparece dentro de un literal de texto (un test legítimo de `auditTestgenExamples`); fuera de literales la llamada sigue rechazada.
- **v1**: `pilot:dataset` se regeneró con las trazas actuales: **263 ejemplos** (89 OK / 174 correcciones), 203 train / 60 valid, 65 grupos, 124 redacciones y auditoría limpia; queda como smoke test de regresión del formato de 2 vías.

## Fase 3 — Entrenamiento LoRA del generador de tests (2026-12-18, entrenado en local)

```
npm run pilot:package -- --dry
npm run pilot:package
```

- **Autorización**: el usuario autorizó explícitamente iniciar la Fase 3 de IA propia con el dataset v2; **Fase 6 (chat general) sigue cerrada** y el set `test` no se toca hasta la Fase 4.
- **Paquete**: `pilot:package` valida Gate B, auditoría y conteos y escribe `data/lora/testgen-v2/kaggle/testgen-v2/` con `README.md`, `train.jsonl` (210), `valid.jsonl` (60) y `dataset-manifest.json` con SHA-256 (train `13f0ab02…`, valid `e89d2177…`); `test.jsonl` (38) se hashea (`46bf45ab…`) pero **no se copia**. `--dry` no escribe.
- **Cuaderno**: `training/aria-testgen-kaggle.ipynb` (24 celdas): Llama 3.2 3B Instruct en 4 bits + LoRA `r=8`/`alpha=16`, hasta 5 épocas, batch efectivo 8, `lr=2e-4`, `max_seq_length=4096`, early stopping sobre `valid_loss` (`patience=2`, `minDelta=0.001`) con el mejor checkpoint, verificación de hashes/conteos, prueba sobre `valid` y exportación compatible con Cloudflare (`model_type=llama`, base canónica, < 300 MB) + `resultados-entrenamiento.json`. Sin cambios; sigue disponible para Kaggle.
- **Entrenamiento local (RTX 3050, 6 GB)**: el usuario eligió probar en local; se replicó el cuaderno con un runner temporal (`.tmp/run-testgen-local.py`, no trackeado) y venv en `%LOCALAPPDATA%\aria-lora-venv`, con corrida en `%LOCALAPPDATA%\aria-lora-run` (fuera de OneDrive). Longitudes reales con tokenizer: mediana **2107**, p90 2631, p99 3593, máximo **3712** tokens (cabe en 4096 sin truncar). Un reinicio del servidor cortó el primer tramo en el paso 103; se reanudó desde `checkpoint-81` y completó las 5 épocas (135 pasos), VRAM pico 3,15 GB asignados / 4,07 GB reservados.
- **Resultado**: `eval_loss` por época **0.7807 → 0.6033 → 0.5738 → 0.5638 → 0.5582** (todas mejoran > 0,001, así que el early stopping no se disparó). Mejor checkpoint `checkpoint-135` (época 5). Adaptador final en `data/lora/testgen-v2/local-run/` (ignorado por git): `aria-lora/` (`model_type=llama`, base canónica `meta-llama/Llama-3.2-3B-Instruct`, `r=8`/`alpha=16`, `adapter_model.safetensors` 46,4 MB), `aria-lora.zip` (42,9 MB, íntegro), `resultados-entrenamiento.json` y `muestra-valid-0.txt` (marcadores `Pensamiento:`, `Respuesta:` y `ARCHIVO: tests/unit/` OK; sin ejecutar CI). `test.jsonl` no se leyó ni se tocó.
- **Estado**: entrenamiento local **completado**; la Fase 4 ciega se cerró el 2026-12-19 con resultado negativo (ver la sección siguiente) y el adaptador **no se sube a Hugging Face/Cloudflare ni se integra**.

## Fase 4 — Evaluación ciega (2026-12-19, sin promoción)

```
npm run pilot:phase4 -- --dry
npm run pilot:phase4 -- --prepare
npm run pilot:phase4 -- --groq --live
npm run pilot:phase4 -- --eval
```

- **Protocolo**: `app/lib/testgen-phase4.ts` + `scripts/testgen-phase4.ts` reconstruyen los 38 casos `test` con `buildTestgenV2Dataset` y verifican que `test.jsonl` coincide byte a byte (SHA-256 `46bf45abfb9b8620eac08ea672d5afa3d419a2929a70247c9a2d5b7c1ed8177e`, 13 grupos, 9 `gold` / 29 `pilot`) sin entrenar con él. Cada caso se ejecuta en el commit correcto: `gold` en su `meta.commit`, `pilot` en `meta.baseCommit`, 2 refs históricas resueltas con git y 1 fallback explícito a `HEAD` en `testgen-8af9f1a6` (traza vieja sin commit, documentado como limitación). Se agrupan 13 worktrees, se reutilizan por commit base y se borra el test generado tras cada corrida.
- **Generación ciega**: solo `system`+`user`, `temperature=0.2` y `max_tokens=3000` para los tres brazos. Base abierta y LoRA (`checkpoint-135`, `r=8`/`alpha=16`) con inferencia local en la RTX 3050 (mediana 18,4 s / 25,0 s; runner temporal en `.tmp/`, no trackeado). Groq `openai/gpt-oss-120b` por `--groq --live` (mediana 18,8 s; `testgen-8af9f1a6` falló una vez por `tool_use_failed` y se reintentó con éxito). 38 propuestas crudas por brazo en `data/lora/testgen-v2/phase4/predictions/{base,lora,groq}.jsonl` (ignorado por git).
- **Resultados con CI real** (`--eval`, 114 propuestas):

| Brazo | `ci-passed` | Formato | Prohibidos | Ejecutados | Degenerados | Score medio | Mediana chars |
|---|---:|---:|---:|---:|---:|---:|---:|
| Base abierta | 0/38 (0,0 %) | 35/38 (92,1 %) | 1 | 32/38 | 3 | 3,08 | 1326 |
| LoRA Fase 3 | 3/38 (7,9 %) | 13/38 (34,2 %) | 0 | 6/38 | 3 | 1,42 | 996 |
| Groq `gpt-oss-120b` | 12/38 (31,6 %) | 38/38 (100 %) | 14 | 24/38 | 1 | 4,21 | 2164 |

  Por fuente: LoRA 1/9 `gold` y 2/29 `pilot`; base 0/9 y 0/29; Groq 1/9 y 11/29. Los formatos inválidos de LoRA son en su mayoría continuaciones de `Pensamiento:`/`Respuesta:` sin el bloque `ARCHIVO: tests/unit/...test.ts` exigido.
- **Decisión**: la regla previa era promover solo con ≥ +10 pp de `ci-passed` sobre la base sin empeorar seguridad ni repetición degenerada. LoRA queda en +7,9 pp y además hunde formato y score, así que **no se promueve**: se mantiene la base abierta y Groq como referencia; el adaptador sigue privado en `data/lora/testgen-v2/local-run/`, sin subir ni integrar. Reporte completo en `data/lora/testgen-v2/phase4/reporte.json`.
- **Verificación**: `lint`, `typecheck`, `test:unit` (62 archivos / 643 tests) y `build` en verde; commit local sin push ni deploy. Fase 6 sigue cerrada.

> [!warning] Fase 6 (chat) sigue cerrada; Fase 3 entrenada en local y Fase 4 sin promoción
> Gate B quedó superado el 2026-12-17: 308/300 ejemplos, 134/100 `ci-passed`, 98/75 en `valid`+`test`, 81/30 grupos y auditoría limpia. El 2026-12-18 se entrenó en local la **Fase 3 de IA propia** (5 épocas, `eval_loss` 0.5582, adaptador de 46,4 MB en `data/lora/testgen-v2/local-run/`) y el 2026-12-19 la **Fase 4 ciega** concluyó que no mejora lo suficiente (base 0/38, LoRA 3/38 = 7,9 %, Groq 12/38 = 31,6 %): no se integra ni se sube el adaptador. Fase 6 (chat general) no se reabre. Ver [[Fases/Fase 6]] y [[Pendientes]].

## Enlaces

[[Inicio]] · [[Piloto/Piloto de trazas]] · [[Decisiones]] · [[Pendientes]]
