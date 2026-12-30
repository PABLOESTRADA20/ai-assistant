import { GROQ, type Provider } from '@/app/lib/providers'
import type { MemoryUpdate } from '@/app/lib/memory'
import { markGroqQuota, nextMidnightUtc, parseResetWindow, untilFromError } from '@/app/lib/quota'
import {
  estimateMessagesTokens,
  estimateToolDefinitionsTokens,
  fitOutputTokens,
  GROQ_FREE_TPM,
  trimMessagesToBudget,
} from '@/app/lib/tokens'
import { sliceWindow, stubToolResult } from '@/app/lib/truncate'
import {
  isMarkdownNotePath,
  isPathInside,
  normalizeVaultRelativePath,
} from '@/app/lib/vault-path'
import {
  isMemoryCategory,
  isMemoryType,
  MEMORY_CATEGORY_ERROR,
  MEMORY_CONTENT_MAX,
  MEMORY_TYPE_ERROR,
  memorySnapshot,
  normalizeMemoryTags,
  parseMemoryPatch,
} from '@/app/lib/memory-meta'
import {
  createConfirmationToken,
  describeToolCall,
  isAlwaysConfirmTool,
  isBlockedInSafeMode,
  safeModeMessage,
} from '@/app/lib/tool-confirmation'
import { auditToolCall, statusFromToolResult } from '@/app/lib/tool-audit'
import { AUDIT_FOCUSES, normalizeAuditFocus } from '@/app/lib/repo-audit'

const GROQ_API = GROQ.apiUrl!

/** Modelo de un body de chat completions, '' si no lo trae. */
function bodyModel(body: unknown): string {
  if (body && typeof body === 'object' && 'model' in body) {
    const model = (body as { model?: unknown }).model
    if (typeof model === 'string') return model
  }
  return ''
}

/**
 * `fetch` a Groq reintentando ante rate limits (HTTP 429).
 *
 * El free tier es aggressive con TPM: un tool call + el stream de respuesta +
 * la extraccion de memoria pueden cruzarse en el mismo minuto y disparar
 * `rate_limit_exceeded` ("Limit 8000, Used 5936, Requested 2343"), que ademas
 * indica cuantos segundos esperar. Sin este retry, un 429 en el tool call
 * degradaba toda la respuesta a "simple mode" y ese a su vez podia recibir
 * otro 429, dejando al usuario sin respuesta alguna.
 *
 * Respeta el `retry-after` / "Please try again in Xs" que manda Groq y solo
 * reintenta 429 y 5xx: cualquier otro 4xx se propaga de inmediato.
 *
 * Excepcion: `tool_use_failed` (HTTP 400), que tambien se reintenta. Ocurre cuando
 * el modelo genera argumentos que no cumplen el schema del tool y Groq rechaza el
 * request COMPLETO. Medido con gpt-oss-120b: emitio `{"cursor": 0, "id": 4}` para
 * `web_search` (no declaredo ni `cursor` ni `id`), y el error tumbaba todo el
 * tool-calling al "simple mode", que respondia de memoria sin buscar nada. Es
 * estocastico, no deterministico: el mismo prompt y el mismo SYSTEM_PROMPT dieron
 * 16/16 tool calls validos, asi que la respuesta correcta es reintentar (la
 * generacion siguiente difiere) y no cambiar prompts ni schemas.
 */
export async function groqFetch(
  apiKey: string,
  body: unknown,
  maxRetries = 3,
  provider: Provider = GROQ
): Promise<Response> {
  const MAX_BACKOFF_MS = 12_000
  const apiUrl = provider.apiUrl ?? GROQ_API

  let lastResponse: Response | null = null
  let lastError: unknown = null

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    let res: Response
    try {
      res = await fetch(apiUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          // Si un proveedor no necesita clave, no se manda `Authorization`.
          ...(apiKey ? { 'Authorization': `Bearer ${apiKey}` } : {}),
          ...(provider.headers ?? {}),
        },
        body: JSON.stringify(body),
      })
    } catch (err) {
      lastError = err
      if (attempt === maxRetries) throw err
      await new Promise((r) => setTimeout(r, Math.min(1000 * 2 ** attempt, MAX_BACKOFF_MS)))
      continue
    }

    if (res.ok) {
      /**
       * Cuota diaria agotada ANTES del primer 429.
       *
       * `x-ratelimit-remaining-requests` de Groq siempre es RPD (peticiones
       * por día, se reinicia a medianoche UTC) y `x-ratelimit-reset-requests`
       * dice cuánto falta (`2m59.56s`, `23h59m59s`). Si llega a 0, el
       * siguiente request va a fallar igual: se deja constancia ahora para que
       * la ruta de chat salte directo al modo reserva sin gastar el intento.
       */
      if (provider.id === 'groq') {
        const remaining = res.headers.get('x-ratelimit-remaining-requests')
        const model = bodyModel(body)
        if (model && remaining !== null && Number(remaining) <= 0) {
          const until =
            parseResetWindow(res.headers.get('x-ratelimit-reset-requests')) ??
            nextMidnightUtc().toISOString()
          void markGroqQuota(model, until)
        }
      }
      return res
    }

    // Consumir el body para no dejar el stream colgado antes de reintentar.
    const errText = await res.text()
    lastResponse = res

    const toolUseFailed = errText.includes('"tool_use_failed"')

    /**
     * Cuota diaria agotada: no se reintenta, se propaga.
     *
     * El 429 del free tier tiene dos causas distintas y solo una se puede reintentar:
     * TPM (8.000 por minuto) se recupera en segundos, TPD (200.000 por dia) no se
     * recupera hasta el dia siguiente. Groq lo dice en el mensaje, y reintentar contra
     * el TPD es gastar 3 reintentos y hasta 12 s de backoff para recibir el mismo
     * error. Medido en produccion: 62 s hasta devolver el error al usuario.
     */
    const dailyExhausted = /tokens per day|TPD|free-models-per-day|per day|daily limit|neurons/i.test(errText)
    if (dailyExhausted) {
      // Se registra el hasta-cuándo en la base: el próximo request de chat no
      // tendrá que pagarlo para saberlo (ver app/lib/quota.ts). Solo aplica a
      // Groq: los demás proveedores no comparten este límite ni este código.
      if (provider.id === 'groq') {
        const model = bodyModel(body)
        if (model) void markGroqQuota(model, untilFromError(errText))
      }
      throw new Error(`${provider.label} API error: ${errText}`)
    }

    const retryable = res.status === 429 || res.status >= 500 || toolUseFailed
    if (!retryable || attempt === maxRetries) {
      throw new Error(`${provider.label} API error: ${errText}`)
    }

    const headerHint = Number(res.headers.get('retry-after'))
    const bodyHint = /try again in ([\d.]+)s/i.exec(errText)
    const hintMs = Number.isFinite(headerHint) && headerHint > 0
      ? headerHint * 1000
      : bodyHint
        ? Math.ceil(Number(bodyHint[1]) * 1000)
        : 0

    // Un `tool_use_failed` no es un rate limit: no hay que esperar, basta con
    // regenerar. Solo un backoff minimo para no clavarle la cuota de TPM.
    const backoff = toolUseFailed
      ? 300
      : Math.min(Math.max(hintMs + 500, 1000 * 2 ** attempt), MAX_BACKOFF_MS)

    console.warn(
      `${provider.label} ${res.status}${toolUseFailed ? ' tool_use_failed' : ''}, reintento ${attempt + 1}/${maxRetries} en ${backoff}ms (${errText.slice(0, 120)})`
    )
    await new Promise((r) => setTimeout(r, backoff))
  }

  // Solo se llega aqui por error de red en el ultimo intento.
  if (lastResponse) throw new Error(`${provider.label} API error ${lastResponse.status}`)
  throw lastError instanceof Error ? lastError : new Error(`${provider.label} API error`)
}

export interface ToolCall {
  id: string
  type: 'function'
  function: {
    name: string
    arguments: string
  }
}

