---
title: ARIA — Inicio
aliases: [MOC, Índice ARIA]
tags: [aria, indice, moc]
updated: 2026-12-25
---

# ARIA — Inicio

> [!info] Qué es esta bóveda
> Documentación en **Obsidian** de todo el trabajo hecho en `PABLOESTRADA20/ai-assistant`.
> Es una capa de navegación: la fuente de verdad operativa sigue siendo [[Fuentes|la documentación original del repo]].

## Volante actual

`Aplicación → trazas → evaluación → escala`

- [[Proyecto]] — visión, arquitectura y stack.
- [[Estado actual]] — versiones, tests, auditoría y bloqueos.
- [[Cronología]] — qué pasó y cuándo.
- [[Decisiones]] — por qué se decidió cada cosa.
- [[Registro de PRs]] — PRs, merges y ramas.
- [[Pendientes]] — lo que falta y lo que no se puede tocar sin permiso.

## Fases

| Fase | Nota | Estado |
|---|---|---|
| 0 | [[Fases/Fase 0\|Ajustes del PC]] | ✅ Hecha |
| 1 | [[Fases/Fase 1\|Edición por parches]] | ✅ Hecha (aceptada en vivo) |
| 2 | [[Fases/Fase 2\|Verificación por CI]] | ✅ Hecha (aceptada en vivo) |
| 3 | [[Fases/Fase 3\|Índice de código]] | ✅ Hecha |
| 4 | [[Fases/Fase 4\|Memorias y notas auditadas]] | ✅ Hecha |
| 5 | [[Fases/Fase 5\|Clasificador de herramientas]] | ❌ Descartada |
| 6 | [[Fases/Fase 6\|LoRA aria-v1]] | ❌ Descartada |
| 7 | [[Fases/Fase 7\|Borrar, ramas libres y auto-fusión]] | 🟦 En curso |

## Áreas transversales

- [[Piloto/Piloto de trazas]] y [[Piloto/Trazas y evaluación]] — señal medible antes de reentrenar.
- [[Infraestructura]] — runtime, build, CI y variables de entorno.
- [[Seguridad]] - acceso con HTTP Basic Auth en el Worker, agente local y guardarraíles de git.
- [[Datos y privacidad]] — anonimización y archivos ignorados.
- [[Comandos]] — recetario de uso diario.
- [[Glosario]] — términos del proyecto.
- `Mapa.canvas` — vista gráfica de la bóveda.

> [!warning] Reglas que no cambian
> - No se escribe directamente en `main`: todo pasa por rama + PR + CI.
> - **Fase 6 (chat general) sigue descartada**; el pipeline de datos superó Gate B el 2026-12-17 (308 ejemplos), la **Fase 3 de IA propia** (LoRA del generador de tests) se entrenó en local el 2026-12-18 (5 épocas, `eval_loss` 0.5582 y adaptador de 46,4 MB en `data/lora/testgen-v2/local-run/`, ignorado por git) y la **Fase 4 ciega** se cerró el 2026-12-19 con resultado negativo: base 0/38, LoRA 3/38 (7,9 %) y Groq 12/38 (31,6 %), sin integrar ni subir el adaptador (ver [[Piloto/Trazas y evaluación]]). El set `test` se usó solo para evaluación. El paquete y `training/aria-testgen-kaggle.ipynb` quedan disponibles para repetir en Kaggle.
> - **Fase 7 no se cierra** hasta probar la escritura en GitHub y GitLab con tokens reales; el login propio/OAuth se retiró el 2026-12-21, Cloudflare Access se descartó (pide tarjeta) y el 2026-12-25 el Worker con **HTTP Basic Auth propio** (`ARIA_BASIC_AUTH_PASSWORD`) quedó desplegado y verificado en producción (PR #40 en `e7423bf`; PR #44 de Dependabot en `b111058` con Next 16.5.3 y OpenNext 1.21.2, redeploy en verde).
> - No se despliega, no se imprimen secretos y no se sube Prisma 8 RC ni React 19 sin autorización (Prisma 7 y Next 16 ya fueron autorizados).

## Cómo se mantiene

1. Leer [[Estado actual]] al empezar una sesión.
2. cerrar la sesión actualizando la nota de la fase correspondiente y [[Cronología]].
3. Si algo no se pudo verificar, va a [[Pendientes]], no se marca como hecho.
