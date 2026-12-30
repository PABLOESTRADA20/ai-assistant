# ARIA — Advanced AI Assistant

Asistente de IA conversacional con Next.js 16.5.3 (webpack), React 18, TypeScript, Tailwind CSS, PostgreSQL y Prisma 7.

## Stack

- **Frontend**: Next.js 16.5.3 (`next dev --webpack` / `next build --webpack`), React 18, Tailwind CSS 3, TypeScript
- **Backend**: Next.js API Routes, Prisma 7.10 ORM
- **Base de datos**: Neon (PostgreSQL serverless) + pgvector (búsqueda semántica por embeddings)
- **IA**: Groq (`gpt-oss-120b`, `qwen3.8-27b`, `gpt-oss-20b`) + **Mistral Small 24B gratis** vía Cloudflare Workers AI (reserva sin herramientas)
- **Embeddings**: Cloudflare Workers AI `@cf/baai/bge-m3` (1024 dims), mismo modelo en local y en producción
- **Deploy**: Cloudflare Workers vía `@opennextjs/cloudflare`
- **Markdown**: react-markdown + react-syntax-highlighter
- **TTS (voz de salida)**: Web Speech API (SpeechSynthesis), voz en español y modo "leer respuestas" automático
- **Dictado por voz (STT)**: Groq Whisper `large-v3-turbo` en el servidor (grabado con `MediaRecorder`), con fallback a Workers AI Whisper y, si el navegador no soporta grabación, a la Web Speech API

## Inicio rápido

### 1. Prerrequisitos