export const TOOL_DEFINITIONS = [
  {
    type: 'function' as const,
    function: {
      name: 'web_search',
      description:
        'Search reference sources on the internet for current information, facts, dates, ' +
        'documentation and technical discussion. Covers official release versions ' +
        '(endoflife.date), Wikipedia, Stack Overflow, Hacker News and MDN web docs. ' +
        'Free, no API key. Not suitable for breaking news or for any page that requires ' +
        'a live index of the whole web. If the results do not contain the answer, say so ' +
        'instead of guessing.',
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string', description: 'The search query' },
        },
        required: ['query'],
      },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'search_vault',
      description: 'Search notes in the Obsidian vault (Cerebro tt) by filename or content',
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string', description: 'Search term to match against filenames or content' },
        },
        required: ['query'],
      },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'read_note',
      description: 'Read the content of a note from the Obsidian vault (long notes are windowed; continue with offset)',
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string', description: 'Relative path from vault root, e.g. "06-Programacion/TypeScript.md"' },
          offset: { type: 'integer', description: 'Optional character offset to continue a long note (use next_offset from the previous call)' },
        },
        required: ['path'],
      },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'save_note',
      description: 'Save a new note or overwrite an existing note in the Obsidian vault',
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string', description: 'Relative path from vault root, e.g. "07-IA-y-Automatizacion/Nueva-Nota.md"' },
          content: { type: 'string', description: 'Full markdown content of the note' },
        },
        required: ['path', 'content'],
      },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'calculate',
      description: 'Evaluate a mathematical expression and return the result. Supports arithmetic, parentheses, and + - * / %. Safe and deterministic (no code execution).',
      parameters: {
        type: 'object',
        properties: {
          expression: { type: 'string', description: 'The mathematical expression to evaluate, e.g. "(12 + 4) * 3 / 2"' },
        },
        required: ['expression'],
      },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'get_time',
      description: 'Get the current date, time, and timezone of the machine',
      parameters: {
        type: 'object',
        properties: {},
      },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'get_weather',
      description: 'Get current weather for a city or coordinates (uses free Open-Meteo API, no key required)',
      parameters: {
        type: 'object',
        properties: {
          location: { type: 'string', description: 'City name, e.g. "Madrid" or "Buenos Aires"' },
        },
        required: ['location'],
      },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'semantic_search_vault',
      description: 'Search notes in the Obsidian vault ranked by semantic relevance using embeddings (cosine similarity), better than exact keyword search',
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string', description: 'Natural language phrase or concept to find in notes' },
        },
        required: ['query'],
      },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'recall_memory',
      description: 'Recall what ARIA knows about the user (preferences, habits, facts, past events) that relates to the current question',
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string', description: 'Topic or question to recall memories about, e.g. "editor de código" o "proyectos recientes"' },
          limit: { type: 'integer', description: 'How many memories to return, 1-10 (default 5)' },
        },
        required: ['query'],
      },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'save_memory',
      description:
        'Save a durable fact, preference, habit or important event about the user to long-term memory. ' +
        'Use it when the user explicitly asks to remember, save or note something down, or when a stable ' +
        'personal fact clearly deserves to be remembered. Do not use it for transient commands or for ' +
        'documents (use save_cloud_note for notes).',
      parameters: {
        type: 'object',
        properties: {
          content: {
            type: 'string',
            description:
              'The fact to remember, in the user\'s language and ideally in third person ' +
              '("al usuario le gusta..."). Max 4000 characters.',
          },
          type: {
            type: 'string',
            enum: ['long_term', 'episodic', 'factual', 'procedural', 'semantic'],
            description: 'Memory type; long_term for stable preferences and facts.',
          },
          category: {
            type: 'string',
            enum: ['preference', 'knowledge', 'event', 'skill', 'fact'],
            description: 'Memory category; preference for likes/dislikes, fact for personal data.',
          },
          importance: {
            type: 'number',
            description: 'How important it is, 0..1. Explicit preferences ~0.9, facts/habits ~0.7.',
          },
          tags: {
            type: 'array',
            items: { type: 'string' },
            description: 'Optional short tags (max 8).',
          },
        },
        required: ['content'],
      },
    },
  },
  {
    type: 'function' as const,
    function: {
      /**
       * `open_app` no se ejecuta en el servidor: Cloudflare no puede alcanzar el
       * PC del usuario. El servidor solo deja constancia de la intención y el
       * navegador, al ver este tool_call, llama al agente local en 127.0.0.1.
       */
      name: 'open_app',
      description:
        'Open an application, program, file, folder or link on the user\'s OWN computer. ' +
        'Only works in the ARIA web app and only while the local companion agent is ' +
        'running on that machine. Use natural names ("Spotify", "Visual Studio Code", ' +
        '"Bloc de notas", "Calculadora") or a URI scheme ("spotify:", "ms-settings:"). ' +
        'It cannot launch apps on the server or on a remote machine.',
      parameters: {
        type: 'object',
        properties: {
          app: {
            type: 'string',
            description: 'App name, executable, file path or URI, e.g. "spotify", "notepad", "ms-settings:"',
          },
          args: {
            type: 'string',
            description: 'Optional argument passed to the app: a file/folder path or a URL to open with it.',
          },
        },
        required: ['app'],
      },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'send_email',
      description:
        'Send an email on behalf of the user. Provide the recipient address, a subject and the ' +
        'body as plain text. The user must have configured email sending (RESEND_API_KEY and ' +
        'EMAIL_ALLOWED_TO). The app always asks the user to confirm the exact email before sending.',
      parameters: {
        type: 'object',
        properties: {
          to: { type: 'string', description: 'Recipient email address, or several separated by commas' },
          subject: { type: 'string', description: 'Subject line' },
          body: { type: 'string', description: 'Plain-text body of the email' },
        },
        required: ['to', 'subject', 'body'],
      },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'github_repo_overview',
      description:
        'Get a read-only overview of a GitHub repository: description, language, stars, ' +
        'open issues count, top-level files and the README. This is the best first step ' +
        'when the user asks you to review a repo or suggest fixes. Read-only, never writes.',
      parameters: {
        type: 'object',
        properties: {
          repo: { type: 'string', description: 'Repository as "owner/repo" or its GitHub URL' },
        },
        required: ['repo'],
      },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'github_repo_audit',
      description:
        'Get a compact READ-ONLY audit package for a GitHub or GitLab repository in ONE call: ' +
        'filtered file tree, detected signals (README, tests, CI, Docker, linter, license) and ' +
        'excerpts of up to 3 manifests. Call this FIRST when the user asks for improvement ideas, ' +
        'an audit or a review, then verify specific files/lines with github_read_file and cite ' +
        'evidence for every claim. Never writes.',
      parameters: {
        type: 'object',
        properties: {
          repo: { type: 'string', description: 'Repository as "owner/repo", "gitlab:grupo/proyecto" or URL' },
          focus: {
            type: 'string',
            enum: [...AUDIT_FOCUSES],
            description: 'Optional focus of the review (default general)',
          },
          ref: { type: 'string', description: 'Optional branch, tag or commit SHA (default branch if omitted)' },
        },
        required: ['repo'],
      },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'github_list_files',
      description:
        'List files and folders of a GitHub repository (read-only). Optionally restrict to a ' +
        'path prefix to explore a subdirectory. Use it to locate the files worth reading.',
      parameters: {
        type: 'object',
        properties: {
          repo: { type: 'string', description: 'Repository as "owner/repo" or its GitHub URL' },
          path: { type: 'string', description: 'Optional folder prefix, e.g. "src/components"' },
          ref: { type: 'string', description: 'Optional branch, tag or commit SHA (default branch if omitted)' },
        },
        required: ['repo'],
      },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'github_read_file',
      description:
        'Read the text content of a file in a GitHub repository (read-only), windowed to a ' +
        'maximum per call; continue with offset. Use it after github_list_files to inspect the ' +
        'code you are asked to review or fix.',
      parameters: {
        type: 'object',
        properties: {
          repo: { type: 'string', description: 'Repository as "owner/repo" or its GitHub URL' },
          path: { type: 'string', description: 'File path inside the repo, e.g. "src/index.ts"' },
          ref: { type: 'string', description: 'Optional branch, tag or commit SHA' },
          offset: { type: 'integer', description: 'Optional character offset to continue a long file (use next_offset from the previous call)' },
          start_line: { type: 'integer', description: 'Optional 1-based first line to read (returns numbered lines). Overrides offset.' },
          end_line: { type: 'integer', description: 'Optional 1-based last line to read, inclusive. With start_line, read a line range.' },
        },
        required: ['repo', 'path'],
      },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'github_list_issues',
      description:
        'List issues of a GitHub repository (read-only), newest first. Useful to propose fixes ' +
        'or a plan for known bugs. Pull requests are excluded.',
      parameters: {
        type: 'object',
        properties: {
          repo: { type: 'string', description: 'Repository as "owner/repo" or its GitHub URL' },
          state: { type: 'string', description: 'open, closed or all (default open)' },
        },
        required: ['repo'],
      },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'github_create_pull_request',
      description:
        'Create a SAFE proposed change in a GitHub repository: it creates a new aria/* branch, ' +
        'writes up to 5 text files there, and opens a pull request for human review. It never ' +
        'writes to the default branch, never merges, never deletes files, and cannot edit ' +
        '.github/workflows. Use ONLY when the user explicitly asks to implement or modify code, ' +
        'and only after reading the relevant files. Requires GITHUB_WRITE_ENABLED=true and a ' +
        'fine-grained token with Contents: write and Pull requests: write.',
      parameters: {
        type: 'object',
        properties: {
          repo: { type: 'string', description: 'Repository as "owner/repo" or its GitHub URL' },
          title: { type: 'string', description: 'Short pull request title' },
          body: { type: 'string', description: 'Pull request explanation, tests and risks' },
          branch: { type: 'string', description: 'Optional branch name: with "/" it is used verbatim (validated); otherwise a short label and aria/<label>-<id> is created' },
          changes: {
            type: 'array',
            minItems: 1,
            maxItems: 5,
            items: {
              type: 'object',
              properties: {
                path: { type: 'string', description: 'Repository-relative file path' },
                content: { type: 'string', description: 'Complete new text content for the file' },
              },
              required: ['path', 'content'],
            },
          },
        },
        required: ['repo', 'title', 'changes'],
      },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'github_apply_patch',
      description:
        'Edit existing files in a GitHub repository with small, precise patches instead of ' +
        'rewriting whole files. Each patch is {path, search, replace}: "search" must be the ' +
        'EXACT literal block (copy it verbatim from github_read_file, including indentation) ' +
        'and must appear exactly once in the file; "replace" is the new text. Provide "baseSha" ' +
        'from the file you read so a concurrent change aborts the patch. By default it creates ' +
        'a new aria/* branch and a pull request; pass "branch" (an existing branch; any safe ' +
        'name, never the default branch) to commit a fix onto an open pull request. It never ' +
        'writes to the default branch, never merges, never deletes files, cannot edit ' +
        '.github/workflows, and rejects patches that ' +
        'delete too much. Automatic fixes on the same branch are limited to 2; after that the ' +
        'patch is refused and human review is required. Requires GITHUB_WRITE_ENABLED=true and a ' +
        'fine-grained token with Contents: write and Pull requests: write. Use it (not ' +
        'github_create_pull_request) for any change to an existing file.',
      parameters: {
        type: 'object',
        properties: {
          repo: { type: 'string', description: 'Repository as "owner/repo" or its GitHub URL' },
          title: { type: 'string', description: 'Short pull request title (used for a new branch/PR)' },
          body: { type: 'string', description: 'Pull request explanation, tests and risks' },
          branch: {
            type: 'string',
            description:
              'Optional existing branch to commit the patch to (to fix an open PR; any safe ' +
              'name, never the default branch). Omit to create a new aria/* branch and pull request.',
          },
          patches: {
            type: 'array',
            minItems: 1,
            maxItems: 20,
            items: {
              type: 'object',
              properties: {
                path: { type: 'string', description: 'Repository-relative path of an EXISTING file' },
                search: { type: 'string', description: 'Exact literal block to find (must match exactly once)' },
                replace: { type: 'string', description: 'Replacement text for the matched block' },
                baseSha: { type: 'string', description: 'Optional blob sha from github_read_file; aborts if the file changed' },
              },
              required: ['path', 'search', 'replace'],
            },
          },
        },
        required: ['repo', 'title', 'patches'],
      },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'github_get_check_runs',
      description:
        'Read-only: check the CI status of a pull request or branch (GitHub Actions check runs ' +
        'plus legacy commit statuses) for its latest commit. Returns an aggregate state ' +
        '(success, failure, pending or none), per-check counts, the SHA checked, and for ' +
        'failures the check output and annotations (file, line, message). It cannot read the ' +
        'full Actions log (that is a ZIP behind the API), so when there is no detail it says ' +
        'so instead of guessing. Call it after opening or patching a pull request, and never ' +
        'tell the user a change is ready while the state is pending or failure. If it fails, ' +
        'fix it on the same branch with github_apply_patch (at most two corrections per PR).',
      parameters: {
        type: 'object',
        properties: {
          repo: { type: 'string', description: 'Repository as "owner/repo" or its GitHub URL' },
          pr: { type: 'integer', description: 'Pull request number (preferred)' },
          branch: { type: 'string', description: 'Branch name, e.g. the aria/* branch, if you do not have the PR number' },
        },
        required: ['repo'],
      },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'github_delete_file',
      description:
        'Delete files in a GitHub repository through a SAFE change: it creates a branch ' +
        '(default aria/*) or uses an existing one, removes the given files there, and opens a ' +
        'pull request for review. It never writes to the default branch, never merges, and ' +
        'cannot delete folders or .github/workflows. Use ONLY when the user explicitly asks to ' +
        'delete files, and only after listing/reading them. Requires GITHUB_WRITE_ENABLED=true ' +
        'and a fine-grained token with Contents: write and Pull requests: write.',
      parameters: {
        type: 'object',
        properties: {
          repo: { type: 'string', description: 'Repository as "owner/repo" or its GitHub URL' },
          title: { type: 'string', description: 'Short pull request title (used for a new branch/PR)' },
          body: { type: 'string', description: 'Pull request explanation of why the files are removed' },
          branch: {
            type: 'string',
            description:
              'Optional existing branch to commit the deletion to. Omit to create a new branch ' +
              'and pull request.',
          },
          paths: {
            type: 'array',
            minItems: 1,
            maxItems: 10,
            items: { type: 'string', description: 'Repository-relative path of an EXISTING file' },
          },
        },
        required: ['repo', 'title', 'paths'],
      },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'github_merge_pull_request',
      description:
        'Merge (fuse) an open pull request into the base branch, but ONLY if its CI checks ' +
        'passed. It re-reads the checks first and refuses while they fail or are pending; when ' +
        'the repository has no checks configured it merges and says so. Requires ' +
        'GITHUB_WRITE_ENABLED=true AND GITHUB_AUTO_MERGE=true. Call it only when the user asks ' +
        'to merge or land the change, and only after github_get_check_runs reports success.',
      parameters: {
        type: 'object',
        properties: {
          repo: { type: 'string', description: 'Repository as "owner/repo" or its GitHub URL' },
          pr: { type: 'integer', description: 'Pull request number (preferred)' },
          branch: { type: 'string', description: 'Pull request head branch, if you do not have the PR number' },
          method: {
            type: 'string',
            enum: ['squash', 'merge', 'rebase'],
            description: 'Merge method (default squash; falls back to an allowed one)',
          },
        },
        required: ['repo'],
      },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'search_code',
      description:
        "Semantic search over the user's own project, which is indexed locally as " +
        'function/class/file chunks (built by `npm run db:index-code`). It combines ' +
        'vector similarity with exact identifier matching and returns path, line range, ' +
        'symbol and the code itself, so you can locate WHERE something lives without ' +
        'reading files one by one. Use it first to jump to the right place, then ' +
        'github_read_file for exact bytes around it. It only searches what is indexed; ' +
        'an empty result means the index is missing or stale, not that the code does not exist.',
      parameters: {
        type: 'object',
        properties: {
          query: {
            type: 'string',
            description:
              'What you need: a symbol, an identifier, or what you want to understand, ' +
              'e.g. "where is the tool loop bounded" or "applyPatch"',
          },
          repo: {
            type: 'string',
            description: 'Optional "owner/repo" label to filter; omit to search everything indexed',
          },
          limit: { type: 'integer', description: 'How many results, 1-10 (default 6)' },
        },
        required: ['query'],
      },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'save_cloud_note',
      description:
        "Save or update a note in the user's cloud ARIA folder (a persistent notes store, " +
        'available from phone and PC and exportable to Obsidian). Use it when the user asks you ' +
        'to remember, save, write down or keep information for later. If a note with the same ' +
        'title already exists it is updated instead of duplicated. This is persistent storage, ' +
        'unlike conversation memory.',
      parameters: {
        type: 'object',
        properties: {
          title: { type: 'string', description: 'Short, descriptive title used as the note name' },
          content: { type: 'string', description: 'Full note content in Markdown' },
          tags: {
            type: 'array',
            items: { type: 'string' },
            description: 'Optional short tags',
          },
        },
        required: ['title', 'content'],
      },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'list_cloud_notes',
      description:
        "List the notes in the user's cloud ARIA folder (titles, dates and a short preview). " +
        'Use it when the user asks what is saved, or before reading a note.',
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string', description: 'Optional text to filter by title or content' },
        },
        required: [],
      },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'read_cloud_note',
      description:
        "Read the content of a note in the user's cloud ARIA folder, by title (a partial " +
        'match is fine) or by id. Long notes are windowed; continue with offset.',
      parameters: {
        type: 'object',
        properties: {
          title: { type: 'string', description: 'Note title or id' },
          offset: { type: 'integer', description: 'Optional character offset to continue a long note (use next_offset from the previous call)' },
        },
        required: ['title'],
      },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'update_memory',
      description:
        'Edit an existing memory of the user, by id (get the id with recall_memory first). Use it only ' +
        'when the user asks to correct or update something you had memorized. To forget or archive a ' +
        'memory, use forget_memory instead. Every change is audited and can be undone with revert_change.',
      parameters: {
        type: 'object',
        properties: {
          id: { type: 'string', description: 'Memory id (uuid), obtained from recall_memory' },
          content: { type: 'string', description: 'New memory text (max 4000 characters)' },
          importance: { type: 'number', description: 'How important it is, 0..1' },
          category: { type: 'string', description: 'New category' },
          type: { type: 'string', description: 'New memory type' },
          tags: { type: 'array', items: { type: 'string' }, description: 'Replacement tags' },
        },
        required: ['id'],
      },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'forget_memory',
      description:
        'Archive a memory the user asks to forget, by id (get the id with recall_memory first). ' +
        'Archiving hides it from semantic recall but does not hard-delete it; the change is audited ' +
        'and can be undone with revert_change. Use update_memory for corrections instead.',
      parameters: {
        type: 'object',
        properties: {
          id: { type: 'string', description: 'Memory id (uuid), obtained from recall_memory' },
        },
        required: ['id'],
      },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'update_cloud_note',
      description:
        "Edit an existing note in the user's cloud ARIA folder, by id (get the id with list_cloud_notes " +
        'or read_cloud_note). Use it to fix or extend a saved note instead of saving it again. Every ' +
        'change is audited and can be undone with revert_change.',
      parameters: {
        type: 'object',
        properties: {
          id: { type: 'string', description: 'Note id (uuid), obtained from list_cloud_notes or read_cloud_note' },
          title: { type: 'string', description: 'New title (max 200 characters)' },
          content: { type: 'string', description: 'New full note content in Markdown' },
          tags: { type: 'array', items: { type: 'string' }, description: 'Replacement tags' },
          pinned: { type: 'boolean', description: 'Pin or unpin the note' },
        },
        required: ['id'],
      },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'revert_change',
      description:
        'Undo a previous data change made by ARIA on a memory or a cloud note, restoring its previous ' +
        'value. Pass changeId (returned by update_memory / forget_memory / update_cloud_note), or entity ' +
        '+ entityId to undo the latest change on that item.',
      parameters: {
        type: 'object',
        properties: {
          changeId: { type: 'string', description: 'Change id returned by a previous update_* call' },
          entity: { type: 'string', enum: ['memory', 'note'], description: 'Which kind of item to undo the latest change of' },
          entityId: { type: 'string', description: 'Id of the memory or note (used with entity)' },
        },
        required: [],
      },
    },
  },
]

