---
title: ARIA — Comandos
tags: [aria, comandos, recetario]
updated: 2026-12-18
---

# Comandos

## Validación obligatoria tras cada punto

```
npm run lint
npm run typecheck
npm run test:unit
npm run build
```

Con `DATABASE_URL=postgres://ci:ci@localhost:5432/ci` y `GROQ_API_KEY=x` para CI.

## Índice y datos

```
npm run db:index-code
npm run db:index-code -- --force   # tras cambiar el chunker
npm run db:smoke-code
npm run db:dataset -- --dry
npm run db:dataset -- --fake
npm run docs:vault
npm run db:reindex -- --force
```

## Piloto

```
npm run pilot:demo
npm run pilot:llm -- --live --model=qwen/qwen3.8-27b --max-tokens=900 --verdict=ci-passed
npm run pilot:llm -- --live --ref=3530f64 --verdict=ci-passed --retries=2
npm run pilot:eval
npm run pilot:eval -- --all
npm run pilot:dataset -- --dry
npm run pilot:dataset -- --held-out=20 --patience=2
npm run pilot:gold -- --dry
npm run pilot:gold -- --limit=0
npm run pilot:batch -- --dry
npm run pilot:batch -- --dry --per-file --limit=10
npm run pilot:batch -- --live --limit=25
npm run pilot:batch -- --live --per-file --limit=20 --model=qwen/qwen3.8-27b --retries=4
npm run pilot:batch -- --live --per-file --limit=20 --model=openai/gpt-oss-20b --max-tokens=3000 --retries=4
npm run pilot:dataset:v2 -- --dry
npm run pilot:dataset:v2
npm run pilot:status
npm run pilot:package -- --dry
npm run pilot:package
npm run pilot:phase4
npm run pilot:phase4 -- --dry
npm run pilot:phase4 -- --prepare
npm run pilot:phase4 -- --groq --live
npm run pilot:phase4 -- --eval
```

`--ref=` toma el diff de un commit contra su primer padre. `--retries=` reintenta 429/5xx. El modo real requiere `--live` y `GROQ_API_KEY`; revisa el diff antes de correrlo. `pilot:dataset` (v1) escribe `train.jsonl`, `valid.jsonl` y `manifest.json` en `data/lora/testgen-react/` (ignorado por git); `--dry` solo imprime el informe. `pilot:dataset:v2` une `gold` + `pilot` en `data/lora/testgen-v2/{train,valid,test}.jsonl` + `manifest.json`; `pilot:gold` escribe `data/lora/testgen-v2/gold.jsonl`; `pilot:eval` evalúa cada traza en su `meta.baseCommit` histórico y acepta `--traces=`/`--evals=`; `pilot:status` resume conteos, línea base y Gate B sin escribir nada. `pilot:batch -- --per-file` añade una variante enfocada por archivo de producción (`meta.variant: file`, `meta.focusFile`) a los commits multiarchivo; comparten commit base y grupo, se reanudan por commit + variante y `--limit` cuenta llamadas (máx. 50). En el free tier, `qwen/qwen3.8-27b` tiene RPD 100/día (ventana móvil) y los `gpt-oss` 200.000 TPD/día; los `gpt-oss` necesitan `--max-tokens=3000` y `allam-2-7b` no respeta el formato de test. Todo es local, anonimizado y no se sube al repo. `pilot:package` valida Gate B/auditoría/conteos y escribe el paquete para Kaggle en `data/lora/testgen-v2/kaggle/testgen-v2/` (`README.md`, `train.jsonl`, `valid.jsonl`, `dataset-manifest.json` con SHA-256); `test.jsonl` se hashea pero no se incluye y `--dry` no escribe. El cuaderno de entrenamiento de la Fase 3 es `training/aria-testgen-kaggle.ipynb` (dataset privado de Kaggle + GPU T4 x2; Llama 3.2 3B + LoRA `r=8`, `max_seq_length=4096`, early stopping con `valid_loss`). La Fase 3 se entrenó en local el 2026-12-18 con un runner espejo (RTX 3050, 5 épocas, `eval_loss` 0.5582; adaptador, ZIP, `resultados-entrenamiento.json` y muestra en `data/lora/testgen-v2/local-run/`, ignorado por git); la Fase 4 ciega sobre `test` se completó el 2026-12-19 con resultado negativo (base 0/38, LoRA 3/38 = 7,9 %, Groq 12/38 = 31,6 %; el adaptador no se integra ni se sube). `pilot:phase4` sin flags solo informa estado; `--dry`/`--prepare` reconstruyen y verifican `test` por SHA-256 y escriben `cases.json`; `--groq --live` genera propuestas Groq reanudables (requiere `GROQ_API_KEY`, no imprime la clave) y `--eval` ejecuta Vitest real en worktrees por commit base y escribe `reporte.json` en `data/lora/testgen-v2/phase4/` (ignorado por git). La inferencia local base/LoRA se corrió con un runner temporal en `.tmp/`; nunca se entrena con `test`.

## LoRA (histórico, no reactivar)

```
npm run lora:upload -- --dir=aria-lora --name=aria-v1
npm run lora:upload -- --delete --name=aria-v1
```

## Build de Worker

```
npm run build:worker
npm run preview
```

## Enlaces

[[Inicio]] · [[Infraestructura]] · [[Piloto/Piloto de trazas]] · [[Fases/Fase 6]]
