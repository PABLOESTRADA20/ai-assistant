---
title: Piloto — Trazas
tags: [aria, piloto, trazas, groq]
updated: 2026-12-17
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
| `scripts/lib/worktree.ts`, `scripts/lib/vitest.ts` | utilidades de worktree y ejecución de Vitest |

## Modo real

- Opt-in: `--live` y `GROQ_API_KEY`.
- `scrubText` **antes** de enviar el prompt; no despliega, no toca la BD, no imprime la clave.
- Modelos usados: `qwen/qwen3.8-27b` con `--max-tokens=900` (**RPD 100/día** en ventana móvil) y `openai/gpt-oss-120b` / `openai/gpt-oss-20b` con `--max-tokens=3000` (**TPD 200.000/día**; con 900 el 20b devolvía vacío o fallaba intentando llamar herramientas). `allam-2-7b` no respeta el formato.
- System prompt recortado a 1.500 caracteres y diff a 4.000 por límites ITPM/OTPM del free tier; cada traza guarda `meta.model`.
- `--ref=<commit>` usa el diff contra el primer padre, ideal para PRs ya fusionados.
- `--retries=` (por defecto 2) reintenta 429/5xx respetando el "try again in Xs" de Groq.
- En trazas nuevas `meta.baseCommit` es el árbol donde corre el test (el commit candidato, no su padre); `meta.parent` guarda el padre para el diff. `pilot:batch` exige `--live` y solo corre `test-generation`. Con `--per-file`, cada commit multiarchivo genera el diff completo (`meta.variant: full`) y una variante enfocada por archivo de producción (`meta.variant: file`, `meta.focusFile`), con el mismo `baseCommit` y grupo; la reanudación distingue `full` de `file:<path>` y `--limit` cuenta variantes/llamadas.

## Salidas

`data/traces/pilot.jsonl` y `data/traces/eval.jsonl`, ignorados por git. Ver [[Piloto/Trazas y evaluación]] y [[Datos y privacidad]].

## Enlaces

[[Inicio]] · [[Piloto/Trazas y evaluación]] · [[Comandos]] · [[Fases/Fase 6]]