export interface ExecuteToolOptions {
  /**
   * Solo debe pasarse `true` después de verificar la confirmación humana
   * (ruta `/api/tools/confirm`). El bucle del modelo nunca lo pasa.
   */
  confirmed?: boolean
  /** Id de conversación para la auditoría ligera de herramientas sensibles. */
  conversationId?: string | null
  /** Id de petición para correlacionar logs (opcional). */
  requestId?: string
}

/** ¿Existe ya la nota que `save_note` va a escribir? (para pedir confirmación al sobrescribir). */
async function noteExistsForOverwrite(notePath: unknown): Promise<boolean> {
  const vaultPath = process.env.VAULT_PATH
  if (!vaultPath || typeof notePath !== 'string') return false
  try {
    const resolved = await resolveVaultNotePath(vaultPath, notePath)
    if (!resolved.ok || !isMarkdownNotePath(resolved.relativePath)) return false
    const fs = await import('fs')
    return fs.existsSync(resolved.fullPath) && fs.statSync(resolved.fullPath).isFile()
  } catch {
    return false
  }
}

export async function executeToolCall(
  toolCall: ToolCall,
  options: ExecuteToolOptions = {},
): Promise<string> {
  const { name, arguments: argsStr } = toolCall.function
  const args = JSON.parse(argsStr)
  const auditContext = {
    conversationId: options.conversationId,
    requestId: options.requestId,
  }

  // Modo seguro (ARIA_SAFE_MODE=1): bloquea escrituras y open_app aunque el
  // modelo las pida o se llamen directamente.
  if (isBlockedInSafeMode(name)) {
    auditToolCall(name, 'blocked_safe_mode', auditContext)
    return JSON.stringify({ error: safeModeMessage(name) })
  }

  // Confirmación humana obligatoria en herramientas sensibles. Sin
  // `confirmed` (siempre, salvo la ruta de confirmación verificada) no se
  // ejecuta nada: se devuelve un pendiente con token firmado para la UI.
  const needsConfirmation =
    isAlwaysConfirmTool(name) ||
    (name === 'save_note' && (await noteExistsForOverwrite(args?.path)))
  if (needsConfirmation && !options.confirmed) {
    const token = await createConfirmationToken(name, args)
    auditToolCall(name, 'pending_confirmation', auditContext)
    return JSON.stringify({
      status: 'pending_confirmation',
      requires_confirmation: true,
      confirmation_token: token,
      tool: name,
      summary: describeToolCall(name, args),
      message:
        'Acción NO ejecutada: requiere la confirmación explícita del usuario en la interfaz. ' +
        'El usuario verá un diálogo para confirmar o cancelar. NO digas que ya se hizo; ' +
        'pídele que revise y confirme la acción en el diálogo.',
    })
  }

  let result: string
  try {
    result = await runTool(name, args)
  } catch (err) {
    auditToolCall(name, 'error', auditContext)
    throw err
  }
  auditToolCall(name, statusFromToolResult(result), auditContext)
  return result
}

async function runTool(name: string, args: any): Promise<string> {
  switch (name) {
    case 'web_search':
      return webSearch(args.query)
    case 'search_vault':
      return searchVault(args.query)
    case 'read_note':
      return readNote(args.path, args.offset)
    case 'save_note':
      return saveNote(args.path, args.content)
    case 'calculate':
      return calculate(args.expression)
    case 'get_time':
      return getTime()
    case 'get_weather':
      return getWeather(args.location)
    case 'semantic_search_vault':
      return semanticSearchVault(args.query)
    case 'recall_memory':
      return recallMemory(args.query, args.limit)
    case 'save_memory':
      return saveMemoryTool(args)
    case 'open_app':
      return openApp(args.app, args.args)
    case 'send_email':
      return sendEmailTool(args.to, args.subject, args.body)
    case 'github_repo_overview':
      return githubRepoOverview(args.repo)
    case 'github_repo_audit':
      return githubRepoAudit(args)
    case 'github_list_files':
      return githubListFiles(args.repo, args.path, args.ref)
    case 'github_read_file':
      return githubReadFile(args.repo, args.path, args.ref, args.offset, args.start_line, args.end_line)
    case 'github_list_issues':
      return githubListIssues(args.repo, args.state)
    case 'github_create_pull_request':
      return githubCreatePullRequest(args)
    case 'github_apply_patch':
      return githubApplyPatch(args)
    case 'github_get_check_runs':
      return githubGetCheckRuns(args.repo, args.pr, args.branch)
    case 'github_delete_file':
      return githubDeleteFile(args)
    case 'github_merge_pull_request':
      return githubMergePullRequest(args)
    case 'search_code':
      return searchCodeTool(args)
    case 'save_cloud_note':
      return saveCloudNote(args.title, args.content, args.tags)
    case 'list_cloud_notes':
      return listCloudNotes(args.query)
    case 'read_cloud_note':
      return readCloudNote(args.title, args.offset)
    case 'update_memory':
      return updateMemoryTool(args)
    case 'forget_memory':
      return forgetMemoryTool(args)
    case 'update_cloud_note':
      return updateCloudNoteTool(args)
    case 'revert_change':
      return revertChangeTool(args)
    default:
      return JSON.stringify({ error: `Unknown tool: ${name}` })
  }
}

/**
 * Delegación al agente local.
 *
 * El Worker corre en el cloud de Cloudflare y no tiene forma de ejecutar nada en
 * el PC del usuario. Lo único que puede hacer es devolver el resultado del tool
 * y dejar que el cliente (que sí ve la lista de tool_calls del stream SSE) llame
 * al agente local en `http://127.0.0.1:8787`. Ver `app/lib/local-agent.ts` y
 * `local-agent/aria-local-agent.mjs`.
 */
async function openApp(app: string, target?: string): Promise<string> {
  if (!app || typeof app !== 'string') {
    return JSON.stringify({ error: 'Aplicación no válida' })
  }
  return JSON.stringify({
    status: 'delegated_to_local_agent',
    app,
    target: target || null,
    note:
      'El navegador del usuario intentará abrirlo ahora con el agente local. ' +
      'Responde que lo estás intentando o abriendo, NUNCA que ya se abrió: el ' +
      'resultado depende de que el agente local esté corriendo en su equipo.',
  })
}

async function sendEmailTool(to: string, subject: string, body: string): Promise<string> {
  if (!to || !body) {
    return JSON.stringify({ error: 'Faltan destinatario o cuerpo del correo' })
  }
  const { sendEmail } = await import('@/app/lib/email')
  const result = await sendEmail({ to, subject: subject || '(sin asunto)', text: body })
  if (!result.ok) return JSON.stringify({ error: result.message })
  return JSON.stringify({ success: true, message: result.message, id: result.id })
}

/* --------------------------- herramientas GitHub/GitLab ------------------------- */

/**
 * Envoltorios de las herramientas de GitHub. Se cargan con import dinámico para
 * no arrastrar Prisma a los caminos que no las usan, igual que el correo.
 * 
 * Enrutan por plataforma vía `app/lib/git.ts` (soporta GitHub y GitLab).
 */
async function githubRepoOverview(repo?: unknown): Promise<string> {
  if (typeof repo !== 'string' || !repo.trim()) {
    return JSON.stringify({ error: 'Falta el repositorio (formato owner/repo, gitlab:grupo/proyecto o URL)' })
  }
  const git = await import('@/app/lib/git')
  return git.gitRepoOverview(repo)
}

async function githubRepoAudit(args: Record<string, unknown>): Promise<string> {
  if (typeof args.repo !== 'string' || !args.repo.trim()) {
    return JSON.stringify({ error: 'Falta el repositorio (formato owner/repo, gitlab:grupo/proyecto o URL)' })
  }
  let focus: ReturnType<typeof normalizeAuditFocus> = null
  if (args.focus !== undefined && args.focus !== null && args.focus !== '') {
    focus = normalizeAuditFocus(args.focus)
    if (!focus) {
      return JSON.stringify({
        error: `Foco de auditoría no reconocido: "${String(args.focus)}". Usa uno de: ${AUDIT_FOCUSES.join(', ')}`,
      })
    }
  }
  const git = await import('@/app/lib/git')
  return git.gitRepoAudit(
    args.repo,
    focus ?? undefined,
    typeof args.ref === 'string' && args.ref.trim() ? args.ref.trim() : undefined,
  )
}

