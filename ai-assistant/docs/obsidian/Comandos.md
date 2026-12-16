---
title: ARIA — Comandos
tags: [aria, comandos, recetario]
updated: 2026-12-16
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
npm run pilot:gold
npm run pilot:batch -- --dry
npm run pilot:batch -- --live --limit=25
npm run pilot:dataset:v2 -- --dry
npm run pilot:dataset:v2
npm run pilot:status
```

`--ref=` toma el diff de un commit contra su primer padre. `--retries=` reintenta 429/5xx. El modo real requiere `--live` y `GROQ_API_KEY`; revisa el diff antes de correrlo. `pilot:dataset` (v1) escribe `train.jsonl`, `valid.jsonl` y `manifest.json` en `data/lora/testgen-react/` (ignorado por git); `--dry` solo imprime el informe. `pilot:dataset:v2` une `gold` + `pilot` en `data/lora/testgen-v2/{train,valid,test}.jsonl` + `manifest.json`; `pilot:gold` escribe `data/lora/testgen-v2/gold.jsonl`; `pilot:eval` evalúa cada traza en su `meta.baseCommit` histórico y acepta `--traces=`/`--evals=`; `pilot:status` resume conteos, línea base y Gate B sin escribir nada. Todo es local, anonimizado y no se sube al repo.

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