- Node.js 20.9+ (recomendado 24; Next 16 ya no admite 18)
- Una BD PostgreSQL accesible. En esta máquina `.env.local` ya apunta a Neon (pooler), así que no hace falta nada más. Para trabajar 100 % local puedes usar PostgreSQL 18 en `localhost:5432` o el pgvector de Docker en `5433` (ver [Postgres propio](#postgres-propio-docker-opcional)).
- Una API key de [Groq](https://console.groq.com)

### 2. Instalar dependencias

```bash
npm install
```

### 3. Preparar el entorno

```bash
npm run setup
```

El script copia los ejemplos que falten (`.env.example` → `.env` / `.env.local`, `.dev.vars.example` → `.dev.vars` y `local-agent/.env.example` → `local-agent/.env`) sin pisar archivos existentes y valida las variables mínimas sin imprimir valores. La primera vez termina con error indicando qué falta: completa en `.env.local` (app), `.env` (CLI de Prisma) y `.dev.vars` (Worker local) los valores reales de `DATABASE_URL`, `DATABASE_URL_UNPOOLED`, `GROQ_API_KEY`, `CLOUDFLARE_ACCOUNT_ID` y `CLOUDFLARE_API_TOKEN` y vuelve a correr `npm run setup`. La lista completa y comentada está en [`.env.example`](./.env.example).

### 4. Configurar base de datos

```bash
npx prisma migrate deploy     # aplica las migraciones (Neon)
npm run db:reindex            # indexa las notas del vault + memorias (bge-m3)
```

### 5. Iniciar servidor de desarrollo

```bash
npm run dev -- -H 127.0.0.1
```

`next dev` **no tiene Basic Auth** (la protección vive solo en el Worker) y por defecto escucha en `0.0.0.0`; el `-H 127.0.0.1` limita el acceso a tu propia PC. Si necesitás probar desde el celular en la LAN, usá `npm run dev` a sabiendas del riesgo y nunca lo expongas a Internet.

`next dev` ya funciona sin `NODE_OPTIONS` ni `--import`: `instrumentation.ts` registra `@prisma/adapter-pg` solo en Node y `next.config.js` compila el WASM de Prisma con un loader (ver [Cómo se elige el driver adapter](#cómo-se-elige-el-driver-adapter)). Para comprobarlo, `curl http://localhost:3000/api/models`, `/api/conversations` y `/api/quota` deben devolver `200`.

Ojo: el vault físico (`.md`) se queda local; sus embeddings se suben a Neon con `db:reindex`, así la búsqueda semántica del vault funciona también en el Worker desplegado.

Además, `npm run docs:vault` copia `README.md`, `ROADMAP.md` y `REPO_MAP.md` a `ARIA/Repositorio ai-assistant/` dentro del vault y los indexa en `VaultNote` (el Worker no ve el disco, por eso hay que indexarlos): así el cerebro dispone de la documentación del propio proyecto. Si la cuota de embeddings está agotada, quedan sin vector; vuelve a ejecutarlo cuando se reponga para añadírselo.

El reindexado de vectores es **incremental**: `npm run db:reindex` omite las notas cuyo contenido no cambió (y las que ya tienen vector), así no gasta cuota de más; además completa las memorias que quedaron con `embedding` nulo (por cuota agotada al guardar o editar). `npm run db:reindex -- --force` rehace todo el vault a propósito.

Para **entrenar un adaptador LoRA** sin usar tu PC, en `training/` están los cuadernos `aria-testgen-kaggle.ipynb` (Fase 3 de IA propia: generador de tests, Llama 3.2 3B + LoRA `r=8`, dataset v2) y `aria-lora-kaggle.ipynb` (chat general, Fase 6 cerrada), con su `README.md`. El pipeline de tests superó Gate B y la Fase 3 se entrenó en local el 2026-12-18 (RTX 3050, 5 épocas, `eval_loss` 0.5582): el adaptador y el resumen quedaron en `data/lora/testgen-v2/local-run/` (ignorado por git), mientras `npm run pilot:package` y el cuaderno siguen listos para repetir en Kaggle. El set `test` (38 ejemplos) no se toca; la Fase 4 ciega se completó el 2026-12-19 con resultado negativo (base 0/38, LoRA 3/38 = 7,9 %, Groq 12/38 = 31,6 %), así que el adaptador **no se integra ni se sube**. Fase 6 (chat general) sigue cerrada; ver `training/README.md`.

## Scripts

| Comando | Descripción |
|---------|-------------|
| `npm run setup` | Copia ejemplos de entorno faltantes y valida variables mínimas sin imprimir valores |
| `npm run dev` | Servidor de desarrollo |
| `npm run build` | Build de producción (Next) |
| `npm start` | Servidor de producción (Node) |
| `npm run lint` | Linter |
| `npm run typecheck` | Comprobación de tipos (`tsc --noEmit`) |
| `npm test` | Toda la suite: unit + integración |
| `npm run test:unit` | Solo tests unitarios (sin red ni BD) |
| `npm run test:integration` | Migra la BD de pruebas y ejecuta los tests de integración |
| `npm run test:watch` | Vitest en modo watch |
| `npm run db:up` | Levantar el Postgres propio con pgvector (Docker, puerto 5433) |
| `npm run db:down` | Parar el Postgres propio (el volumen persiste) |
| `npm run db:psql` | Consola `psql` en la BD `aria` |
| `npm run db:migrate` | Ejecutar migraciones Prisma |
| `npm run db:studio` | Abrir Prisma Studio |
| `npm run db:reindex` | Regenerar embeddings del vault en pgvector (incremental; `-- --force` rehace todo) |
| `npm run db:dataset` | Genera el conjunto de datos de entrenamiento (JSONL anonimizado) en `data/lora/`; `-- --fake` autoprueba sin base |
| `npm run pilot:gold` | Recolecta tests reales del historial git y los verifica en worktrees (`--dry` no escribe) |
| `npm run pilot:batch` | Lote reanudable del piloto sobre commits históricos (`--dry` lista; `--live --limit=N --per-file` llama a Groq y agrega variantes por archivo) |
| `npm run pilot:dataset:v2` | Une `gold` + `pilot` en splits train/valid/test con manifest auditable (v1 sigue en `pilot:dataset`) |
| `npm run pilot:status` | Estado del dataset, línea base y progreso de Gate B |
| `npm run pilot:package` | Empaqueta `train`/`valid` del dataset v2 + manifest con hashes para Kaggle (excluye `test.jsonl`; `--dry` no escribe) |
| `npm run docs:vault` | Copia la documentación del proyecto al vault de Obsidian y la indexa para el cerebro; `-- --no-index` solo copia |
| `npm run db:smoke` | Smoke test del sistema de memoria |
| `npm run db:brain` | Smoke test del cerebro: memoria de trabajo, refuerzo, edición y consolidación |
| `npm run agent` | Arranca el agente local que abre apps en tu PC (`local-agent/`) |
| `npm run build:worker` | Build OpenNext + parche WASM (misma base para preview, deploy y CI) |
| `npm run preview` | Build OpenNext + preview local en workerd |
| `npm run deploy` | Build OpenNext + deploy a Cloudflare Workers |

Verificación estándar antes de commit: `npm run lint`, `npm run typecheck`, `npm run test:unit`, `npm run build` y, si el cambio toca el Worker, `npm run build:worker`.

## Tests

Vitest con dos capas dentro de `tests/`:

- **Unitarios** (`tests/unit/`): lógica pura — extractor de memorias, ZIP, acceso a rutas, ARIA core. No tocan red ni base de datos.
- **Integración** (`tests/integration/`): memoria a largo plazo y memoria de trabajo contra PostgreSQL de verdad (dedupe, búsqueda semántica, refuerzo, consolidación, TTL…).

**Regla de oro:** los tests nunca usan la base de producción. Los de integración apuntan a `TEST_DATABASE_URL`; si no está definida, se omiten (no fallan). El hook `tests/setup.ts` reescribe `DATABASE_URL` con la de pruebas, instala el driver adapter `@prisma/adapter-pg` (TCP, con el que hablan el Postgres propio), fuerza embeddings locales (`EMBEDDING_PROVIDER=local`, deterministas y sin gastar cuota de Workers AI) y registra el loader WASM de Prisma.

```bash
npm test                 # todo
npm run test:unit        # solo unitarios
npm run test:integration # migra la BD de pruebas y ejecuta integración
npm run test:watch       # watch
```

Para los de integración necesitas un Postgres con pgvector; el de esta misma repo es el más fácil (ver [Postgres propio](#postgres-propio-docker-opcional)):

```bash
npm run db:up            # pgvector en el puerto 5433; docker/init.sql
                         # crea la BD aria_test en el primer arranque
npm run test:integration # aplica las migraciones solas y ejecuta los tests
```

En esta máquina `.env.local` apunta con `DATABASE_URL` a Neon (pooler) y con `TEST_DATABASE_URL` a `postgres://…@localhost:5433/aria_test`. No hay Docker instalado: si lo instalas, `npm run db:up` crea esa BD; si no, define `TEST_DATABASE_URL` apuntando a una BD aislada de Neon. Los tests nunca usan la BD de producción.

En CI (`.github/workflows/ci.yml`), cada PR ejecuta lint + typecheck + unit, y el job de integración levanta un service container `pgvector/pgvector:pg17`: los tests corren siempre, **sin secretos**.

## Postgres propio (Docker, opcional)

El desarrollo en esta máquina usa Neon; el Postgres propio con **pgvector** es la opción local para tests/CI (Docker **no está instalado** aquí, así que `npm run db:up` fallará hasta que lo instales):

```bash
npm run db:up      # docker compose up -d → pgvector/pgvector:pg17 en el puerto 5433
npm run db:psql    # consola psql en la BD "aria"
npm run db:down    # para el servidor (el volumen aria-pgdata persiste)
```

- **Puerto 5433** para no chocar con un PostgreSQL ya instalado en la máquina (suele ocupar el 5432).
- **Bases**: `aria` (app) y `aria_test` (pruebas), creadas por `docker/init.sql` en el primer arranque del volumen; `vector` se instala allí y las migraciones de Prisma lo confirman con `CREATE EXTENSION IF NOT EXISTS vector`.
- **Esquema**: siempre vía migraciones — `npm run test:integration` aplica las de pruebas solo; `npm run db:migrate` aplica las tuyas contra la URL de `.env`.
- **En el VPS**: sube `docker-compose.yml` + `docker/init.sql`, define `POSTGRES_PASSWORD` en un `.env` al lado del compose y levanta con `docker compose up -d` (el `restart: unless-stopped` lo mantiene vivo).

### Cómo se elige el driver adapter

Prisma necesita dos caminos distintos según dónde corra el código (ver `app/lib/prisma.ts`):

| Entorno | Adapter | Motivo |
|---------|---------|--------|
| Workers (producción / `preview`) | `@prisma/adapter-neon` (HTTP) | workerd no tiene `node:net`: `pg` rompería el bundle |
| Node (`next dev`) | `@prisma/adapter-pg` (TCP) | lo registra `instrumentation.ts` en runtime; compila el WASM de Prisma con el loader de `scripts/ci/next-wasm.cjs` |
| Node (tests y scripts) | `@prisma/adapter-pg` (TCP) | lo registra `scripts/dev/register-pg-adapter.mjs` (`--import` en los scripts, import en `tests/setup.ts`); habla TCP con el Postgres propio y también con el TCP de Neon |

`app/lib/prisma.ts` lee la fábrica del adapter de `globalThis`: si existe (Node) usa `pg`; si no (Workers), usa Neon. `instrumentation.ts` se elimina en el build de producción, así que `@prisma/adapter-pg` **no entra en el bundle del Worker**. El WASM, en cambio, se externaliza solo en `build:worker` (lo parchea `scripts/ci/patch-opennext-wasm.mjs`); en Node se compila con `WebAssembly.Module` para evitar el error *"The loaded wasm module was unexpectedly undefined"*.

Para forzar el adapter HTTP de Neon en Node (p. ej. correr los tests contra la BD de pruebas de Neon cuya URL está comentada en `.env.local`):

```bash
PRISMA_ADAPTER=neon npm test
```

La producción sigue apuntando a Neon: moverla al Postgres propio exige un puente TCP compatible con Workers (p. ej. Cloudflare Hyperdrive) y queda fuera de esta rama.

## Variables de entorno

La lista canónica está en [`.env.example`](./.env.example) y [`.dev.vars.example`](./.dev.vars.example), que se mantienen alineados: cópialos con `npm run setup` (o a mano a `.env.local` / `.env` para `next dev` y el CLI de Prisma, y a `.dev.vars` para `npm run preview` / `wrangler dev`). No hay una segunda tabla aquí para que no se desincronicen los nombres.

Puntos críticos:

- `DATABASE_URL`: app (en local, Neon o tu Postgres TCP); `DATABASE_URL_UNPOOLED`: CLI de Prisma; `TEST_DATABASE_URL`: BD aislada de tests.
- `GROQ_API_KEY`, `CLOUDFLARE_API_TOKEN` y `CLOUDFLARE_ACCOUNT_ID`: IA (Groq y Workers AI).
- Acceso: la app **no tiene login propio ni OAuth**; el Worker exige **HTTP Basic Auth** (usuario `aria` + `ARIA_BASIC_AUTH_PASSWORD`, ver más abajo). En `next dev` local queda abierta: usalo con `-H 127.0.0.1`.
- Correo, Firecrawl y agente local: todos opcionales y documentados en el propio `.dev.vars.example`. Las variables de OAuth y `ARIA_ACCESS_TOKEN` ya no se usan.

> **Búsqueda web sin API key**: `web_search` usa **Firecrawl keyless** (SERP real
> y noticias) más APIs gratuitas y sin clave (Wikipedia, Stack Exchange, Hacker
> News, MDN, endoflife.date y GitHub Releases). Es opcional definir
> `FIRECRAWL_API_KEY` (tier gratis de 1.000 créditos/mes) para subir el límite
> keyless por IP. El detalle de fuentes está en `app/lib/web-search.ts`.

> **Control de acceso con HTTP Basic Auth (obligatorio en producción)**: la
> app **no tiene pantalla de login, OAuth ni sesión propia**. El Worker
> (`worker-entry.mjs`) exige **HTTP Basic Auth** antes de ejecutar OpenNext y
> `wrangler.jsonc` usa `assets.run_worker_first: true`, así que el cartel nativo
> del navegador cubre la web, `/api/*`, SSE y hasta los archivos de `public/`
> (incluido el ZIP de escritorio). El usuario es siempre `aria` y la clave vive
> en el secret `ARIA_BASIC_AUTH_PASSWORD`.
>
> 1. Elige una clave de al menos 12 caracteres y guárdala como **secret** del
>    repositorio en GitHub → Settings → Secrets and variables → Actions →
>    **Secrets**: `ARIA_BASIC_AUTH_PASSWORD`.
> 2. El workflow de deploy **aborta** si falta o es demasiado corta; cuando
>    existe, la publica en el Worker con `wrangler secret put`.
> 3. El navegador muestra el cartel nativo (usuario `aria` y la contraseña) una
>    vez por navegador. En `npm run preview` / `wrangler dev` define la misma
>    variable en `.dev.vars`; si falta, el Worker responde **503** (fail-closed).
> 4. Si cambias la clave, vuelve a correr el deploy (o
>    `wrangler secret put ARIA_BASIC_AUTH_PASSWORD`) y actualiza la app móvil.
> 5. **Intentos fallidos**: el Worker cuenta los 401 en el binding nativo
>    `AUTH_RATE_LIMITER` (10 por minuto por IP) y responde **429** con
>    `Retry-After: 60` al superarlo; un login correcto no consume cuota. Si el
>    binding falta o falla, el Worker sigue devolviendo 401 (nunca abre).
> 6. **Cabeceras de seguridad**: todas las respuestas llevan
>    `X-Content-Type-Options: nosniff`, `Referrer-Policy:
>    strict-origin-when-cross-origin`, `X-Frame-Options: DENY`,
>    `Permissions-Policy: camera=(), geolocation=(), microphone=(self)` y una CSP
>    restrictiva (`security-headers.cjs`). La CSP permite scripts/estilos inline
>    porque Next los inyecta; en producción no permite `'unsafe-eval'`. Las
>    páginas heredadas de `public/` que usan three.js/Tailwind por CDN tienen una
>    CSP propia con solo esos orígenes.
>
> **`next dev` / `next start` local no tienen Basic Auth.** `next dev` escucha
> por defecto en `0.0.0.0` (todas las interfaces), así que queda abierto a
> cualquiera de tu red. Para desarrollo usá `npm run dev -- -H 127.0.0.1` (o
> `npm run start -- -H 127.0.0.1`) y no lo expongas a redes no confiables ni a
> Internet. Si aun así lo abrís en tu LAN, cualquiera con la URL puede leer y
> escribir conversaciones, usar tus integraciones y gastar tu cuota de IA.

> **Dictado por voz**: el audio se graba en el navegador y se manda a
> `/api/transcribe`, que lo pasa a **Groq Whisper** (usa la misma `GROQ_API_KEY`;
> tier gratis de 2.000 transcripciones/día). Si Groq falla se intenta **Workers
> AI Whisper** (dentro de las 10.000 neuronas/día). No se guarda ningún audio: se
> transcribe en memoria y se descarta.

> **GitHub con token (repos privados + selector)**: crea un token
> **fine-grained** en <https://github.com/settings/tokens?type=beta> con permisos
> de **solo lectura** (`Metadata: Read`, `Contents: Read`, `Issues: Read`) y
> marca los repositorios que quieras que ARIA pueda leer. Guárdalo como secret
> **`ARIA_GITHUB_TOKEN`** del repositorio en GitHub (el nombre `GITHUB_TOKEN`
> está reservado por Actions) o directamente en el Worker con
> `wrangler secret put GITHUB_TOKEN`. Con él, el panel **GitHub** muestra
> **«Ver mis repositorios»** para elegirlos de una lista (públicos y privados) y
> el límite sube de 60 a 5.000 peticiones/hora. ARIA sigue siendo de solo lectura
> mientras `GITHUB_WRITE_ENABLED` no sea `true`. Para proponer cambios mediante
> ramas y PRs, agrega `Contents: Write` y `Pull requests: Write`. Desde la FASE 7
> las ramas pueden tener **nombre libre** (no solo `aria/*`), pero ARIA **nunca**
> escribe directamente en la rama principal: todo pasa por un PR. Si además
> defines `GITHUB_AUTO_MERGE=true`, ARIA puede **fusionar** el PR ella misma, pero
> solo después de que las pruebas (CI) pasan.

## Características

- Streaming en tiempo real (SSE)
- Conversaciones persistentes en PostgreSQL
- Búsqueda en sidebar
- Modelos de IA seleccionables (Groq, Workers AI gratis, Gemini, Mistral, OpenRouter y Z AI)
- Markdown + syntax highlighting
- Tema oscuro/claro
- **Voz de salida (TTS)** — botón "Escuchar" en cada mensaje y modo **Voz** en el header: ARIA lee sus respuestas en voz alta (voz en español; en iOS se desbloquea con el primer gesto)
- **Dictado por voz que funciona en cualquier navegador** — graba con `MediaRecorder` y transcribe con Groq Whisper `large-v3-turbo` (gratis: 2.000 transcripciones/día); fallback a Workers AI Whisper y a la Web Speech API. El texto se añade a lo que ya hayas escrito (antes lo reemplazaba)
- Atajos de teclado (Ctrl+N, Escape)
- Confirmación al eliminar
- Diseño responsive
- **Tool calls visibles en la UI** — tarjetas colapsables con args y resultado (persistidos en DB)
- **Acceso protegido con HTTP Basic Auth** - usuario fijo `aria` y clave en `ARIA_BASIC_AUTH_PASSWORD`, validados en el Worker antes de cualquier ruta; rate limit de intentos fallidos y cabeceras de seguridad (CSP incluida); sin login ni sesión propia dentro de la app
- **Exportar conversaciones a Markdown** — botón en el header
- **Índice del vault Obsidian** — indexación automática al iniciar (`.aria-index.json`)
- **Búsqueda semántica real (pgvector)** — embeddings `bge-m3` vía Workers AI (1024 dims), indexados en las tablas `VaultNote` y `Memory`; el mismo modelo en local y en producción
- **Memoria de ARIA** — long-term/factual (tabla `Memory` con `vector(1024)`), dedupe por coseno (fusiona etiquetas y refuerza la existente), extracción automática de preferencias/hechos por turno y retrieval inyectado en el prompt. La búsqueda es **híbrida**: vectorial + léxica en español, fundidas por OR probabilístico; si Workers AI falla, sigue funcionando solo con texto. Incluye herramientas explícitas **`save_memory`** (guardar un hecho o preferencia durable, hasta 4000 caracteres), **`recall_memory`** (hasta 10 recuerdos por llamada, con similarity/match/etiquetas) y **`forget_memory`** (archivar de forma reversible), además del olvido automático. Si Workers AI no puede calcular el embedding, la memoria se guarda igual con vector nulo y se avisa; se reindexa después con `npm run db:reindex`.
- **Memoria viva** — memoria de trabajo aislada por conversación e inyectada en el prompt (hilo de temas), refuerzo de los recuerdos que se usan (sube importancia/confianza), y consolidación/olvido automático: los recuerdos viejos y poco importantes se archivan y dejan de recuperarse; los ya olvidados se purgan y los contextos de sesión caducados se limpian
- **Inspector de memoria** — panel lateral para ver, buscar (semántica o filtro literal sobre contenido/fuente), editar, añadir, exportar a JSON, archivar/olvidar recuerdos y lanzar la consolidación a mano; muestra estadísticas (total, preferencias, hechos, importancia media). Las memorias archivadas se ven con el filtro **Archivados** y se pueden restaurar. Desde el chat, el botón **Memoria** de cada respuesta abre un editor para guardarla con categoría e importancia. Al guardar o editar se avisa de posibles contradicciones (similitud ≥ 0,82 + negación, marca de cambio o valor distinto para el mismo dato) y se puede **archivar la anterior** sin borrarla.
- **Herramientas ampliadas** — web_search, vault (buscar/leer/guardar), calculate, get_time, get_weather (Open-Meteo), semantic_search, recall_memory, **save_memory / forget_memory**, **GitHub y GitLab (lectura, auditoría compacta `github_repo_audit` y PRs seguros opcionales)**, **carpeta ARIA** (guardar/listar/leer/editar notas en la nube) y **edición auditada de datos** (`update_memory` / `update_cloud_note` por id; cada cambio guarda el valor anterior en `ChangeLog` y se puede **deshacer** con `revert_change`)
- **Rate limiting nativo** - límite por ruta con el binding `ratelimits` de Workers (chat 20/min, dictado 15/min) y límite de intentos fallidos de Basic Auth (10/min por IP) como red de seguridad adicional frente a ráfagas y fuerza bruta
- **Correo saliente (Resend)** — la herramienta `send_email` permite a ARIA enviar correos. Funciona sin dominio propio usando el remitente de pruebas de Resend; con dominio verificado solo cambia `EMAIL_FROM`. `EMAIL_ALLOWED_TO` es **obligatoria**: sin lista blanca no se envía nada, y cada envío pide confirmación humana.
- **Confirmación humana y modo seguro** — antes de ejecutar acciones sensibles (`send_email`, escrituras de GitHub y sobrescribir una nota del vault) ARIA muestra un modal con los argumentos exactos y solo las ejecuta tras confirmar; el servidor exige un token HMAC de un solo uso ligado a herramienta + argumentos. Con `ARIA_SAFE_MODE=1` se desactivan `send_email`, `save_note`, `open_app` y las escrituras de GitHub aunque el modelo las pida.
- **Abrir aplicaciones en tu PC** — la herramienta `open_app` delega en un agente local que corre en tu máquina (`local-agent/`). Desde el chat puedes pedir "abre Spotify", "abre VS Code", "abre la carpeta Descargas", etc. El agente escucha solo en `127.0.0.1` y exige token. Un indicador en el header muestra si está conectado.
- **Ideas de mejora sobre repos (solo lectura)** — `github_repo_audit` devuelve en una sola llamada un paquete compacto (árbol filtrado con tope de 120 archivos, señales de README/tests/CI/Docker/linter/licencia y hasta 3 manifiestos resumidos) para GitHub o GitLab (`owner/repo`, `gitlab:grupo/proyecto` o URL), con foco opcional (`general`, `rendimiento`, `seguridad`, `tests`, `ux`, `deuda`, `arquitectura`) y `ref` opcional. El modelo debe citar evidencia y verificar líneas con `github_read_file`; si falta información, lo dice en vez de inventar.
- **GitHub seguro** — el panel agrega repos y ARIA los analiza con herramientas de lectura. Opcionalmente, `github_create_pull_request` (crear/reescribir), `github_apply_patch` (editar) y `github_delete_file` (borrar) preparan cambios en una rama nueva y abren un PR. Las ramas admiten **nombre libre** (no solo `aria/*`), pero nunca se escribe en la rama principal. Con `GITHUB_WRITE_ENABLED=true`; y si además activas `GITHUB_AUTO_MERGE=true`, ARIA puede **fusionar** el PR sola **solo si el CI pasó**. Bloquea `.github/workflows`.
- **Almacenamiento acotado** — la caché gratuita de embeddings vence por último uso a los 30 días y conserva como máximo 5.000 vectores. Índices GIN aceleran la búsqueda del cerebro al crecer mensajes, notas y memorias.
- **Auto-cambio de modelo** — si el modelo elegido agota su cuota (Groq: tokens/día; Workers AI: neuronas/día), ARIA reintenta la misma pregunta con el siguiente modelo disponible y te avisa con un banner. Así una respuesta no se queda sin salir porque un modelo se quedó sin cupo. Además, si el modelo elegido **no ejecuta herramientas** (los de Workers AI) y le pedís algo que sí las necesita (leer un repo de GitHub, buscar en la web, abrir una app), ARIA responde con un modelo de Groq que sí las tiene y te avisa del cambio. Una respuesta vacía o un error del stream se tratan como fallo: se prueba el siguiente modelo y, si no hay más, se muestra un error reintentable en vez de guardar un mensaje vacío.
- **Carpeta ARIA (notas + Obsidian)** — botón **Notas** en el header. ARIA puede guardar, listar, leer y editar por id notas (`save_cloud_note`, `list_cloud_notes`, `read_cloud_note`, `update_cloud_note`) y tú las editas en el panel. Cada edición queda **auditada** (tabla `ChangeLog`, con valor anterior y nuevo) y se puede **deshacer** con `revert_change`. Viven en la base de datos (tabla `Note`) a propósito: el Worker **no puede** escribir en el disco del PC, así que así funcionan desde el celular sin tener el ordenador encendido. El botón **Exportar a Obsidian (.zip)** descarga un `.md` por nota (con frontmatter) listo para descomprimir dentro del vault.
- **Núcleo compartido** — `app/lib/aria-core.ts` centraliza prompt, memoria y contexto; el chat web y el correo usan exactamente el mismo cerebro.

## Modelos e IA gratis (Workers AI)

En el selector del header puedes elegir:

| Modelo | Proveedor | Cuota gratis | Herramientas |
|--------|-----------|--------------|--------------|
| GPT-OSS 120B | Groq | 200.000 tokens/día | ✅ |
| Qwen 3.8 27B | Groq | 200.000 tokens/día | ✅ |
| GPT-OSS 20B | Groq | 200.000 tokens/día | ✅ |
| **Mistral Small 24B** | **Cloudflare Workers AI** | **10.000 neuronas/día** | ❌ (sin herramientas en ARIA) |

Mistral Small (el modelo de reserva) se sirve con el **binding `AI`** que ya estaba configurado para los embeddings: **no hace falta ninguna API key nueva**. En ARIA los modelos de Workers AI van sin herramientas (web, vault, abrir apps…), así que se usan como alternativa gratuita cuando se agota la cuota de Groq; su cuota gratuita es más pequeña que la de Groq. En el catálogo también están los demás modelos gratuitos de Workers AI (GPT-OSS 120B, Llama 3.3 70B y Gemma 4).

Además, si el modelo que tienes seleccionado se queda sin cuota a mitad de uso, ARIA **cambia solo** al siguiente de la lista (te avisa en el header) y vuelve a intentar la misma pregunta, sin que tengas que tocar el selector.

## Usar desde el móvil (PWA)

La app es responsive y además **instalable**: en el navegador del móvil, "Añadir a pantalla de inicio" abre ARIA a pantalla completa (manifest + iconos + `viewport-fit=cover`, con las zonas seguras del notch respetadas).

- El dictado por voz y la lectura en voz alta funcionan en el móvil; con el botón **Voz** del header ARIA lee cada respuesta al terminarla.
- En producción, el navegador pide usuario `aria` y la clave de acceso una vez (también en el móvil); en la app nativa la clave se ingresa en la pantalla de acceso y se guarda en el dispositivo.
- El agente local de "abrir apps en tu PC" **no** funciona desde el móvil (`127.0.0.1` sería el propio teléfono). Para eso usa ARIA en el PC.

## Correo

ARIA puede **enviar** correo con [Resend](https://resend.com) (free tier: 3.000/mes, 100/día):

```bash
npx wrangler secret put RESEND_API_KEY
npx wrangler secret put EMAIL_ALLOWED_TO     # OBLIGATORIA: p. ej. "tu@correo.com"
# opcional:
npx wrangler secret put EMAIL_FROM          # p. ej. "ARIA <aria@tudominio.com>"
```

Sin `EMAIL_ALLOWED_TO` (o con una lista vacía) `send_email` devuelve un error claro y **no envía nada**; la comparación de destinatarios no distingue mayúsculas/minúsculas. Cada envío pide confirmación humana en el navegador antes de ejecutarse.

Sin dominio propio puedes probar ya: Resend permite enviar desde `onboarding@resend.dev` **solo al correo de tu cuenta**. Con un dominio verificado (DNS con SPF/DKIM) cambia `EMAIL_FROM` a `ARIA <aria@tudominio.com>`.

**Recibir** correo requiere Cloudflare Email Routing sobre un dominio propio y aún no está implementado (el código de entrada quedaría como un Worker de email). Si consigues un dominio, se puede añadir después con el mismo motor (`generateTextReply`).

> Añade estos secrets también como **GitHub secrets** del repo para que el pipeline los publique en cada deploy.

### Confirmación humana y modo seguro

Las herramientas que escriben o envían (`send_email`, `github_create_pull_request`, `github_apply_patch`, `github_delete_file`, `github_merge_pull_request` y `save_note` cuando sobrescribe una nota existente) **nunca se ejecutan dentro del bucle del modelo**: el servidor devuelve `pending_confirmation` con un token firmado (HMAC-SHA256, un solo uso, 2 minutos) y el navegador muestra un modal con los argumentos exactos. Solo al pulsar **Confirmar** se llama a `POST /api/tools/confirm`, que verifica el token y ejecuta la acción. El token no se envía al modelo. `open_app` conserva además su confirmación propia en el navegador.

Con `ARIA_SAFE_MODE=1` (o `true`/`yes`/`on`) las herramientas de escritura y `open_app` quedan deshabilitadas aunque el modelo las pida: se filtran de los esquemas ofrecidos y `executeToolCall` las bloquea también en servidor. Las herramientas de solo lectura siguen funcionando.

Opcional: `ARIA_CONFIRM_SECRET` para firmar los tokens; si no está, se usa `ARIA_BASIC_AUTH_PASSWORD` (en `next dev` sin ninguna, una clave efímera del proceso).

## Abrir aplicaciones en tu PC (agente local)

Una web no puede lanzar apps de escritorio por sí sola y el Worker de Cloudflare no tiene acceso a tu ordenador. La solución es un pequeño agente que corre en tu máquina:

```bash
# 1. Configura el agente
cp local-agent/.env.example local-agent/.env   # opcional: define ARIA_LOCAL_TOKEN

# 2. Arranca el agente (deja la ventana abierta)
npm run agent
#    Si no definiste ARIA_LOCAL_TOKEN, el token completo queda en
#    local-agent/.aria-local-token (en consola solo se ve enmascarado).

# 3. (Opcional) define la URL del agente en .env.local / secrets de GitHub:
#    NEXT_PUBLIC_ARIA_LOCAL_AGENT=http://127.0.0.1:8787
#    El TOKEN no va aquí: el navegador te lo pide la primera vez que abres una
#    app y lo guarda en su localStorage.
```

El header muestra un indicador verde cuando el agente está conectado. Pide en el chat: *"abre Spotify"*, *"abre VS Code"*, *"abre la carpeta Descargas"*, *"abre la calculadora"*. El agente escucha **solo en `127.0.0.1`** (no en la red) y aplica estas reglas:

- **`Origin` obligatorio y fail-closed**: sin cabecera `Origin`, con un origen mal formado o no permitido responde **403** (también al preflight). Solo acepta `http(s)://localhost`, `http(s)://127.0.0.1`, `https://*.workers.dev` y los orígenes exactos de `ARIA_ALLOWED_ORIGINS` (necesario si sirves la web en un dominio propio).
- **Token obligatorio en `/open` y `/apps`**: exige `X-ARIA-Token` con comparación en tiempo constante; si el agente no tiene token cargado, bloquea todo (fail-closed). `/health` solo indica disponibilidad. Si no defines `ARIA_LOCAL_TOKEN`, el agente genera uno al arrancar en `local-agent/.aria-local-token` (permisos `0600`, ignorado por git); en consola solo se muestra **enmascarado**.
- **Política de destinos**: por defecto solo abre apps de su mapa, rutas existentes **no ejecutables** y URIs de la lista blanca (`http`, `https`, `mailto`, `spotify`, `ms-settings`, `whatsapp`, `tg`, `discord`, `steam`, `vscode`). Nunca abre ejecutables por ruta (`.exe`, `.bat`, `.ps1`, `.lnk`, etc.) ni consolas con argumentos; los argumentos deben ser una URL `http(s)` o una ruta existente no ejecutable, sin caracteres de inyección (`&`, `|`, `<`, `>`, `^`, `%`, `"`, backticks ni saltos de línea). Cada llamada a `open_app` pide confirmación en el navegador con la app y los argumentos exactos, y con `ARIA_SAFE_MODE=1` queda bloqueada en el servidor. Con `ARIA_ALLOW_ANY=1` se permiten comandos sueltos, pero se mantienen todas las demás reglas.

> El token del agente **nunca** se compila dentro de la web (nada de `NEXT_PUBLIC_*`): si lo pide, el navegador te muestra un diálogo y lo guarda en `localStorage`. Así la versión desplegada también funciona, sin recompilar y sin exponer el secreto a quien abra la app.
>
> **No expongas el agente fuera de tu PC**: no publiques el puerto 8787 con túneles, reenvío de puertos ni lo escuches en `0.0.0.0`. No subas `local-agent/.env` ni `.aria-local-token` al repo (ambos están en `.gitignore`). Si sospechas que el token se filtró, bórralo o define otro `ARIA_LOCAL_TOKEN` y vuelve a pegarlo en la app.

## Despliegue (Cloudflare Workers)

La BD vive en Neon (serverless); la app se despliega como Worker con `@opennextjs/cloudflare` (GitHub Actions → `.github/workflows/deploy.yml`).

1. **Neon**: crea el proyecto, copia las dos conexiones (pooled `DATABASE_URL` + directa `DATABASE_URL_UNPOOLED`).
2. **Cloudflare**: el Worker se llama `ai-assistant`; expone el binding `AI` (Workers AI) para los embeddings.
3. **Secrets de Cloudflare** (se ponen solos en el pipeline): `DATABASE_URL`, `GROQ_API_KEY` y `ARIA_BASIC_AUTH_PASSWORD`. Opcional: `FIRECRAWL_API_KEY`.
4. **GitHub secrets** del repo: `DATABASE_URL`, `DATABASE_URL_UNPOOLED`, `GROQ_API_KEY`, `ARIA_BASIC_AUTH_PASSWORD`, `CLOUDFLARE_API_TOKEN` y `CLOUDFLARE_ACCOUNT_ID`. Opcionales: `FIRECRAWL_API_KEY`, `ARIA_GITHUB_TOKEN` y `GITHUB_WRITE_ENABLED`.
5. **Acceso**: define el secret `ARIA_BASIC_AUTH_PASSWORD` (mínimo 12 caracteres). Sin él el deploy aborta para no publicar la app sin protección; si faltara en el Worker, este responde 503.

El pipeline: `prisma migrate deploy` (Neon) → `npm run build:worker` → `wrangler deploy` → `wrangler secret put` de los secrets configurados.

`build:worker` ya no necesita `--dangerouslyUseUnsupportedNextVersion`: OpenNext 1.21.2 admite Next 16.5.3. Next 16 usa webpack de forma explícita (`next build --webpack` / `next dev --webpack`): `next.config.js` externaliza el WASM **solo** en `build:worker` y usa un loader en Node; `npm run lint` invoca directamente la CLI de ESLint 9 con `eslint.config.mjs`. React sigue en 18 (Next 16 lo admite con aviso de deprecación para Next 17).

Pruebas locales del mismo entorno: `npm run preview` (Worker en workerd).

## Estructura

```
.
├── app/
│   ├── api/
│   │   ├── chat/route.ts            # Chat con Groq/Workers AI (streaming + memoria)
│   │   ├── conversations/           # CRUD de conversaciones
│   │   ├── memory/                  # CRUD + búsqueda semántica + consolidación de memoria
│   │   ├── notes/                   # CRUD de la "Carpeta ARIA" (notas en la nube)
│   │   ├── github/repos/route.ts    # Repos de GitHub configurados (solo lectura)
│   │   └── vault/index/route.ts     # Indexar vault (solo local)
│   ├── components/                  # UI components (incl. MemoryInspector.tsx, GithubRepos.tsx, NotesPanel.tsx)
│   ├── hooks/useTTS.ts              # Hook de TTS
│   ├── lib/
│   │   ├── basic-auth.ts           # Basic Auth del Worker (SHA-256, tiempo constante, 401/429/503)
│   │   ├── prisma.ts               # Cliente Prisma (adapter Neon)
│   │   ├── background.ts           # ctx.waitUntil() para tareas tras responder
│   │   ├── aria-core.ts            # Núcleo compartido: prompt + memoria + contexto
│   │   ├── aria-reply.ts           # Respuesta sin streaming (correo)
│   │   ├── email.ts                # Envío de correo (Resend)
│   │   ├── local-agent.ts          # Cliente del agente local (abrir apps)
│   │   ├── github.ts               # GitHub solo lectura (repos, archivos, issues)
│   │   ├── chat-client.ts          # Cliente de chat con auto-cambio de modelo
│   │   ├── llm-embed.ts            # Embeddings bge-m3 (Workers AI bind/REST)
│   │   ├── providers.ts            # Registro de proveedores (Groq / Workers AI)
│   │   ├── workers-ai.ts           # Workers AI (Mistral en reserva) vía binding AI (SSE normalizado)
│   │   ├── embeddings.ts           # Reindex + búsqueda coseno pgvector (vault)
│   │   ├── memory.ts               # Memoria long-term + working memory + consolidación
│   │   ├── memory-extract.ts       # Extracción de memorias (Groq + heurístico)
│   │   ├── vault-index.ts          # Índice de archivos del vault (TF-IDF fallback)
│   │   ├── notes.ts                # "Carpeta ARIA": notas en la nube (SQL directo)
│   │   ├── zip.ts                  # Exportar notas a .zip (sin dependencias)
│   │   └── store.ts                # API helpers
│   ├── types/index.ts              # Types + modelos disponibles
│   ├── globals.css                 # Estilos globales
│   ├── layout.tsx                  # Layout raíz
│   ├── manifest.ts                 # Manifest PWA (instalable en móvil)
│   └── page.tsx                    # Página principal
├── .github/                        # CI, deploy y builds móviles/escritorio
├── local-agent/                    # Agente local que abre apps en tu PC
│   ├── aria-local-agent.mjs        # Servidor HTTP en 127.0.0.1:8787
│   └── .env.example                # Configuración del agente
├── mobile/                         # App Flutter (Android/Windows)
├── prisma/
│   ├── schema.prisma               # Schema de datos
│   └── migrations/                 # Migraciones SQL
├── scripts/
│   ├── ci/                         # next-wasm.cjs, patch-opennext-wasm.mjs
│   ├── db/                         # reindex, smoke tests, docs-to-vault, test-migrate
│   ├── dev/                        # setup, hooks WASM, adapter pg, measure-tokens, icons
│   └── training/                   # pilotos, datasets LoRA/testgen y utilidades
├── tests/                          # unit/ e integration/ (Vitest)
├── training/                       # Cuadernos y guía de entrenamiento
├── .env.example                    # Lista canónica de variables (alineada con .dev.vars.example)
├── instrumentation.ts              # adapter pg solo en next dev (Node)
├── worker-entry.mjs                # Entrada del Worker: Basic Auth + rate limit de fallos + OpenNext
├── wrangler.jsonc                  # Config del Worker (run_worker_first: true)
├── open-next.config.ts             # Config de OpenNext
├── security-headers.cjs            # Cabeceras de seguridad y CSP compartidas
├── .env.local                      # Variables de la app (ignorado por git)
├── .env                            # Variables del CLI de Prisma (ignorado por git)
└── next.config.js
```