async function githubListFiles(repo?: unknown, prefix?: unknown, ref?: unknown): Promise<string> {
  if (typeof repo !== 'string' || !repo.trim()) {
    return JSON.stringify({ error: 'Falta el repositorio (formato owner/repo, gitlab:grupo/proyecto o URL)' })
  }
  const git = await import('@/app/lib/git')
  return git.gitListFiles(repo, typeof prefix === 'string' ? prefix : '', typeof ref === 'string' ? ref : undefined)
}

async function githubReadFile(
  repo?: unknown,
  filePath?: unknown,
  ref?: unknown,
  offset?: unknown,
  startLine?: unknown,
  endLine?: unknown,
): Promise<string> {
  if (typeof repo !== 'string' || !repo.trim() || typeof filePath !== 'string') {
    return JSON.stringify({ error: 'Faltan el repositorio o la ruta del archivo (acepta owner/repo, gitlab:grupo/proyecto o URL)' })
  }
  const git = await import('@/app/lib/git')
  return git.gitReadFile(repo, filePath, typeof ref === 'string' ? ref : undefined, offset, startLine, endLine)
}

async function githubListIssues(repo?: unknown, state?: unknown): Promise<string> {
  if (typeof repo !== 'string' || !repo.trim()) {
    return JSON.stringify({ error: 'Falta el repositorio (formato owner/repo, gitlab:grupo/proyecto o URL)' })
  }
  const git = await import('@/app/lib/git')
  return git.gitListIssues(repo, typeof state === 'string' ? state : 'open')
}

async function githubCreatePullRequest(args: Record<string, unknown>): Promise<string> {
  if (typeof args.repo !== 'string' || !args.repo.trim()) {
    return JSON.stringify({ error: 'Falta el repositorio (formato owner/repo, gitlab:grupo/proyecto o URL)' })
  }
  if (typeof args.title !== 'string' || !args.title.trim() || !Array.isArray(args.changes)) {
    return JSON.stringify({ error: 'Faltan el título o los archivos del pull/merge request' })
  }
  const git = await import('@/app/lib/git')
  return git.gitCreatePullRequest(args as any)
}

async function githubApplyPatch(args: Record<string, unknown>): Promise<string> {
  if (typeof args.repo !== 'string' || !args.repo.trim()) {
    return JSON.stringify({ error: 'Falta el repositorio (formato owner/repo, gitlab:grupo/proyecto o URL)' })
  }
  if (typeof args.title !== 'string' || !args.title.trim() || !Array.isArray(args.patches)) {
    return JSON.stringify({ error: 'Faltan el título o los parches' })
  }
  const git = await import('@/app/lib/git')
  return git.gitApplyPatch(args as any)
}

async function githubGetCheckRuns(
  repo?: unknown,
  pr?: unknown,
  branch?: unknown,
): Promise<string> {
  if (typeof repo !== 'string' || !repo.trim()) {
    return JSON.stringify({ error: 'Falta el repositorio (formato owner/repo, gitlab:grupo/proyecto o URL)' })
  }
  const git = await import('@/app/lib/git')
  return git.gitGetCheckRuns({ repo, pr, branch } as any)
}

async function githubDeleteFile(args: {
  repo?: unknown
  title?: unknown
  body?: unknown
  branch?: unknown
  paths?: unknown
}): Promise<string> {
  if (typeof args.repo !== 'string' || !args.repo.trim()) {
    return JSON.stringify({ error: 'Falta el repositorio (formato owner/repo, gitlab:grupo/proyecto o URL)' })
  }
  if (typeof args.title !== 'string' || !args.title.trim()) {
    return JSON.stringify({ error: 'Falta el título' })
  }
  if (!Array.isArray(args.paths) || args.paths.length === 0) {
    return JSON.stringify({ error: 'Faltan las rutas de los archivos a borrar' })
  }
  const git = await import('@/app/lib/git')
  return git.gitDeleteFiles(args as any)
}

async function githubMergePullRequest(args: {
  repo?: unknown
  pr?: unknown
  branch?: unknown
  method?: unknown
}): Promise<string> {
  if (typeof args.repo !== 'string' || !args.repo.trim()) {
    return JSON.stringify({ error: 'Falta el repositorio (formato owner/repo, gitlab:grupo/proyecto o URL)' })
  }
  const git = await import('@/app/lib/git')
  return git.gitMergePullRequest(args as any)
}

/* ----------------------- herramientas de notas nube ---------------------- */

/** Tope de lectura de una nota (vault o nube) por llamada; el resto se pide con `offset`. */
export const NOTE_READ_MAX = 6000

async function saveCloudNote(title?: unknown, content?: unknown, tags?: unknown): Promise<string> {
  if (typeof title !== 'string' || !title.trim()) {
    return JSON.stringify({ error: 'Falta el título de la nota' })
  }
  if (typeof content !== 'string' || !content.trim()) {
    return JSON.stringify({ error: 'Falta el contenido de la nota' })
  }
  const notes = await import('@/app/lib/notes')
  const note = await notes.saveNote({ title, content, tags })
  // Cerebro: espejo en Memoria para que la búsqueda unificada la encuentre.
  // Best-effort: el guardado de la nota no debe fallar por esto.
  const { mirrorNoteToMemory } = await import('@/app/lib/brain')
  await mirrorNoteToMemory(note).catch(() => {})
  return JSON.stringify({
    success: true,
    message: 'Nota guardada en la carpeta de ARIA.',
    note: { id: note.id, title: note.title, updatedAt: note.updatedAt },
  })
}

async function listCloudNotes(query?: unknown): Promise<string> {
  const notes = await import('@/app/lib/notes')
  const all = await notes.listNotes(typeof query === 'string' ? query : undefined)
  return JSON.stringify({
    count: all.length,
    notes: all.map((n) => ({
      id: n.id,
      title: n.title,
      tags: n.tags,
      updatedAt: n.updatedAt,
      preview: n.content.replace(/\s+/g, ' ').slice(0, 160),
    })),
  })
}

async function readCloudNote(title?: unknown, offset?: unknown): Promise<string> {
  if (typeof title !== 'string' || !title.trim()) {
    return JSON.stringify({ error: 'Falta el título o el id de la nota' })
  }
  const notes = await import('@/app/lib/notes')
  const note = await notes.findNote(title)
  if (!note) return JSON.stringify({ error: `No encontré la nota "${title}".` })
  const window = sliceWindow(note.content, offset, NOTE_READ_MAX)
  return JSON.stringify({
    id: note.id,
    title: note.title,
    tags: note.tags,
    updatedAt: note.updatedAt,
    offset: window.offset,
    truncated: window.truncated,
    next_offset: window.nextOffset,
    content: window.content,
  })
}

/* ------------------ modificación de memorias y notas (FASE 4) ------------- */

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** Topes de una nota de la nube. */
const NOTE_TITLE_MAX = 200
const NOTE_CONTENT_MAX = 50000

function noteSnapshot(n: { title: string; content: string; tags: string[]; pinned: boolean }) {
  return { title: n.title, content: n.content, tags: n.tags, pinned: n.pinned }
}

/**
 * Guardado explícito de una memoria. A diferencia de la extracción de fondo,
 * aquí el modelo decide el texto, la categoría y la importancia, y recibe el id
 * para poder confirmarlo al usuario.
 */
async function saveMemoryTool(args: Record<string, unknown>): Promise<string> {
  const content = typeof args.content === 'string' ? args.content.trim() : ''
  if (!content) return JSON.stringify({ error: 'Falta el contenido de la memoria' })
  if (content.length > MEMORY_CONTENT_MAX) {
    return JSON.stringify({ error: `El contenido supera el máximo de ${MEMORY_CONTENT_MAX} caracteres` })
  }

  const memory = await import('@/app/lib/memory')

  const type = typeof args.type === 'string' && args.type.trim() ? args.type.trim() : 'long_term'
  if (!isMemoryType(type)) {
    return JSON.stringify({ error: MEMORY_TYPE_ERROR })
  }
  const category = typeof args.category === 'string' && args.category.trim() ? args.category.trim() : 'fact'
  if (!isMemoryCategory(category)) {
    return JSON.stringify({ error: MEMORY_CATEGORY_ERROR })
  }

  let importance = 0.7
  if (args.importance !== undefined) {
    const n = Number(args.importance)
    if (!Number.isFinite(n) || n < 0 || n > 1) {
      return JSON.stringify({ error: 'importance debe ser un número entre 0 y 1' })
    }
    importance = n
  }

  const tags = normalizeMemoryTags(args.tags)

  const saved = await memory.createMemory({
    type,
    category,
    content,
    importance,
    confidence: 0.9,
    tags,
    source: 'assistant',
  })

  const warnings: string[] = []
  if (saved.embeddingPending) {
    warnings.push(
      'La memoria se guardó, pero sin embedding (cuota de Workers AI). ' +
        'No aparecerá en la búsqueda semántica hasta reindexar.',
    )
  }
  if (saved.conflicts && saved.conflicts.length > 0) {
    warnings.push(
      'Hay memorias parecidas que podrían contradecirla. ' +
        'Revisalas y, si quedaron obsoletas, archivalas con forget_memory (reversible).',
    )
  }

  return JSON.stringify({
    success: true,
    message: saved.merged ? 'Memoria existente reforzada.' : 'Memoria guardada.',
    id: saved.id,
    memory: {
      content: saved.content,
      type: saved.type,
      category: saved.category,
      importance: saved.importance,
      tags: saved.tags,
    },
    ...(saved.merged ? { merged: true } : {}),
    ...(saved.conflicts && saved.conflicts.length > 0
      ? { conflicts: saved.conflicts }
      : {}),
    ...(warnings.length > 0 ? { warning: warnings.join(' ') } : {}),
  })
}

/**
 * Olvido reversible: archiva (`isCompressed=true`) en vez de borrar. La
 * auditoría guarda el valor anterior, así que `revert_change` la restaura.
 */
async function forgetMemoryTool(args: Record<string, unknown>): Promise<string> {
  const id = typeof args.id === 'string' ? args.id.trim() : ''
  if (!UUID_RE.test(id)) {
    return JSON.stringify({ error: 'Falta un id de memoria válido (uuid). Obtenlo con recall_memory.' })
  }

  const [memory, changelog] = await Promise.all([
    import('@/app/lib/memory'),
    import('@/app/lib/changelog'),
  ])

  const before = await memory.findMemoryById(id)
  if (!before) return JSON.stringify({ error: `No encontré una memoria con id ${id}` })
  if (before.isCompressed) {
    return JSON.stringify({
      success: true,
      message: 'Esa memoria ya estaba archivada.',
      id,
      alreadyArchived: true,
    })
  }

  const recent = await changelog.countRecentChanges('memory', id)
  if (recent >= changelog.MAX_CHANGES_PER_MINUTE) {
    return JSON.stringify({
      error: `Demasiados cambios seguidos en esta memoria (límite ${changelog.MAX_CHANGES_PER_MINUTE}/min). Esperá un momento.`,
    })
  }

  const updated = await memory.updateMemory(id, { isCompressed: true })
  const change = await changelog.recordChange({
    entity: 'memory',
    entityId: id,
    before: memorySnapshot(before),
    after: memorySnapshot(updated),
  })

  return JSON.stringify({
    success: true,
    message: 'Memoria archivada. Podés deshacerlo con revert_change.',
    id,
    changeId: change.id,
    memory: {
      content: updated.content,
      category: updated.category,
      isCompressed: updated.isCompressed,
    },
  })
}

