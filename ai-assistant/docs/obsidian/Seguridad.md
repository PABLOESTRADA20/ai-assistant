---
title: ARIA - Seguridad
tags: [aria, seguridad, auth, cloudflare-access]
updated: 2026-12-21
---

# Seguridad

## Acceso

- La app **no tiene login propio**: sin pantalla de clave, sin OAuth y sin sesión firmada dentro del código. El acceso lo controla **Cloudflare Access** (Zero Trust) en el borde, antes de que cualquier petición llegue al Worker `ai-assistant`; cubre la web y todas las rutas `/api/*`.
- El deploy es **fail-closed**: `.github/workflows/deploy.yml` exige la variable de repositorio `CLOUDFLARE_ACCESS_ENABLED=true` y aborta si falta, para no publicar la app abierta. Hay que activar Access en el dashboard (**Workers & Pages → `ai-assistant` → Access → Protect this Worker behind Access → All traffic**) antes de poner esa variable.
- El login de Cloudflare Access se hace una vez por navegador y su cierre de sesión es `https://TU_DOMINIO/cdn-cgi/access/logout`; no depende de `localStorage` de la app.
- **Historial**: hasta el 2026-12-21 la app exigió `ARIA_ACCESS_TOKEN` u OAuth propio (Fase 7). Ese día se retiraron `app/lib/auth.ts`, `auth-client.ts`, `oauth.ts`, `app/api/auth/*`, `LoginScreen` y las variables asociadas; ver [[Fases/Fase 7]] y [[Pendientes]].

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
