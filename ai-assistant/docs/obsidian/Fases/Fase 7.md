---
title: Fase 7 — Borrar, ramas libres y auto-fusión
tags: [aria, fase7, github, gitlab, basic-auth]
estado: en curso
fecha: 2026-10-16 a 2026-12-25
---

# Fase 7 — Escritura avanzada 🟦 En curso

> [!warning] Cambio de acceso (2026-12-21 / 2026-12-22)
> El usuario pidió **quitar el login propio**. Se retiraron `LoginScreen`, `app/api/auth/*`, `app/lib/auth.ts`, `auth-client.ts`, `oauth.ts`, las sesiones firmadas, `ARIA_ACCESS_TOKEN` y el botón de cerrar sesión. Cloudflare Access se descartó después porque Zero Trust pide tarjeta; desde el 2026-12-22 el Worker exige **HTTP Basic Auth propio** (`aria` + `ARIA_BASIC_AUTH_PASSWORD`, ver [[Seguridad]]). El 2026-12-25 el usuario creó el secret, se fusionó el PR #40 (`e7423bf`) y el deploy quedó en verde y verificado en producción (401 sin credenciales o con clave incorrecta). Las secciones de OAuth y del checklist antiguo de abajo son **historial**; el estado vigente está en [[Seguridad]] y [[Pendientes]].

## Petición del usuario

Que ARIA pueda **agregar, borrar y modificar** archivos, conectarse con varias plataformas e **iniciar sesión**, y crear ramas. Decisiones tomadas el 2026-10-16:

- Llegar a `main`: **fusionar sola, solo si las pruebas pasan**. Nunca escritura directa.
- Capacidades nuevas: borrar archivos, ramas con nombre libre, modificar archivos.
- Plataformas/login: GitHub + GitLab + OAuth, **solo para el propio usuario** (no multiusuario).

## Parte A — hecha

- `github_delete_file`: borra archivos abriendo un PR (rama nueva o existente). Nunca borra carpetas enteras ni `.github/workflows`; respeta el tope de 10 archivos (`deleteFiles` en `app/lib/github.ts`).
- **Ramas con nombre libre**: `applyPatch`, `createPullRequest` y `deleteFiles` aceptan cualquier nombre válido (`isValidBranchName`), salvo la rama principal (`validateBranch`). Se quitó el prefijo `aria/*`.
- `github_merge_pull_request`: vuelve a consultar los checks antes de fusionar; rechaza si están en cola o fallidos; avisa si el repo no tiene checks; no fuerza si hay conflictos. Interruptor aparte `GITHUB_AUTO_MERGE=true` (activar escritura no arrastra fusión).
- Prompt, `RX_GITHUB`/`RX_GITHUB_WRITE` y `TOOL_GROUPS.githubWrite` actualizados; el prompt sigue ≤900 tokens.
- Docs: `README.md` y `.dev.vars.example`.
- Tests: 15 en `tests/unit/github-write.test.ts` + actualizaciones en `github-patch` y `select-tools`: borrado, rechazo de rama principal, rutas prohibidas, CI en verde/en cola/fallido/ausente/conflicto y validación de nombres.

### Matiz de la auto-fusión

Si el repo **no tiene checks**, se permite fusionar **avisando**: exigir `success` bloquearía para siempre a los repos sin CI. Se distingue `none` (sin checks) de `pending` (en cola), que sí bloquea.

## Parte B — en curso

- Capa de proveedores: `app/lib/git-hosts.ts` + `app/lib/git-common.ts` y distribuidor `app/lib/git.ts`. **GitHub** y **GitLab v4** implementados; Bitbucket reconocido pero no implementado.
- **Tokens por plataforma** por entorno (`GITHUB_TOKEN`, `GITLAB_TOKEN`, `BITBUCKET_TOKEN`), sin almacenamiento en BD.
- **Ruteo unificado**: `owner/repo` → GitHub; `gitlab:grupo/proyecto` o URL de GitLab → GitLab. Las herramientas siguen llamándose `github_*`.
- GitLab a nivel código: leer/escribir por rama, abrir MR, consultar pipelines/checks y auto-fusión con CI en verde (mismos guardarraíles que GitHub).
- Endpoint `/api/platforms` muestra qué plataformas tienen token/configuración; la UI acepta `gitlab:` y URLs.

### OAuth en código (2026-11-24) — historial, retirado el 2026-12-21

> [!note] Ya no existe en la app
> Todo este bloque y los dos siguientes describen el login propio que se retiró el 2026-12-21 al delegar el acceso a Cloudflare Access; se conservan como historial. Ya no existen las rutas `/api/auth*` ni las variables `ARIA_ACCESS_TOKEN`, `ARIA_SESSION_SECRET` o `*_OAUTH_*`.