async function updateMemoryTool(args: Record<string, unknown>): Promise<string> {
  const id = typeof args.id === 'string' ? args.id.trim() : ''
  if (!UUID_RE.test(id)) {
    return JSON.stringify({ error: 'Falta un id de memoria válido (uuid). Obtenlo con recall_memory.' })
  }

  const parsed = parseMemoryPatch(args)
  if (parsed.error) return JSON.stringify({ error: parsed.error })
  const patch: MemoryUpdate = parsed.patch

  const [memory, changelog] = await Promise.all([
    import('@/app/lib/memory'),
    import('@/app/lib/changelog'),
  ])

  const before = await memory.findMemoryById(id)
  if (!before) return JSON.stringify({ error: `No encontré una memoria con id ${id}` })

  const recent = await changelog.countRecentChanges('memory', id)
  if (recent >= changelog.MAX_CHANGES_PER_MINUTE) {
    return JSON.stringify({
      error: `Demasiados cambios seguidos en esta memoria (límite ${changelog.MAX_CHANGES_PER_MINUTE}/min). Esperá un momento.`,
    })
  }

  let updated: Awaited<ReturnType<typeof memory.updateMemory>>
  try {
    updated = await memory.updateMemory(id, patch)
  } catch (err) {
    if (err instanceof Error && err.message === 'Memoria no encontrada') {
      return JSON.stringify({ error: `No encontré una memoria con id ${id}` })
    }
    return JSON.stringify({ error: 'No se pudo actualizar la memoria' })
  }

  const change = await changelog.recordChange({
    entity: 'memory',
    entityId: id,
    before: memorySnapshot(before),
    after: memorySnapshot(updated),
  })

  const warnings: string[] = []
  if (updated.embeddingPending) {
    warnings.push(
      'La memoria se actualizó, pero no se pudo recalcular su embedding ' +
        '(búsqueda semántica pendiente hasta reindexar).',
    )
  }
  if (updated.conflicts && updated.conflicts.length > 0) {
    warnings.push(
      'Hay memorias parecidas que podrían contradecirla. ' +
        'Revisalas y, si quedaron obsoletas, archivalas con forget_memory (reversible).',
    )
  }

  return JSON.stringify({
    success: true,
    message: 'Memoria actualizada.',
    ...(warnings.length > 0 ? { warning: warnings.join(' ') } : {}),
    ...(updated.conflicts && updated.conflicts.length > 0
      ? { conflicts: updated.conflicts }
      : {}),
    id,
    changeId: change.id,
    memory: {
      content: updated.content,
      importance: updated.importance,
      category: updated.category,
      tags: updated.tags,
    },
  })
}

async function updateCloudNoteTool(args: Record<string, unknown>): Promise<string> {
  const id = typeof args.id === 'string' ? args.id.trim() : ''
  if (!UUID_RE.test(id)) {
    return JSON.stringify({ error: 'Falta un id de nota válido (uuid). Obtenlo con list_cloud_notes.' })
  }

  const patch: { title?: string; content?: string; tags?: string[]; pinned?: boolean } = {}
  if (args.title !== undefined) {
    if (typeof args.title !== 'string' || !args.title.trim()) {
      return JSON.stringify({ error: 'El título de la nota no puede quedar vacío' })
    }
    if (args.title.length > NOTE_TITLE_MAX) {
      return JSON.stringify({ error: `El título supera el máximo de ${NOTE_TITLE_MAX} caracteres` })
    }
    patch.title = args.title
  }
  if (args.content !== undefined) {
    if (typeof args.content !== 'string' || !args.content.trim()) {
      return JSON.stringify({ error: 'El contenido de la nota no puede quedar vacío' })
    }
    if (args.content.length > NOTE_CONTENT_MAX) {
      return JSON.stringify({ error: `El contenido supera el máximo de ${NOTE_CONTENT_MAX} caracteres` })
    }
    patch.content = args.content
  }
  if (Array.isArray(args.tags)) {
    patch.tags = args.tags.filter((t): t is string => typeof t === 'string')
  }
  if (typeof args.pinned === 'boolean') patch.pinned = args.pinned
  if (Object.keys(patch).length === 0) {
    return JSON.stringify({ error: 'No indicaste ningún campo para cambiar' })
  }

  const [notes, changelog] = await Promise.all([
    import('@/app/lib/notes'),
    import('@/app/lib/changelog'),
  ])

  const before = await notes.getNote(id)
  if (!before) return JSON.stringify({ error: `No encontré una nota con id ${id}` })

  const recent = await changelog.countRecentChanges('note', id)
  if (recent >= changelog.MAX_CHANGES_PER_MINUTE) {
    return JSON.stringify({
      error: `Demasiados cambios seguidos en esta nota (límite ${changelog.MAX_CHANGES_PER_MINUTE}/min). Esperá un momento.`,
    })
  }

  const updated = await notes.updateNote(id, patch)
  if (!updated) return JSON.stringify({ error: 'No se pudo actualizar la nota' })

  // El espejo en Memoria debe reflejar el contenido nuevo (best-effort).
  const { mirrorNoteToMemory } = await import('@/app/lib/brain')
  await mirrorNoteToMemory(updated).catch(() => {})

  const change = await changelog.recordChange({
    entity: 'note',
    entityId: id,
    before: noteSnapshot(before),
    after: noteSnapshot(updated),
  })

  return JSON.stringify({
    success: true,
    message: 'Nota actualizada.',
    id,
    changeId: change.id,
    note: { id: updated.id, title: updated.title, updatedAt: updated.updatedAt },
  })
}

/**
 * Deshace un cambio auditado reaplicando su valor anterior (`before`). Se puede
 * pedir por `changeId` (lo devuelven `update_memory` / `update_cloud_note`) o
 * por `entity` + `entityId` (revierte el último cambio de ese registro).
 */
async function revertChangeTool(args: Record<string, unknown>): Promise<string> {
  const changelog = await import('@/app/lib/changelog')

  let change: import('@/app/lib/changelog').ChangeRecord | null = null
  const changeId = typeof args.changeId === 'string' ? args.changeId.trim() : ''
  if (changeId) {
    change = await changelog.getChange(changeId)
  } else {
    const entity = args.entity === 'memory' || args.entity === 'note' ? args.entity : null
    const entityId = typeof args.entityId === 'string' ? args.entityId.trim() : ''
    if (!entity || !entityId) {
      return JSON.stringify({ error: 'Indicá changeId, o bien entity + entityId' })
    }
    change = await changelog.latestChange(entity, entityId)
  }

  if (!change) return JSON.stringify({ error: 'No encontré ese cambio' })
  if (change.revertedAt) return JSON.stringify({ error: 'Ese cambio ya estaba revertido' })

  const before = change.before as Record<string, unknown> | null
  if (!before || typeof before !== 'object') {
    return JSON.stringify({ error: 'El cambio no guarda un valor anterior: no se puede revertir' })
  }

  let revertWarning: string | undefined

  if (change.entity === 'memory') {
    const memory = await import('@/app/lib/memory')
    const current = await memory.findMemoryById(change.entityId)
    if (!current) return JSON.stringify({ error: 'La memoria ya no existe' })
    try {
      const reverted = await memory.updateMemory(change.entityId, before as MemoryUpdate)
      if (reverted.embeddingPending) {
        revertWarning =
          'Se restauró el valor anterior, pero no se pudo recalcular su embedding ' +
          '(búsqueda semántica pendiente hasta reindexar).'
      }
    } catch (err) {
      if (err instanceof Error && err.message === 'Memoria no encontrada') {
        return JSON.stringify({ error: 'La memoria ya no existe' })
      }
      return JSON.stringify({ error: 'No se pudo revertir la memoria' })
    }
  } else if (change.entity === 'note') {
    const notes = await import('@/app/lib/notes')
    const current = await notes.getNote(change.entityId)
    if (!current) return JSON.stringify({ error: 'La nota ya no existe' })
    const reverted = await notes.updateNote(
      change.entityId,
      before as { title?: string; content?: string; tags?: unknown; pinned?: boolean },
    )
    if (!reverted) return JSON.stringify({ error: 'No se pudo revertir la nota' })
    const { mirrorNoteToMemory } = await import('@/app/lib/brain')
    await mirrorNoteToMemory(reverted).catch(() => {})
  } else {
    return JSON.stringify({ error: `No sé revertir cambios de tipo "${change.entity}"` })
  }

  const marked = await changelog.markReverted(change.id)
  if (!marked) return JSON.stringify({ error: 'Ese cambio ya estaba revertido' })

  return JSON.stringify({
    success: true,
    message: 'Cambio revertido.',
    ...(revertWarning ? { warning: revertWarning } : {}),
    changeId: change.id,
    entity: change.entity,
    entityId: change.entityId,
  })
}

async function getWeather(location: string): Promise<string> {
  if (!location || typeof location !== 'string') {
    return JSON.stringify({ error: 'Ubicación no válida' })
  }
  try {
    // Geo -> coordinates via Open-Meteo geocoding (no key required)
    const geoRes = await fetch(
      `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(location)}&count=1&language=es&format=json`
    )
    if (!geoRes.ok) return JSON.stringify({ error: 'Error en geocoding' })
    const geo = await geoRes.json()
    const place = geo.results?.[0]
    if (!place) return JSON.stringify({ error: `No se encontró la ubicación: ${location}` })

    const weatherRes = await fetch(
      `https://api.open-meteo.com/v1/forecast?latitude=${place.latitude}&longitude=${place.longitude}` +
        `&current=temperature_2m,relative_humidity_2m,apparent_temperature,weather_code,wind_speed_10m&timezone=auto`
    )
    if (!weatherRes.ok) return JSON.stringify({ error: 'Error en el pronóstico' })
    const weather = await weatherRes.json()
    const current = weather.current || {}

    const wmo: Record<number, string> = {
      0: 'Despejado',
      1: 'Mayormente despejado',
      2: 'Parcialmente nublado',
      3: 'Nublado',
      45: 'Niebla',
      48: 'Niebla con escarcha',
      51: 'Llovizna ligera',
      53: 'Llovizna',
      55: 'Llovizna intensa',
      61: 'Lluvia ligera',
      63: 'Lluvia',
      65: 'Lluvia intensa',
      71: 'Nieve ligera',
      73: 'Nieve',
      75: 'Nieve intensa',
      80: 'Chubascos ligeros',
      81: 'Chubascos',
      82: 'Chubascos violentos',
      95: 'Tormenta',
    }

    return JSON.stringify({
      location: place.name + (place.admin1 ? `, ${place.admin1}` : '') + (place.country ? `, ${place.country}` : ''),
      temperature: current.temperature_2m,
      feels_like: current.apparent_temperature,
      humidity: current.relative_humidity_2m,
      wind_kmh: current.wind_speed_10m,
      condition: wmo[current.weather_code] ?? `Código ${current.weather_code}`,
    })
  } catch (err) {
    return JSON.stringify({ error: `Error obteniendo clima: ${String(err)}` })
  }
}

/**
 * Búsqueda sobre el índice de código (FASE 3).
 *
 * El índice lo construye `scripts/db/index-code.ts` en la PC; acá solo se consulta
 * la tabla `CodeChunk`. Se importa en diferido para no cargar el módulo (y su
 * Prisma) cuando la herramienta no se usa.
 */
async function searchCodeTool(args: Record<string, unknown>): Promise<string> {
  const query = typeof args.query === 'string' ? args.query.trim() : ''
  if (!query) return JSON.stringify({ error: 'query vacía' })

  const rawLimit = Number(args.limit)
  const limit = Number.isFinite(rawLimit) ? Math.min(Math.max(1, Math.floor(rawLimit)), 10) : 6
  const repo = typeof args.repo === 'string' && args.repo.trim() ? args.repo.trim() : null

  try {
    const { searchCode, formatCodeLocation } = await import('@/app/lib/code-index')
    const hits = await searchCode(query, { limit, repo })
    if (hits.length === 0) {
      return JSON.stringify({
        results: [],
        note:
          'El índice de código no devolvió nada. O no está construido (ejecutar ' +
          '`npm run db:index-code` en la PC donde está el repo) o el tema no está cubierto. ' +
          'Puedes leer el fichero concreto con github_read_file.',
      })
    }
    return JSON.stringify({
      results: hits.map((hit) => ({
        where: formatCodeLocation(hit),
        score: hit.score,
        code: hit.content.slice(0, 900),
      })),
    })
  } catch (err) {
    return JSON.stringify({ error: `Error buscando en el índice de código: ${String(err)}` })
  }
}

