---
title: Piloto — Trazas y evaluación
tags: [aria, piloto, evaluacion, veredictos]
updated: 2026-12-18
---

# Trazas y evaluación

## Cómo se evalúa

`npm run pilot:eval` aplica una rúbrica 0-5: seguridad, import de Vitest, aserciones, path nuevo y referencia a archivos cambiados. Descarta código con red, BD, procesos o secretos, ejecuta los tests propuestos en un worktree temporal apuntando al subdirectorio `ai-assistant/`, y guarda veredictos en `data/traces/eval.jsonl`.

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

## Fase 3 — Entrenamiento LoRA del generador de tests (2026-12-18, autorizada)

```
npm run pilot:package -- --dry
npm run pilot:package
```

- **Autorización**: el usuario autorizó explícitamente iniciar la Fase 3 de IA propia con el dataset v2; **Fase 6 (chat general) sigue cerrada** y el set `test` no se toca hasta la Fase 4.
- **Paquete**: `pilot:package` valida Gate B, auditoría y conteos y escribe `data/lora/testgen-v2/kaggle/testgen-v2/` con `README.md`, `train.jsonl` (210), `valid.jsonl` (60) y `dataset-manifest.json` con SHA-256 (train `13f0ab02…`, valid `e89d2177…`); `test.jsonl` (38) se hashea (`46bf45ab…`) pero **no se copia**. `--dry` no escribe.
- **Cuaderno**: `training/aria-testgen-kaggle.ipynb` (24 celdas): Llama 3.2 3B Instruct en 4 bits + LoRA `r=8`/`alpha=16`, hasta 5 épocas, batch efectivo 8, `lr=2e-4`, `max_seq_length=4096` (estimación: mediana ~1.896, p99 ~3.123, máximo ~3.341 tokens), early stopping sobre `valid_loss` (`patience=2`, `minDelta=0.001`) con el mejor checkpoint, verificación de hashes/conteos, prueba sobre `valid` y exportación compatible con Cloudflare (`model_type=llama`, base canónica, < 300 MB) + `resultados-entrenamiento.json`.
- **Estado**: paquete generado y verificado; ejecución en Kaggle **pendiente** (esta PC no tiene Python ni GPU libre). Luego, Fase 4 ciega sobre los 38 ejemplos de `test` (base vs LoRA vs Groq, % de tests que pasan CI real). No subir a Hugging Face ni integrar antes de medir.

> [!warning] Fase 6 (chat) sigue cerrada; Fase 3 autorizada
> Gate B quedó superado el 2026-12-17: 308/300 ejemplos, 134/100 `ci-passed`, 98/75 en `valid`+`test`, 81/30 grupos y auditoría limpia. El 2026-12-18 se autorizó la **Fase 3 de IA propia** para el generador de tests: `pilot:package` y `training/aria-testgen-kaggle.ipynb` están listos, con `test` reservado. La ejecución en Kaggle y la Fase 4 quedan pendientes; Fase 6 (chat general) no se reabre. Ver [[Fases/Fase 6]] y [[Pendientes]].

## Enlaces

[[Inicio]] · [[Piloto/Piloto de trazas]] · [[Decisiones]] · [[Pendientes]]