- `/api/auth` devuelve `required` y la lista de proveedores configurados; el cliente filtra valores desconocidos y muestra los botones en [[Seguridad|la pantalla de acceso]].
- `/api/auth/oauth/start` guarda un `state` anti-CSRF en una cookie `HttpOnly` (`aria_oauth_state`, 10 min) y redirige a GitHub/Google con `scope`, `redirect_uri` y `state`.
- `/api/auth/oauth/callback` exige que el `state` de la URL coincida con la cookie, canjea el `code` por un token, lee el perfil (en GitHub completa el email principal verificado) y **solo** entra si la identidad está en la lista blanca de un usuario.
- La sesión se firma con HMAC-SHA256 (`ARIA_SESSION_SECRET`, o `ARIA_ACCESS_TOKEN` si no hay) y se entrega por `localStorage`, nunca en la URL. Viaja en `Authorization: Bearer`, así que el SSE del chat queda intacto. La cookie `aria_token` sigue sin autorizar.
- Tests: `tests/unit/oauth.test.ts` (helpers, canje y sesiones), `oauth-routes.test.ts` (rutas con `fetch` inyectado), `auth-client.test.ts` y `auth.test.ts`. Sin red ni BD real.

### Diagnóstico y arreglo del login en producción (2026-12-13)

- `redirectUriFor()` ya no agrega `?provider=`: devuelve `https://TU_DOMINIO/api/auth/oauth/callback`. El proveedor se deriva de `state` (`github.<uuid>`) tanto en el authorize como en el canje.
- Verificación en vivo: `/api/auth/oauth/start?provider=github` ya entrega la callback sin query y `/api/health` responde 200.
- El canje con un código falso seguía devolviendo `redirect_uri_mismatch`. Probando la misma petición contra el endpoint de GitHub se comprobó que la OAuth App tiene registrada `http://localhost:3000/api/auth/oauth/callback`: con esa URL GitHub responde `bad_verification_code` (la URL coincide; el código es falso), con la pública responde `redirect_uri_mismatch`.
- **Causa raíz:** la callback de la OAuth App quedó en localhost, no el `?provider=`. El arreglo del código deja la URL canónica, pero el login real no funciona hasta cambiar en GitHub → **Settings → Developer settings → OAuth Apps → Authorization callback URL** a `https://ai-assistant.pablo-maximiliano-cocio-estrada.workers.dev/api/auth/oauth/callback`.
- Una OAuth App clásica admite una sola callback: al pasar a producción, el login local con `http://localhost:3000` deja de coincidir. Para ambos entornos hace falta un túnel o una GitHub App con varias callbacks.
- Tests actualizados: `oauth.test.ts` y `oauth-routes.test.ts` ya esperan la URL sin query (40 tests de OAuth en verde).

- **Resuelto 2026-12-16 - login real de GitHub:** la app es una **GitHub App** (`ARIA`), no una OAuth App clásica, así que el campo es **Redirect URIs** y admite varias. El usuario agregó `https://ai-assistant.pablo-maximiliano-cocio-estrada.workers.dev/api/auth/oauth/callback` conservando `localhost`. Verificación en vivo: `start` → login de GitHub → callback → sesión firmada en `localStorage` (`provider: github`, usuario `PABLOESTRADA20`, vence 2026-12-23) → `GET /api/conversations` con `Authorization: Bearer` respondió 200. El token no se imprimió. Al alterar el token local, un 401 borró `aria_access_token` y mostró el login; se restauró la sesión original. El 2026-12-21 se agregó el botón visible **Cerrar sesión** en la barra lateral (borra la sesión local, corta streaming/voz y limpia el estado); ver [[Pendientes]].
- **Resuelto el 2026-12-16 (historial):** el login real de GitHub llegó a funcionar con OAuth propio; el 2026-12-21 el usuario decidió retirar todo el login propio porque solo él usa la app. El 2026-12-22 se descartó Cloudflare Access (pide tarjeta) y se pasó a **HTTP Basic Auth propio** en el Worker.
- **Pendiente:** prueba en vivo de `github_delete_file` y `github_merge_pull_request` con CI verde. `GITHUB_AUTO_MERGE` debe quedar en `false` salvo durante esa prueba.
- **Pendiente:** probar GitLab con token real (lectura, escritura, MR, pipelines y auto-fusión). Google OAuth ya no aplica.
- **Acceso resuelto (2026-12-25):** el usuario creó el secret `ARIA_BASIC_AUTH_PASSWORD` (≥12 caracteres) en GitHub → Settings → Secrets and variables → Actions → Secrets; la CI del PR #40 quedó 4/4 en verde sobre `9f7f3a7`, se fusionó en `e7423bf` y el workflow `Deploy` (run `51862830446`) terminó en verde. Después se fusionó el PR #44 de Dependabot en `b111058` (Next 16.5.3/OpenNext 1.21.2) y el redeploy (run `51867857839`) quedó en verde. En producción `/`, `/api/health`, `/api/ready`, `/icon.svg`, `/descargar.html`, `/cyberpunk-bg?bg=0` y `/desktop/ARIA-Windows-x64.zip` responden **401** sin credenciales o con clave incorrecta, con `WWW-Authenticate: Basic realm="ARIA", charset="UTF-8"` y `Cache-Control: no-store`. Queda del lado del usuario confirmar el 200 con su clave en navegador/app. El 2026-12-25 se borraron del Worker los secrets obsoletos del login retirado (`ARIA_ACCESS_TOKEN`, `ARIA_SESSION_SECRET`, `ARIA_OAUTH_REDIRECT_BASE`, `GITHUB_OAUTH_*`) y se quitaron las variables OAuth viejas de `.env.local`; el 2026-12-26 se limpió también `.dev.vars`; producción siguió respondiendo 401.