async function semanticSearchVault(query: string): Promise<string> {
  const vaultPath = process.env.VAULT_PATH
  if (!vaultPath) {
    return JSON.stringify({ error: 'VAULT_PATH no configurada' })
  }
  try {
    const { semanticSearchDb } = await import('@/app/lib/embeddings')
    const dbResults = await semanticSearchDb(query)
    if (dbResults && dbResults.length > 0) {
      return JSON.stringify({ engine: 'pgvector', files: dbResults })
    }
    const { semanticSearch } = await import('@/app/lib/vault-index')
    return JSON.stringify({ engine: 'tfidf', files: semanticSearch(query).files })
  } catch (err) {
    return JSON.stringify({ error: `Error en búsqueda semántica: ${String(err)}` })
  }
}

async function recallMemory(query: string, limitArg?: unknown): Promise<string> {
  try {
    const { searchMemoriesHybrid } = await import('@/app/lib/memory')
    const rawLimit =
      typeof limitArg === 'number' || (typeof limitArg === 'string' && limitArg.trim() !== '')
        ? Number(limitArg)
        : Number.NaN
    const limit = Number.isFinite(rawLimit) ? Math.min(Math.max(1, Math.floor(rawLimit)), 10) : 5
    // Piso bajo para no perder recuerdos relevantes cuando la consulta es corta o parafraseada.
    const memories = await searchMemoriesHybrid(query, limit, 0.15)
    if (memories.length === 0) {
      return JSON.stringify({ memories: [], count: 0, note: 'No hay memorias relevantes sobre este tema' })
    }
    return JSON.stringify({
      count: memories.length,
      memories: memories.map((m) => ({
        // El `id` es imprescindible: `update_memory` trabaja por id (FASE 4).
        id: m.id,
        type: m.type,
        category: m.category,
        content: m.content,
        importance: m.importance,
        confidence: m.confidence,
        tags: m.tags,
        similarity: m.similarity,
        match: m.match,
        createdAt: m.createdAt.toISOString(),
        recalledAt: m.createdAt.toISOString(),
      })),
    })
  } catch (err) {
    return JSON.stringify({ error: `Error recordando: ${String(err)}` })
  }
}

/**
 * Evaluador de expresiones aritméticas.
 *
 * NO usar `eval` / `new Function`: workerd lo prohíbe por diseño
 * ("Code generation from strings disallowed for this context"). Implementamos
 * un parser descendente recursivo sobre los tokens, que además es más seguro.
 *
 * Soporta: + - * / % ^ ( ), unario +/-, funciones (sqrt, abs, round, floor,
 * ceil, min, max, pow, sin, cos, tan, asin, acos, atan, log, log2, log10, exp)
 * y constantes (pi, e).
 */
const MATH_CONSTANTS: Record<string, number> = {
  pi: Math.PI,
  e: Math.E,
}

const MATH_FUNCTIONS: Record<string, (...args: number[]) => number> = {
  sqrt: Math.sqrt,
  abs: Math.abs,
  round: Math.round,
  floor: Math.floor,
  ceil: Math.ceil,
  trunc: Math.trunc,
  sign: Math.sign,
  pow: Math.pow,
  min: Math.min,
  max: Math.max,
  sin: Math.sin,
  cos: Math.cos,
  tan: Math.tan,
  asin: Math.asin,
  acos: Math.acos,
  atan: Math.atan,
  log: Math.log,
  log2: Math.log2,
  log10: Math.log10,
  exp: Math.exp,
}

class MathParser {
  private pos = 0

  constructor(private readonly src: string) {}

  parse(): number {
    const value = this.parseExpression()
    this.skipSpaces()
    if (this.pos < this.src.length) {
      throw new Error(`carácter inesperado en la posición ${this.pos}: "${this.src[this.pos]}"`)
    }
    return value
  }

  private skipSpaces(): void {
    while (this.pos < this.src.length && /\s/.test(this.src[this.pos])) this.pos++
  }

  private peek(): string {
    this.skipSpaces()
    return this.src[this.pos] ?? ''
  }

  private eat(ch: string): boolean {
    if (this.peek() === ch) {
      this.pos++
      return true
    }
    return false
  }

  /** expression := term (('+' | '-') term)* */
  private parseExpression(): number {
    let left = this.parseTerm()
    for (;;) {
      const ch = this.peek()
      if (ch === '+') {
        this.pos++
        left += this.parseTerm()
      } else if (ch === '-') {
        this.pos++
        left -= this.parseTerm()
      } else {
        return left
      }
    }
  }

  /** term := unary (('*' | '/' | '%') unary)* */
  private parseTerm(): number {
    let left = this.parseUnary()
    for (;;) {
      const ch = this.peek()
      if (ch === '*') {
        this.pos++
        left *= this.parseUnary()
      } else if (ch === '/') {
        this.pos++
        left /= this.parseUnary()
      } else if (ch === '%') {
        this.pos++
        left %= this.parseUnary()
      } else {
        return left
      }
    }
  }

  /** unary := ('+' | '-') unary | power */
  private parseUnary(): number {
    const ch = this.peek()
    if (ch === '-') {
      this.pos++
      return -this.parseUnary()
    }
    if (ch === '+') {
      this.pos++
      return this.parseUnary()
    }
    return this.parsePower()
  }

  /** power := primary ('^' unary)?  (asociativo a la derecha) */
  private parsePower(): number {
    const base = this.parsePrimary()
    if (this.eat('^')) {
      return base ** this.parseUnary()
    }
    return base
  }

  /** primary := number | '(' expression ')' | identifier (constante o función) */
  private parsePrimary(): number {
    this.skipSpaces()
    if (this.pos >= this.src.length) {
      throw new Error('expresión incompleta')
    }

    const ch = this.src[this.pos]

    if (ch === '(') {
      this.pos++
      const value = this.parseExpression()
      if (!this.eat(')')) throw new Error('falta el paréntesis de cierre ")"')
      return value
    }

    if (/[0-9.]/.test(ch)) {
      const start = this.pos
      while (this.pos < this.src.length && /[0-9.]/.test(this.src[this.pos])) this.pos++
      const raw = this.src.slice(start, this.pos)
      const num = Number(raw)
      if (!Number.isFinite(num)) throw new Error(`número inválido: "${raw}"`)
      return num
    }

    if (/[a-zA-Z_]/.test(ch)) {
      const start = this.pos
      while (this.pos < this.src.length && /[a-zA-Z0-9_]/.test(this.src[this.pos])) this.pos++
      const name = this.src.slice(start, this.pos).toLowerCase()

      // `in` recorrería el prototipo ("__proto__", "constructor", "toString"...)
      if (Object.prototype.hasOwnProperty.call(MATH_CONSTANTS, name)) {
        return MATH_CONSTANTS[name]
      }

      if (Object.prototype.hasOwnProperty.call(MATH_FUNCTIONS, name)) {
        const fn = MATH_FUNCTIONS[name]
        if (!this.eat('(')) throw new Error(`la función "${name}" requiere paréntesis`)
        const args: number[] = []
        if (!this.eat(')')) {
          do {
            args.push(this.parseExpression())
          } while (this.eat(','))
          if (!this.eat(')')) throw new Error(`falta el paréntesis de cierre de "${name}"`)
        }
        return fn(...args)
      }

      throw new Error(`función o constante desconocida: "${name}"`)
    }

    throw new Error(`carácter no permitido: "${ch}"`)
  }
}

function calculate(expression: string): string {
  if (typeof expression !== 'string' || !expression.trim()) {
    return JSON.stringify({ error: 'Expresión vacía' })
  }
  try {
    const value = new MathParser(expression).parse()
    if (!Number.isFinite(value)) {
      return JSON.stringify({ error: 'Resultado no es un número finito' })
    }
    // Redondeo para evitar ruido de punto flotante (0.1+0.2 = 0.30000000000000004)
    return JSON.stringify({ expression, result: Number(value.toPrecision(12)) })
  } catch (err) {
    return JSON.stringify({ error: `Error evaluando expresión: ${err instanceof Error ? err.message : String(err)}` })
  }
}

function getTime(): string {
  const now = new Date()
  return JSON.stringify({
    iso: now.toISOString(),
    local: now.toString(),
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    unix: Math.floor(now.getTime() / 1000),
  })
}

async function webSearch(query: string): Promise<string> {
  try {
    const { searchWeb } = await import('@/app/lib/web-search')
    const outcome = await searchWeb(query, 6)

    if (outcome.results.length === 0) {
      return JSON.stringify({
        error: 'No se encontraron resultados en las fuentes disponibles',
        query: outcome.query,
        warnings: outcome.warnings,
      })
    }

    return JSON.stringify({
      query: outcome.query,
      // Formato legible para el modelo, que lo resumira en su respuesta.
      summary: outcome.results
        .map(
          (r, i) =>
            `[${i + 1}] (${r.source}) ${r.title}\n    ${r.url}\n    ${r.snippet}`
        )
        .join('\n'),
      sources: outcome.sources,
      warnings: outcome.warnings,
    })
  } catch (err) {
    return JSON.stringify({ error: String(err) })
  }
}

async function searchVault(query: string): Promise<string> {
  const vaultPath = process.env.VAULT_PATH
  if (!vaultPath) {
    return JSON.stringify({ error: 'VAULT_PATH no configurada' })
  }
  try {
    const { searchVaultIndex } = await import('@/app/lib/vault-index')
    const result = searchVaultIndex(query)
    return JSON.stringify({
      files: result.files,
      total: result.total,
      indexed: result.indexed,
      rebuilt: result.rebuilt,
    })
  } catch (err) {
    return JSON.stringify({ error: `Error buscando en vault: ${String(err)}` })
  }
}

/** Tope de contenido para guardar una nota del vault (caracteres). */
export const NOTE_SAVE_MAX = 1_000_000

type VaultResolvedPath =
  | { ok: true; fullPath: string; relativePath: string }
  | { ok: false; error: string }

/**
 * Resuelve una ruta relativa del vault a una ruta absoluta canónica y verifica
 * que siga dentro de la raíz, incluso a través de symlinks.
 *
 * `path.resolve` + `isPathInside(root, full, path.sep)` evita el bypass de
 * prefijo vecino (`/vault` vs `/vault-evil`) del viejo `startsWith(vp)`.
 * `realpathSync` sobre el ancestro existente más profundo detecta enlaces
 * simbólicos que apunten fuera del vault.
 */
async function resolveVaultNotePath(
  vaultPath: string,
  notePath: unknown,
): Promise<VaultResolvedPath> {
  const check = normalizeVaultRelativePath(notePath)
  if (!check.ok) return check
  const [fs, path] = await Promise.all([import('fs'), import('path')])
  const root = path.resolve(vaultPath)
  const fullPath = path.resolve(root, check.relativePath)
  if (!isPathInside(root, fullPath, path.sep)) {
    return { ok: false, error: 'Acceso denegado: fuera del vault' }
  }
  try {
    if (fs.existsSync(root)) {
      const realRoot = fs.realpathSync(root)
      let probe = fullPath
      while (!fs.existsSync(probe)) {
        const parent = path.dirname(probe)
        if (parent === probe) break
        probe = parent
      }
      const realProbe = fs.realpathSync(probe)
      if (realProbe !== realRoot && !isPathInside(realRoot, realProbe, path.sep)) {
        return { ok: false, error: 'Acceso denegado: fuera del vault' }
      }
    }
  } catch {
    /* si realpath falla, la comprobación léxica ya garantizó contención */
  }
  return { ok: true, fullPath, relativePath: check.relativePath }
}

async function readNote(notePath: string, offset?: unknown): Promise<string> {
  const vaultPath = process.env.VAULT_PATH
  if (!vaultPath) {
    return JSON.stringify({ error: 'VAULT_PATH no configurada' })
  }
  try {
    const resolved = await resolveVaultNotePath(vaultPath, notePath)
    if (!resolved.ok) {
      return JSON.stringify({ error: resolved.error })
    }
    const fs = await import('fs')
    if (!fs.existsSync(resolved.fullPath) || !fs.statSync(resolved.fullPath).isFile()) {
      return JSON.stringify({ error: `Nota no encontrada: ${notePath}` })
    }
    const content = fs.readFileSync(resolved.fullPath, 'utf-8')
    const window = sliceWindow(content, offset, NOTE_READ_MAX)
    return JSON.stringify({
      path: resolved.relativePath,
      size: content.length,
      offset: window.offset,
      truncated: window.truncated,
      next_offset: window.nextOffset,
      content: window.content,
    })
  } catch (err) {
    return JSON.stringify({ error: String(err) })
  }
}

