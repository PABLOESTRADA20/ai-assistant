---
title: ARIA — Datos y privacidad
tags: [aria, privacidad, datos]
updated: 2026-12-19
---

# Datos y privacidad

## Archivos ignorados

- `data/lora/aria-chat.jsonl`: 15 turnos reales + 71 sintéticos = 86 ejemplos.
- `data/lora/testgen-react/` (v1) y `data/lora/testgen-v2/` (v2): datasets del generador de tests, `gold.jsonl`/`gold-manifest.json`, `train`/`valid`/`test`/`manifest.json` y el paquete `kaggle/testgen-v2/` (`README.md`, `train.jsonl`, `valid.jsonl`, `dataset-manifest.json` con hashes; **sin `test.jsonl`**). **Todo ignorado por git** (`/data/lora/`).
- `data/lora/testgen-v2/local-run/`: artefactos del entrenamiento local de la Fase 3 (`aria-lora/`, `aria-lora.zip`, `resultados-entrenamiento.json`, `muestra-valid-0.txt`), también ignorados por git. El adaptador es privado: no se sube a Hugging Face ni a repos públicos y `test.jsonl` no está incluido.
- `data/lora/testgen-v2/phase4/`: artefactos de la evaluación ciega de la Fase 4 (`cases.json`, `predictions/{base,lora,groq}.jsonl` y `reporte.json`), ignorados por git. Contienen propuestas crudas y metadatos del split reservado; no se suben ni se publican y el adaptador no se integró.
- `data/traces/pilot.jsonl` y `data/traces/eval.jsonl`: trazas y veredictos.
- `.env`, `.env.local`, `.dev.vars`: secretos. **No imprimir valores.**

## Reglas

- `scrubText` / `scrub.ts` anonimizan antes de escribir o enviar: claves, correos, IPs, rutas con usuario, teléfonos, DNI, tarjetas y hashes.
- El piloto anonimiza el diff **antes** de enviarlo a Groq y el modo real es opt-in (`--live`).
- **El dataset real de conversaciones nunca debe subirse a Hugging Face ni a un repo público.** El dataset de Kaggle debe ser privado.
- `aria-chat.jsonl` tiene conversaciones reales; el set sintético sí se versiona porque no contiene datos personales.
- Los datasets `gold`/`pilot` v2 también son privados y locales: `scrubText` anonimiza el diff de entrada y el test real se guarda anonimizado; nunca se suben a un repo público ni a Hugging Face. El manifest solo lleva conteos, grupos y auditoría.
- `pilot:package` arma el paquete de la Fase 3 para Kaggle **solo con `train`/`valid`** + `dataset-manifest.json` (hashes SHA-256); hashea `test.jsonl` pero lo excluye. Se sube como dataset **privado** de Kaggle y el adaptador resultante tampoco se publica. El 2026-12-18 la Fase 3 se entrenó en local sin subir datos ni adaptador; la ruta de Kaggle queda como alternativa privada.
- La Fase 4 ciega (2026-12-19) usó `test.jsonl` solo para evaluación y verificación por SHA-256; las 114 propuestas crudas y el reporte quedaron en `data/lora/testgen-v2/phase4/` (ignorado por git). Resultado negativo: no se integra, publica ni sube el adaptador, y no se envían datos a servicios externos salvo los prompts ya anonimizados a Groq (`--live`) como en el piloto.
- En las trazas se preservan los SHA completos de commit en claves de `meta` (`ref`, `commit`, `baseCommit`, `parent`, `headCommit`) para poder evaluar en el árbol correcto; no son secretos y no cuentan como redacción.
- Los tests no tocan la BD real ni hacen red; el `aria-lora.zip` del entrenamiento local quedó en `data/lora/testgen-v2/local-run/` (ignorado por git), fuera del repo versionado.

## Verificación hecha

Export real: 6 conversaciones, 32 mensajes, 46.719 bytes, 1 IP anonimizada, 0 secretos detectados. Ampliación posterior: 1 IP anonimizada y 0 secretos. Evaluación LoRA con 24 casos nuevos y 48 comparaciones ciegas, sin exponer datos personales.

## Enlaces

[[Inicio]] · [[Fases/Fase 6]] · [[Piloto/Piloto de trazas]] · [[Seguridad]]