### Checklist de prueba en vivo

> [!warning] Antes de empezar
> Los tokens se cargan en `.dev.vars` (ignorado por git) o con `wrangler secret put` **solo con autorización de deploy**. No se pegan en el chat, en issues, en notas ni en capturas. El Worker desplegado desde el 2026-12-25 (`b111058` tras el PR #44; antes `e7423bf` tras el #40) ya usa **HTTP Basic Auth** propio; los tokens de escritura de GitHub/GitLab siguen pendientes.

**1. Basic Auth y acceso (acción del usuario)**

- [x] Crear el secret `ARIA_BASIC_AUTH_PASSWORD` (mínimo 12 caracteres) en GitHub → Settings → Secrets and variables → Actions → Secrets. — Hecho el 2026-12-25; el primer intento quedó con el nombre truncado (`ARIA_BASIC_AUTH_PASSWOR`) y el usuario lo corrigió.
- [x] Verificar que el deploy falla si el secret falta o es demasiado corto. — Cubierto por los unitarios fail-closed de `tests/unit/build-scripts.test.ts`; no se forzó un deploy real en rojo.
- [x] Con autorización explícita, desplegar y comprobar que `/`, `/api/health`, `/icon.svg`, `/descargar.html`, `/cyberpunk-bg` y `/api/ready` responden **401** con `WWW-Authenticate: Basic realm="ARIA", charset="UTF-8"` sin credenciales o con clave incorrecta (además de `/desktop/ARIA-Windows-x64.zip` y `Cache-Control: no-store`). — Deploy del 2026-12-25 en verde; falta confirmar el **200** con la clave válida (lo hace el usuario en el navegador/app).
- [ ] Comprobar que `/api/ready` y el SSE del chat funcionan con las mismas credenciales y que el cartel nativo del navegador se muestra una vez por navegador.
- [ ] Para GitLab: crear token con `api` + `read_repository` + `write_repository` y cargarlo como `GITLAB_TOKEN`.
- [ ] Para probar escritura en GitHub: cargar `GITHUB_TOKEN` con permiso sobre un repo de prueba y `GITHUB_WRITE_ENABLED=true`; dejar `GITHUB_AUTO_MERGE=false` hasta el paso de fusión.

**2. GitHub en vivo (repo de prueba, nunca `main` directo)**

- [ ] Lectura: `github_list_repos`, `github_browse_repo` y `github_read_file`.
- [ ] Escritura: `github_apply_patch` crea una rama y un PR; `main` queda intacta.
- [ ] Borrado: `github_delete_file` abre un PR de borrado y rechaza rutas prohibidas (`.github/workflows`, carpetas).
- [ ] Fusión: con CI en verde y `GITHUB_AUTO_MERGE=true` solo durante la prueba, `github_merge_pull_request` verifica los checks y fusiona; después volver a `GITHUB_AUTO_MERGE=false`.
- [ ] Confirmar que un CI en cola/rojo y un conflicto bloquean la fusión.
- [ ] Limpiar ramas/PRs de prueba.

**3. GitLab en vivo**

- [ ] Ruteo con `gitlab:grupo/proyecto` o URL de GitLab.
- [ ] Lectura y escritura por rama; apertura de MR.
- [ ] Consulta de pipelines/checks y auto-fusión solo con CI en verde.
- [ ] Verificar que un token ausente o sin permisos devuelve un error claro, no un 500.

**4. Cierre**

- [ ] Registrar evidencia sin secretos en esta nota y en [[Pendientes]].
- [ ] Si todo pasa, actualizar el estado de Fase 7; si algo falla, anotar el error exacto y el paso que lo reprodujo.
- [ ] No hacer deploy ni push sin autorización explícita.

## Guardarraíles que no se relajan

- ARIA **nunca** escribe directo en `main`.
- La fusión exige CI en verde (o, explícitamente, aviso de "sin checks").
- La auto-fusión tiene interruptor propio, distinto del de escritura.
- Los nombres de rama se validan para evitar inyección de referencias en la API.
- Acceso: **HTTP Basic Auth propio en el Worker** (`worker-entry.mjs` + `assets.run_worker_first: true`); cubre web, `/api/*`, SSE y estáticos. Detalle vigente en [[Seguridad]].

## Cierre

**Fase 7 no se cierra** hasta probar la escritura en GitHub y GitLab con tokens reales. El login propio/OAuth fue retirado el 2026-12-21, Cloudflare Access se descartó y el 2026-12-22 quedó implementado el Basic Auth propio, desplegado y verificado en producción el 2026-12-25 (`e7423bf`, redeploy en `b111058` tras el PR #44; ver [[Pendientes]]).

## Enlaces

[[Inicio]] · [[Seguridad]] · [[Infraestructura]] · [[Pendientes]] · [[Registro de PRs]]