async function saveNote(notePath: string, content: string): Promise<string> {
  const vaultPath = process.env.VAULT_PATH
  if (!vaultPath) {
    return JSON.stringify({ error: 'VAULT_PATH no configurada' })
  }
  try {
    if (typeof content !== 'string') {
      return JSON.stringify({ error: 'Contenido de nota inválido' })
    }
    if (content.length > NOTE_SAVE_MAX) {
      return JSON.stringify({
        error: `Contenido demasiado grande (máx. ${NOTE_SAVE_MAX} caracteres)`,
      })
    }
    const resolved = await resolveVaultNotePath(vaultPath, notePath)
    if (!resolved.ok) {
      return JSON.stringify({ error: resolved.error })
    }
    if (!isMarkdownNotePath(resolved.relativePath)) {
      return JSON.stringify({ error: 'Solo se puede guardar la nota con extensión .md' })
    }
    const [fs, path] = await Promise.all([import('fs'), import('path')])
    const dir = path.dirname(resolved.fullPath)
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true })
    }
    fs.writeFileSync(resolved.fullPath, content, 'utf-8')
    return JSON.stringify({ success: true, path: resolved.relativePath })
  } catch (err) {
    return JSON.stringify({ error: String(err) })
  }
}

type GroqMessage = {
  role: string
  content: string
  tool_call_id?: string
  tool_calls?: ToolCall[]
}

export interface ToolCallRecord {
  name: string
  args: Record<string, unknown>
  result: string
  status: 'done' | 'error' | 'pending_confirmation'
  requiresConfirmation?: boolean
  confirmationToken?: string
  summary?: string
}

/**
 * El token de confirmación solo viaja al navegador (que abre el modal). Al
 * modelo se le entrega el mismo pendiente SIN el token, para que no pueda
 * repetirlo en su respuesta ni lo necesite para pedir la confirmación.
 */
function withoutConfirmationToken(result: string): string {
  try {
    const parsed = JSON.parse(result)
    if (parsed && typeof parsed === 'object' && 'confirmation_token' in parsed) {
      const copy = { ...parsed }
      delete copy.confirmation_token
      return JSON.stringify(copy)
    }
  } catch {
    /* resultado no JSON: se deja igual */
  }
  return result
}

/** Tope de caracteres por resultado y del digest completo en un reintento. */
const DIGEST_TOOL_MAX_CHARS = 1400
const DIGEST_TOTAL_MAX_CHARS = 4200

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}

function digestRepoAudit(result: string, perTool: number): string {
  const parsed = safeJson(withoutConfirmationToken(result))
  if (!parsed || typeof parsed !== 'object') return stubToolResult(withoutConfirmationToken(result), perTool)
  const o = parsed as Record<string, unknown>
  if (typeof o.error === 'string') return `error=${o.error}`
  const tree = (o.tree && typeof o.tree === 'object' ? (o.tree as Record<string, unknown>) : {}) as Record<string, unknown>
  const signals = (o.signals && typeof o.signals === 'object' ? (o.signals as Record<string, unknown>) : {}) as Record<string, unknown>
  const count = (v: unknown) => (v && typeof v === 'object' && typeof (v as { count?: unknown }).count === 'number' ? (v as { count: number }).count : 0)
  const manifests = Array.isArray(o.manifests)
    ? o.manifests
        .map((m) => (m && typeof m === 'object' && typeof (m as { path?: unknown }).path === 'string' ? (m as { path: string }).path : ''))
        .filter(Boolean)
        .slice(0, 5)
    : []
  const warnings = Array.isArray(o.warnings) ? o.warnings.filter((w): w is string => typeof w === 'string').slice(0, 2) : []
  const bits = [
    `${o.repo ?? '?'} (${o.platform ?? '?'}, ref=${o.ref ?? '?'}, focus=${o.focus ?? 'general'})`,
    `tree ${Number(tree.shown ?? 0)}/${Number(tree.total ?? 0)}${tree.truncated || tree.apiTruncated ? ' truncated' : ''}`,
    `signals readme=${signals.readme === true} tests=${count(signals.tests)} ci=${count(signals.ci)} docker=${count(signals.docker)} linter=${count(signals.linter)} license=${count(signals.license)}`,
    manifests.length ? `manifests: ${manifests.join(', ')}` : 'manifests: none',
  ]
  if (typeof o.focusHint === 'string' && o.focusHint.trim()) bits.push(`focusHint: ${o.focusHint.trim()}`)
  if (warnings.length) bits.push(`warnings: ${warnings.join(' | ')}`)
  return bits.join(' | ').slice(0, perTool)
}

/**
 * Resume los resultados de herramientas para re-preguntarle al modelo sin
 * reventar el presupuesto de tokens del reintento.
 *
 * Antes se incrustaba `tc.result` COMPLETO por cada tool: con una auditoría de
 * repo (árbol + manifiestos) eso podía superar el TPM libre de Groq y provocar
 * justo la respuesta vacía que el reintento intentaba evitar. Para auditorías
 * usa un resumen estructurado (sin JSON partido); para el resto, stub acotado.
 */
export function buildToolRetryDigest(
  toolCalls: Pick<ToolCallRecord, 'name' | 'args' | 'result'>[],
  options: { perToolChars?: number; totalChars?: number } = {},
): string {
  const perTool = options.perToolChars ?? DIGEST_TOOL_MAX_CHARS
  const total = options.totalChars ?? DIGEST_TOTAL_MAX_CHARS
  const lines: string[] = []
  let used = 0
  let omitted = 0
  for (let i = 0; i < toolCalls.length; i++) {
    const tc = toolCalls[i]
    if (used >= total) {
      omitted += toolCalls.length - i
      break
    }
    const args = JSON.stringify(tc.args ?? {}).slice(0, 240)
    const result =
      tc.name === 'github_repo_audit'
        ? digestRepoAudit(tc.result ?? '', perTool)
        : stubToolResult(withoutConfirmationToken(tc.result ?? ''), perTool)
    const line = `- ${tc.name}(${args}): ${result}`
    const room = total - used
    if (line.length > room) {
      lines.push(`${line.slice(0, Math.max(0, room - 24))}\n[digest recortado]`)
      used = total
      omitted += toolCalls.length - i - 1
      break
    }
    lines.push(line)
    used += line.length
  }
  if (omitted > 0) lines.push(`[${omitted} resultados omitidos por presupuesto]`)
  return lines.join('\n')
}

/** Clasifica el JSON devuelto por una herramienta para la UI y el SSE. */
function classifyToolResult(
  result: string,
): Pick<ToolCallRecord, 'status' | 'requiresConfirmation' | 'confirmationToken' | 'summary'> {
  try {
    const parsed = JSON.parse(result)
    if (parsed && typeof parsed === 'object') {
      if (parsed.requires_confirmation === true) {
        return {
          status: 'pending_confirmation',
          requiresConfirmation: true,
          confirmationToken:
            typeof parsed.confirmation_token === 'string' ? parsed.confirmation_token : undefined,
          summary: typeof parsed.summary === 'string' ? parsed.summary : undefined,
        }
      }
      if ('error' in parsed && parsed.error) return { status: 'error' }
    }
  } catch {
    /* resultado no JSON: se considera éxito como antes */
  }
  return { status: 'done' }
}

/**
 * Fallback determinista cuando el modelo no redacta texto: arma una respuesta
 * mínima con la evidencia de `github_repo_audit` para NO dejar la respuesta en
 * blanco. Solo lectura y sin inventar: resume señales y declara lo pendiente.
 */
export function buildAuditFallbackReply(
  toolCalls: Pick<ToolCallRecord, 'name' | 'args' | 'result'>[],
): string | null {
  for (let i = toolCalls.length - 1; i >= 0; i--) {
    const tc = toolCalls[i]
    if (tc.name !== 'github_repo_audit') continue
    const parsed = safeJson(withoutConfirmationToken(tc.result ?? ''))
    if (!parsed || typeof parsed !== 'object') continue
    const o = parsed as Record<string, unknown>
    if (typeof o.error === 'string') {
      return `No pude completar la auditoría de ${String(o.repo ?? 'el repositorio')}: ${o.error}`
    }
    const tree = (o.tree && typeof o.tree === 'object' ? (o.tree as Record<string, unknown>) : {}) as Record<string, unknown>
    const signals = (o.signals && typeof o.signals === 'object' ? (o.signals as Record<string, unknown>) : {}) as Record<string, unknown>
    const count = (v: unknown) => (v && typeof v === 'object' && typeof (v as { count?: unknown }).count === 'number' ? (v as { count: number }).count : 0)
    const manifests = Array.isArray(o.manifests)
      ? o.manifests
          .map((m) => (m && typeof m === 'object' && typeof (m as { path?: unknown }).path === 'string' ? (m as { path: string }).path : ''))
          .filter(Boolean)
      : []
    const warnings = Array.isArray(o.warnings) ? o.warnings.filter((w): w is string => typeof w === 'string') : []
    const missing: string[] = []
    if (signals.readme !== true) missing.push('README')
    if (count(signals.tests) === 0) missing.push('tests')
    if (count(signals.ci) === 0) missing.push('CI')
    if (count(signals.license) === 0) missing.push('licencia')
    if (count(signals.linter) === 0) missing.push('linter/formatter')
    const lines = [
      `Auditoría de solo lectura de ${o.repo ?? 'repo'} (${o.platform ?? '?'}, ref ${o.ref ?? '?'}, foco ${o.focus ?? 'general'}).`,
      `Evidencia: ${Number(tree.shown ?? 0)}/${Number(tree.total ?? 0)} archivos revisados${tree.truncated || tree.apiTruncated ? ' (árbol recortado)' : ''}; señales: README=${signals.readme === true ? 'sí' : 'no'}, tests=${count(signals.tests)}, CI=${count(signals.ci)}, Docker=${count(signals.docker)}, linter=${count(signals.linter)}, licencia=${count(signals.license)}.`,
      manifests.length ? `Manifiestos leídos: ${manifests.join(', ')}.` : 'No se pudieron leer manifiestos.',
      missing.length ? `Hallazgos/faltantes a confirmar: ${missing.join(', ')}.` : 'No faltan señales básicas obvias; conviene revisar código concreto.',
      typeof o.focusHint === 'string' && o.focusHint.trim() ? `Guía del foco: ${o.focusHint.trim()}` : '',
      warnings.length ? `Avisos: ${warnings.join(' ')}` : '',
      'No pude redactar el análisis completo con el modelo en este intento. Verifica archivos concretos con github_read_file (líneas) antes de aplicar cambios.',
    ].filter(Boolean)
    return lines.join('\n')
  }
  return null
}

/**
 * Presupuesto de ENTRADA del turno con herramientas.
 *
 * El TPM free de Groq (8000) se comparte entre todas las peticiones del turno:
 * la ronda que decide la herramienta, la que recibe el resultado y el stream
 * final. Si el prompt roza el límite, el stream final recibe 429 aunque la
 * herramienta ya haya funcionado. Por eso el contexto se recorta antes de
 * empezar a un valor que deje aire para las rondas y para la respuesta.
 */
export const TOOL_INPUT_BUDGET = 4000
/** Suelo del recorte: por debajo de esto ni el sistema ni la pregunta caben. */
export const TOOL_MIN_INPUT_BUDGET = 1200
/**
 * Tope de salida de una ronda intermedia. Solo tiene que emitir el nombre de la
 * herramienta y sus argumentos, no la respuesta final.
 */
export const TOOL_ROUND_MAX_TOKENS = 1024
/** Suelo de salida para no pedir una respuesta vacía cuando queda poca cuota. */
export const TOOL_MIN_OUTPUT_TOKENS = 512

