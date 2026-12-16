---
title: Piloto — Trazas y evaluación
tags: [aria, piloto, evaluacion, veredictos]
updated: 2026-12-16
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

Antes de escribir, la auditoría rechaza fuga de grupo entre splits, veredictos ausentes en `valid`, secretos sin limpiar, `evaluatePilot(` y paths fuera de `tests/unit/`. El split agrupa por `meta.ref` → hash de `changedFiles` → traza individual, y estratifica `valid`. Resultado actual: **16 ejemplos** (7 OK / 9 corrección), `12 train / 4 valid`, 16 grupos, auditoría limpia, `early stopping` sobre `valid_loss` con `patience=2`. Archivos en `data/lora/testgen-react/` (ignorado); la fuente de verdad del formato está en [[Fuentes]] → `training/README.md`.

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

- **Oro desde git**: 45 commits con tests unitarios nuevos → 42 candidatos con producción → 58 tests → **42 ejemplos verificados** (`data/lora/testgen-v2/gold.jsonl`, 31 grupos, 5 redacciones). 16 rechazos estáticos (10 `too-long`, 3 `unsafe-pattern`, 3 `code-fence`), 0 fallos de entorno o test. El diff de entrada excluye tests; la verificación corre en un worktree del commit que introdujo el cambio (`baseCommit`), con el padre solo para reconstruir el diff.
- **Batch reanudable**: 140 commits con producción, 9 ya procesados y **131 pendientes**; solo `test-generation`, con `--live` obligatorio y `--limit` (máximo 50). Saltea refs ya presentes y guarda `meta.baseCommit`/`commit`/`parent` con SHA completo.
- **Evaluador**: agrupa por `baseCommit`, reutiliza worktree por commit, borra el test propuesto tras ejecutar y mantiene `HEAD` para trazas viejas. Verificado con una traza temporal en `aba7abe` (donde existía `whatsapp.ts`, ausente en `HEAD`): `ci-passed` en el worktree histórico, luego limpiado.
- **Dataset v2**: 58 ejemplos (42 `gold` / 16 `pilot`; 49 `ci-passed` / 9 `ci-failed`), 46 grupos, split por grupo **37 train / 12 valid / 9 test**, auditoría limpia, baseline 7/16 (43,8 %) y `manifest.json` con `gateProgress` y `lastProcessed` (`3847c0b`). El v1 de 16 ejemplos sigue en verde como smoke test.
- **Gate B**: bloqueado (58/300 ejemplos, 49/100 `ci-passed`, 21/75 en `valid`+`test`, 46/30 grupos). No se reabre Fase 6 ni se entrena hasta superarlo.

> [!danger] Fase 6 sigue cerrada
> No se reentrena hasta superar Gate B: 300 ejemplos verificados, 100 `ci-passed`, 75 en `valid`+`test`, 30 grupos y auditoría limpia. Hoy hay 58 ejemplos y 46 grupos. Ver [[Fases/Fase 6]] y [[Pendientes]].

## Enlaces

[[Inicio]] · [[Piloto/Piloto de trazas]] · [[Decisiones]] · [[Pendientes]]
