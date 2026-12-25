---
title: Piloto — Trazas
tags: [aria, piloto, trazas, groq]
updated: 2026-12-18
---

# Piloto de trazas

## Volante

`Aplicación → trazas → evaluación → escala`. Se creó para generar señal **antes** de reintentar un modelo, sin reabrir [[Fases/Fase 6|Fase 6]].

## Archivos

| Archivo | Función |
|---|---|
| `app/lib/pilot-tasks.ts` | prompts y parsers de test unitario y resumen de PR |
| `app/lib/pilot-run.ts` | orquestación, anonimización previa y trazas |
| `app/lib/pilot-traces.ts` | `TraceSink`, `EvalSink`, tipos y veredictos |
| `app/lib/pilot-llm.ts` | cliente Groq opt-in, `fetch` inyectable, `--ref`, reintentos |
| `app/lib/pilot-eval.ts` | rúbrica, filtros, `baseCommitOf`, `planEvalWorktrees` y veredictos |
| `app/lib/git-history.ts` | parseo y filtros puros del historial git |
| `app/lib/testgen-gold.ts` | lógica pura de ejemplos `gold`, filtros estáticos y manifest |
| `app/lib/pilot-batch.ts` | selección/reanudación por commit y variante, `--per-file` y `batchMeta` |
| `scripts/pilot-demo.ts` | completor determinista, sin red |
| `scripts/pilot-llm.ts` | script real con `--live`, `--model`, `--max-tokens`, `--verdict`, `--score`, `--ref`, `--retries` |
| `scripts/pilot-eval.ts` | evalúa en worktree por `baseCommit` (o `HEAD`) y escribe `eval.jsonl` |
| `scripts/build-gold-testgen.ts` | `pilot:gold`: verifica tests reales en worktrees |
| `scripts/pilot-batch.ts` | `pilot:batch`: lote reanudable solo `test-generation` |
| `scripts/testgen-status.ts` | `pilot:status`: conteos, baseline y Gate B |
| `app/lib/testgen-package.ts` | valida Gate B/auditoría/conteos y arma el paquete Kaggle con hashes SHA-256 |
| `scripts/package-testgen-kaggle.ts` | `pilot:package`: escribe `train`/`valid` + `dataset-manifest.json` para Kaggle (excluye `test.jsonl`) |
| `scripts/lib/worktree.ts`, `scripts/lib/vitest.ts` | utilidades de worktree y ejecución de Vitest |

## Modo real

- Opt-in: `--live` y `GROQ_API_KEY`.
- `scrubText` **antes** de enviar el prompt; no despliega, no toca la BD, no imprime la clave.
- Modelos usados: `qwen/qwen3.8-27b` con `--max-tokens=900` (**RPD 100/día** en ventana móvil) y `openai/gpt-oss-120b` / `openai/gpt-oss-20b` con `--max-tokens=3000` (**TPD 200.000/día**; con 900 el 20b devolvía vacío o fallaba intentando llamar herramientas). `allam-2-7b` no respeta el formato.
- System prompt recortado a 1.500 caracteres y diff a 4.000 por límites ITPM/OTPM del free tier; cada traza guarda `meta.model`.
- `--ref=<commit>` usa el diff contra el primer padre, ideal para PRs ya fusionados.
- `--retries=` (por defecto 2) reintenta 429/5xx respetando el "try again in Xs" de Groq.
- En trazas nuevas `meta.baseCommit` es el árbol donde corre el test (el commit candidato, no su padre); `meta.parent` guarda el padre para el diff. `pilot:batch` exige `--live` y solo corre `test-generation`. Con `--per-file`, cada commit multiarchivo genera el diff completo (`meta.variant: full`) y una variante enfocada por archivo de producción (`meta.variant: file`, `meta.focusFile`), con el mismo `baseCommit` y grupo; la reanudación distingue `full` de `file:<path>` y `--limit` cuenta variantes/llamadas.

## Entrenamiento (Fase 3 de IA propia)

El 2026-12-18 el usuario autorizó la Fase 3 (LoRA del generador de tests) con el dataset v2; Fase 6 (chat general) sigue cerrada. `npm run pilot:package` deja el paquete en `data/lora/testgen-v2/kaggle/testgen-v2/` con `train.jsonl` (210), `valid.jsonl` (60), `dataset-manifest.json` (hashes SHA-256) y `README.md`; `test.jsonl` (38) se hashea pero no se incluye. El cuaderno `training/aria-testgen-kaggle.ipynb` corre en la GPU gratuita de Kaggle con Llama 3.2 3B + LoRA `r=8`, early stopping por `valid_loss` y `max_seq_length=4096`. Ejecución en Kaggle pendiente; la evaluación ciega de la Fase 4 se cerró el 2026-12-19 con resultado negativo (base 0/38, LoRA 3/38 = 7,9 %, Groq 12/38 = 31,6 %), sin integrar ni subir el adaptador. Ver [[Piloto/Trazas y evaluación]].

## Salidas

`data/traces/pilot.jsonl` y `data/traces/eval.jsonl`, ignorados por git. Ver [[Piloto/Trazas y evaluación]] y [[Datos y privacidad]].

## Enlaces

[[Inicio]] · [[Piloto/Trazas y evaluación]] · [[Comandos]] · [[Fases/Fase 6]]