export async function callGroqWithTools(
  apiKey: string,
  messages: { role: string; content: string }[],
  model: string,
  maxTokens: number,
  temperature: number,
  forceSearch = false,
  /**
   * Si se indica, solo se ofrecen estas herramientas. Útil para canales donde
   * algunas no tienen sentido: `open_app` necesita el agente local, así que se
   * excluye en canales remotos.
   */
  allowedTools?: string[],
  /** Proveedor del modelo (Groq por defecto). Permite enrutar a otro gateway. */
  provider: Provider = GROQ,
  context?: { conversationId?: string | null; requestId?: string },
): Promise<{ stream: ReadableStream; toolCalls: ToolCallRecord[]; hitRoundLimit: boolean }> {
  const candidateDefinitions = allowedTools
    ? TOOL_DEFINITIONS.filter((t) => allowedTools.includes(t.function.name))
    : TOOL_DEFINITIONS
  // Modo seguro: las herramientas de escritura/ejecución no se ofrecen al modelo.
  const toolDefinitions = candidateDefinitions.filter(
    (t) => !isBlockedInSafeMode(t.function.name),
  )
  // Si no se ofrece `web_search`, forzar la primera ronda contra esa herramienta
  // haría que Groq rechace el request entero. En ese caso se decide en 'auto'.
  const canForceSearch = toolDefinitions.some((t) => t.function.name === 'web_search')

  // Los esquemas de herramientas también ocupan prompt. Se descuentan del
  // presupuesto antes de recortar el historial, porque si no el turno entra
  // justo en el TPM y la ronda final ya no tiene aire.
  const toolTokens = estimateToolDefinitionsTokens(toolDefinitions)
  const inputBudget = Math.max(TOOL_MIN_INPUT_BUDGET, TOOL_INPUT_BUDGET - toolTokens)
  const finalMessages: GroqMessage[] =
    provider.id === 'groq' ? trimMessagesToBudget(messages, inputBudget) : [...messages]
  if (toolDefinitions.length === 0) {
    // Todas las herramientas seleccionadas quedaron bloqueadas (p. ej. modo
    // seguro): se responde en texto plano sin mandar `tools: []` al proveedor.
    const res = await groqFetch(
      apiKey,
      {
        model,
        messages: finalMessages,
        stream: true,
        max_tokens: maxTokens,
        temperature,
      },
      3,
      provider,
    )
    if (!res.body) throw new Error('El modelo no devolvió stream')
    return { stream: res.body, toolCalls: [], hitRoundLimit: false }
  }
  const toolCalls: ToolCallRecord[] = []
  let toolCallCount = 0
  /** Tokens realmente consumidos por las rondas no-stream de este turno. */
  let usedTokens = 0
  /** true si se cortó una ronda para no agotar el TPM antes del stream final. */
  let stoppedForBudget = false
  /**
   * Rondas máximas de herramientas.
   *
   * Con 3 una revisión de código no alcanzaba a leer los archivos relevantes.
   * Se subió a 5, y ahora a 8: un ciclo real de edición es leer (varios
   * archivos) → parchear → confirmar, y en la Fase 2 se suma consultar los
   * checks y corregir. Con 5 se cortaba justo al empezar lo útil. La guarda
   * anti-bucle (abajo) sigue evitando el bucle medido de `web_search` idénticos,
   * así que subir no lo reintroduce; el costo es cuota de TPM del free tier.
   */
  const MAX_TOOL_ROUNDS = 8
  /**
   * Rondas cuyos resultados se conservan COMPLETOS en el contexto final. Antes
   * solo sobrevivía la última y las anteriores se borraban a una línea, así que
   * la respuesta se redactaba sin lo leído. Las más viejas se recortan a su
   * cabecera (`stubToolResult`), no se borran.
   */
  const KEEP_FULL_ROUNDS = 2

  /**
   * `web_search` obligatorio en la primera ronda.
   *
   * Con `tool_choice: 'auto'` el modelo decide, y decide no buscar. Medido: con
   * "Busca en la web como se instala Deno" respondio de memoria con
   * `tool_calls: 0`, inventandose el comando. El SYSTEM_PROMPT ya le dice que use las
   * herramientas, pero son instrucciones blandas y en la practica pierde: cuando el
   * modelo "ya sabe" la respuesta, escribirla le sale mas barato que pedirla.
   *
   * Por eso el detonante no es el prompt sino el mensaje del usuario: cuando pide
   * buscar explicitamente, se fuerza. Aqui no se decide que lo haya pedido, eso lo
   * hace `wantsWebSearch` en la ruta.
   *
   * El forzado a veces no lo respeta, y no es raro: medido 2 de 4 intentos correctos
   * en `openai/gpt-oss-120b`, que responde la pregunta en texto plano y Groq lo
   * rechaza con HTTP 400 `tool_use_failed` ("Tool choice is required, but model did
   * not call a tool"). Es el mismo error estocastico que ya se reintentaba dentro de
   * `groqFetch`, pero aqui sale por la via del `tool_choice`. Con 2 reintentos la
   * probabilidad de fallo completo baja a ~25%, y si aun asi falla lo captura el
   * paso siguiente.
   */
  let searched = !forceSearch || !canForceSearch
  // Índices de los mensajes `tool` de cada ronda ya ejecutada, en orden. Sirve
  // para recortar (no borrar) los resultados viejos al empezar otra ronda.
  const toolRounds: number[][] = []
  // Firmas `nombre:argumentos` ya ejecutadas, para detectar rondas que no
  // aportan nada nuevo (guarda anti-bucle).
  const seenCalls = new Set<string>()

  while (toolCallCount < MAX_TOOL_ROUNDS) {
    const promptTokens = estimateMessagesTokens(finalMessages) + toolTokens
    const roundMaxTokens =
      provider.id === 'groq'
        ? fitOutputTokens({
            promptTokens,
            usedTokens,
            desired: Math.min(maxTokens, TOOL_ROUND_MAX_TOKENS),
            min: Math.min(TOOL_MIN_OUTPUT_TOKENS, maxTokens),
          })
        : Math.min(maxTokens, TOOL_ROUND_MAX_TOKENS)

    // Si ya no queda espacio ni para una ronda mínima, otra petición solo
    // serviría para recibir un 429. Se pasa a redactar con lo reunido.
    if (provider.id === 'groq' && usedTokens > 0 && roundMaxTokens <= TOOL_MIN_OUTPUT_TOKENS) {
      stoppedForBudget = true
      console.warn(
        `Presupuesto de tokens agotado (${usedTokens} usados, prompt ${promptTokens}); se corta para redactar`,
      )
      break
    }

    const body = {
      model,
      messages: finalMessages,
      tools: toolDefinitions,
      tool_choice: searched
        ? ('auto' as const)
        : ({ type: 'function', function: { name: 'web_search' } } as const),
      stream: false,
      max_tokens: roundMaxTokens,
      temperature,
    }

    let res: Response
    try {
      // El forzado lleva 2 reintentos y no 3 porque cada intento es un 400 que no
      // aporta nada: con el rate limit de 8000 TPM, insistir de mas sale peor que
      // aceptar un 'auto' sin busqueda.
      res = await groqFetch(apiKey, body, searched ? 3 : 2, provider)
    } catch (error) {
      const detail = String(error instanceof Error ? error.message : error)
      if (searched || !/HTTP 400|tool_use_failed|invalid/i.test(detail)) throw error
      // El modelo no admite el forzado: se sigue con decision propia.
      console.warn(`tool_choice forzado rechazado, reintentando en auto: ${detail}`)
      searched = true
      continue
    }

    const data = await res.json()
    const usageTotal = Number(data?.usage?.total_tokens)
    if (Number.isFinite(usageTotal) && usageTotal > 0) usedTokens += usageTotal

    const choice = data.choices?.[0]
    const msg = choice?.message

    if (!msg) throw new Error('No response from Groq')

    if (!msg.tool_calls || msg.tool_calls.length === 0) {
      // No more tool calls — now stream the final response
      finalMessages.push(msg)
      break
    }

    // Guarda anti-bucle: si la ronda solo repite llamadas ya hechas (mismo
    // nombre y argumentos), no aporta nada nuevo. Se descarta (no se envía al
    // modelo, que la respondería pidiendo más) y se pasa a redactar con lo ya
    // reunido. Sin esto, subir las rondas reintroduce el bucle medido de
    // `web_search` idénticos.
    const isNovel = msg.tool_calls.some(
      (tc: ToolCall) => !seenCalls.has(`${tc.function.name}:${tc.function.arguments}`),
    )
    if (!isNovel) {
      console.warn('Ronda de herramientas sin llamadas nuevas; se corta para redactar')
      break
    }

    finalMessages.push(msg)

    // Hay una nueva ronda: se recortan a su cabecera los resultados de las
    // rondas más viejas, conservando COMPLETAS las últimas KEEP_FULL_ROUNDS.
    // Antes se borraban a una línea, con lo que la respuesta final perdía el
    // README, el árbol y los archivos ya leídos.
    const stubUntil = toolRounds.length - KEEP_FULL_ROUNDS
    for (let r = 0; r < stubUntil; r++) {
      for (const index of toolRounds[r]) {
        const current = finalMessages[index].content
        if (typeof current === 'string') {
          finalMessages[index].content = stubToolResult(current)
        }
      }
    }

    // Execute tool calls
    const roundIndexes: number[] = []
    for (const toolCall of msg.tool_calls) {
      seenCalls.add(`${toolCall.function.name}:${toolCall.function.arguments}`)
      let record: ToolCallRecord
      let result: string
      try {
        const parsed = JSON.parse(toolCall.function.arguments)
        result = await executeToolCall(toolCall, {
          conversationId: context?.conversationId,
          requestId: context?.requestId,
        })
        record = {
          name: toolCall.function.name,
          args: parsed,
          result,
          ...classifyToolResult(result),
        }
      } catch (err) {
        result = JSON.stringify({ error: String(err) })
        record = { name: toolCall.function.name, args: {}, result, status: 'error' }
      }
      toolCalls.push(record)
      finalMessages.push({
        role: 'tool',
        tool_call_id: toolCall.id,
        content: withoutConfirmationToken(result),
      })
      roundIndexes.push(finalMessages.length - 1)
    }
    toolRounds.push(roundIndexes)

    toolCallCount++

    // La busqueda forzada ya se hizo: a partir de aqui manda 'auto' para no gastar
    // una ronda entera repitiendo la obligacion.
    searched = true
  }

  // Now stream the final response with the full context.
  //
  // Si se agotaron las rondas, el modelo sigue pidiendo herramientas en bucle
  // (medido: 5 web_search sobre lo mismo) y el stream final llega sin texto, solo
  // `reasoning`. Se le indica explicitamente que responda con lo ya reunido.
  //
  // Va como `user` y no como `system`: los modelos `gpt-oss-*` viven en formato
  // harmony y no aplican un `system` inyectado a mitad del historial, con lo que
  // el aviso se pierde y el stream vuelve a cerrarse vacio.
  const hitRoundLimit = toolCallCount >= MAX_TOOL_ROUNDS || stoppedForBudget
  if (hitRoundLimit) {
    console.warn(
      stoppedForBudget
        ? 'Presupuesto de tokens agotado; se fuerza la respuesta con lo reunido'
        : `Limite de ${MAX_TOOL_ROUNDS} rondas de herramientas alcanzado, forzando respuesta`,
    )
    // El resumen acotado evita que el modelo redacte "a ciegas" si las rondas
    // antiguas fueron recortadas con stubToolResult, sin inflar el TPM.
    const digest = buildToolRetryDigest(toolCalls, { perToolChars: 900, totalChars: 2200 })
    finalMessages.push({
      role: 'user',
      content:
        'AVISO: se agoto el limite de busquedas. No pidas mas herramientas. ' +
        'Responde ahora al usuario con la informacion que ya tenes, citando las ' +
        'fuentes. Si no alcanza, decilo explicitamente.' +
        (digest ? `\n\nEvidencia reunida:\n${digest}` : ''),
    })
  }

  // El stream final comparte el TPM con las rondas anteriores. Se le da el
  // máximo que quepa, no el `max_tokens` nominal del modelo.
  const finalPromptTokens = estimateMessagesTokens(finalMessages)
  const finalMaxTokens =
    provider.id === 'groq'
      ? fitOutputTokens({
          promptTokens: finalPromptTokens,
          usedTokens,
          desired: maxTokens,
          min: Math.min(TOOL_MIN_OUTPUT_TOKENS, maxTokens),
        })
      : maxTokens

  const streamRes = await groqFetch(apiKey, {
    model,
    messages: finalMessages,
    stream: true,
    max_tokens: finalMaxTokens,
    temperature,
  }, 3, provider)

  return { stream: streamRes.body!, toolCalls, hitRoundLimit }
}
