---
title: ARIA — Seguridad
tags: [aria, seguridad, auth]
updated: 2026-12-21
---

# Seguridad

## Autenticación

- La app acepta **solo** `Authorization: Bearer`: la clave compartida o una sesión OAuth firmada (HMAC-SHA256). La cookie `aria_token` **ya no autoriza**; `aria_oauth_state` es solo anti-CSRF.
- En producción la app falla cerrada si falta `ARIA_ACCESS_TOKEN` (guard en el deploy + tests). `requireAuth` sí acepta una sesión OAuth válida aunque falte esa clave.
- OAuth de GitHub/Google **en código y desplegado**: `state` en cookie HttpOnly, canje de código, lista blanca de un solo usuario y sesión de 7 días por defecto (`ARIA_SESSION_TTL_SECONDS`). La callback es `https://TU_DOMINIO/api/auth/oauth/callback` (sin query). El login real de **GitHub** se verificó en producción el 2026-12-16 con la GitHub App `ARIA` (sesión firmada en `localStorage`, `provider: github`, usuario `PABLOESTRADA20`; `/api/conversations` respondió 200 con Bearer). Google sigue sin credenciales. Ver [[Fases/Fase 7]].
- **Cerrar sesión** (2026-12-21): botón visible en la barra lateral cuando la app exige autenticación; borra `aria_access_token`, corta streaming/voz y limpia el estado en memoria antes de volver al login.

## Agente local

- Bloquea ejecutables **por ruta** aunque `ARIA_ALLOW_ANY=1`; esa variable solo permite comandos sueltos del PATH.
- `open_app` pide confirmación y aplica una política de destinos.

## Git

- Nunca se escribe directo en `main`: rama + PR + CI.
- Borrado de archivos sin carpetas completas ni `.github/workflows`, tope de 10 archivos.
- Ramas con nombre libre validadas (`isValidBranchName`/`validateBranch`), nunca la principal.
- Auto-fusión solo con CI en verde (o aviso explícito de "sin checks") e interruptor aparte `GITHUB_AUTO_MERGE`.

## Chat y herramientas

- El refactor del chat conservó **exactamente** el SSE actual (`chat-events.ts`).
- Bucle de herramientas: contexto recortado, `TOOL_ROUND_MAX_TOKENS = 1024`, `max_tokens` calculado desde el TPM free de Groq (8000 − 256).
- Los tests no hacen red ni usan BD real: todo con `vi.mock`.

## Enlaces

[[Inicio]] · [[Fases/Fase 7]] · [[Infraestructura]] · [[Datos y privacidad]]
