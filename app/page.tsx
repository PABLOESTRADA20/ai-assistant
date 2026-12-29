'use client'

import { useState, useEffect, useCallback, useRef } from 'react'
import dynamic from 'next/dynamic'
import { v4 as uuidv4 } from 'uuid'
import { Menu, RefreshCw, Download, Volume2, VolumeX, Github, X, FileText, MoreVertical, Box } from 'lucide-react'

import Sidebar from './components/Sidebar'
import ChatContainer from './components/ChatContainer'
import ChatInput from './components/ChatInput'
import ModelSelector from './components/ModelSelector'
import PanelLoading from './components/PanelLoading'
import { useTTS } from './hooks/useTTS'

import { Message, Conversation, ToolInvocation, SourceRef, ContextInfo, AVAILABLE_MODELS } from './types'
import { checkLocalAgent, openAppLocally, saveLocalToken } from './lib/local-agent'
import { streamChat } from './lib/chat-client'
import { loadDraft, saveDraft } from './lib/chat-draft'
import { downloadBlob } from './lib/download'
import { ERROR_MESSAGE_PREFIX } from './lib/error-message'
import {
  getConversations,
  createConversation,
  updateConversation,
  deleteConversation,
  generateTitle,
} from './lib/store'
import CountachViewer, { type SceneStatus } from './components/scene/CountachViewer'
import AriaMark from './components/AriaMark'
import InstallButton from './components/InstallButton'
import QuotaBadge from './components/QuotaBadge'
import ConfirmationModal, { type ConfirmationRequest } from './components/ConfirmationModal'
import { useQuota } from './hooks/useQuota'
import { usePausableInterval } from './hooks/usePausableInterval'
import { apiFetch } from './lib/http'

// Paneles laterales: viven en chunks aparte y se descargan recién al abrirlos
// (T1 de la fase de rendimiento). `ssr: false` porque son overlays que solo
// existen con el cliente activo; el fallback evita el hueco al abrir.
const MemoryInspector = dynamic(() => import('./components/MemoryInspector'), {
  ssr: false,
  loading: () => <PanelLoading />,
})
const GithubRepos = dynamic(() => import('./components/GithubRepos'), {
  ssr: false,
  loading: () => <PanelLoading />,
})
const NotesPanel = dynamic(() => import('./components/NotesPanel'), {
  ssr: false,
  loading: () => <PanelLoading maxWidth="max-w-lg" />,
})

/** "Xh Ym" / "Ym" / "Xs" para el banner de cuenta regresiva de la cuota. */
function formatRemaining(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return 'muy pronto'
  const totalMin = Math.ceil(ms / 60000)
  if (totalMin >= 60) {
    const h = Math.floor(totalMin / 60)
    const m = totalMin % 60
    return m > 0 ? `${h} h ${m} min` : `${h} h`
  }
  return totalMin < 2 ? `1 min` : `${totalMin} min`
}

/** Aplica los resultados de confirmaciones ya resueltas a una lista de tools. */
function applyPatchesToTools(
  tools: ToolInvocation[],
  patches: Map<string, Partial<ToolInvocation>>,
): ToolInvocation[] {
  return tools.map((t) => {
    const token = t.confirmation_token
    const patch = token ? patches.get(token) : undefined
    if (!patch) return t
    const current = t as unknown as Record<string, unknown>
    const differs = Object.entries(patch).some(([key, value]) => current[key] !== value)
    return differs ? { ...t, ...patch } : t
  })
}

function applyToolPatchesToMessages(
  messages: Message[],
  patches: Map<string, Partial<ToolInvocation>>,
): { messages: Message[]; changed: boolean } {
  let changed = false
  const next = messages.map((m) => {
    if (!m.tools?.length) return m
    const tools = applyPatchesToTools(m.tools, patches)
    if (tools.every((t, i) => t === m.tools![i])) return m
    changed = true
    return { ...m, tools }
  })
  return { messages: changed ? next : messages, changed }
}

export default function Home() {
  const [conversations, setConversations] = useState<Conversation[]>([])
  const [activeId, setActiveId] = useState<string | null>(null)
  const [input, setInput] = useState<string>(() => loadDraft(activeId))
  // Ref espejo de activeId para leer el valor actual dentro de callbacks/efectos
  // sin re-ejecutar sus dependencias (mantiene a raya a exhaustive-deps).
  const activeIdRef = useRef(activeId)
  useEffect(() => {
    activeIdRef.current = activeId
  }, [activeId])
  const [isLoading, setIsLoading] = useState(false)
  const [initialLoading, setInitialLoading] = useState(true)
  const [streamingContent, setStreamingContent] = useState('')
  const [streamingTools, setStreamingTools] = useState<ToolInvocation[]>([])
  const [streamingSources, setStreamingSources] = useState<SourceRef[]>([])
  const [streamContext, setStreamContext] = useState<ContextInfo | null>(null)
  const [sidebarOpen, setSidebarOpen] = useState(false)
  const [memoryOpen, setMemoryOpen] = useState(false)
  const [model, setModel] = useState(AVAILABLE_MODELS[0].id)
  const [theme, setTheme] = useState<'dark' | 'light'>('dark')
  const [localAgent, setLocalAgent] = useState<boolean | null>(null)
  const [autoSpeak, setAutoSpeak] = useState(false)
  // Escena 3D del Countach: flag OFF por defecto (localStorage `aria_3d_enabled`).
  const [threeDEnabled, setThreeDEnabled] = useState(false)
  // Por qué la escena está o no visible (para el tooltip del toggle 3D).
  const [threeDStatus, setThreeDStatus] = useState<SceneStatus>('off')
  const [modelNotice, setModelNotice] = useState<string | null>(null)
  const [quotaUntil, setQuotaUntil] = useState<string | null>(null)
  const [quotaTick, setQuotaTick] = useState(0)
  const [githubOpen, setGithubOpen] = useState(false)
  const [notesOpen, setNotesOpen] = useState(false)
  // Confirmaciones humanas pendientes (FASE 4): herramientas sensibles que el
  // modelo pidió pero que no se ejecutan hasta que el usuario acepte el modal.
  const [pendingConfirmations, setPendingConfirmations] = useState<ConfirmationRequest[]>([])
  const [confirmBusy, setConfirmBusy] = useState(false)
  // Espejo de conversaciones y parches de confirmación: si el usuario confirma
  // mientras el turno aún se está guardando, el parche no se pierde.
  const conversationsRef = useRef<Conversation[]>([])
  const toolPatchesRef = useRef<Map<string, Partial<ToolInvocation>>>(new Map())
  useEffect(() => {
    conversationsRef.current = conversations
  }, [conversations])
  const [headerMenuOpen, setHeaderMenuOpen] = useState(false)
  const [rescueVisible, setRescueVisible] = useState(false)
  const abortRef = useRef<AbortController | null>(null)
  const headerMenuRef = useRef<HTMLDivElement>(null)
  // Título original de la pestaña (lo captura el primer streaming para restaurarlo).
  const defaultTitleRef = useRef<string | null>(null)
  // Saldo de cuota del día (FASE 3.3): neuronas Workers AI + estado Groq.
  const { quota, refresh: refreshQuota } = useQuota()
  // Voz de salida (TTS). `prime` desbloquea la síntesis en iOS durante un gesto.
  const { speak, stop: stopSpeech, prime } = useTTS()

  // Cargar las conversaciones al arrancar. El acceso ya está resuelto por
  // el Basic Auth del Worker antes de que la petición llegue a Next.
  useEffect(() => {
    getConversations()
      .then((stored) => {
        setConversations(stored)
        if (stored.length > 0) {
          setActiveId((prev) => prev ?? stored[0].id)
          // Recién arrancado, sin conversación activa todavía: restaurar su borrador.
          if (!activeIdRef.current) setInput(loadDraft(stored[0].id))
        }
      })
      .catch(() => {
        // Si falla, igual dejamos entrar en vez de quedar cargando para siempre.
      })
      .finally(() => setInitialLoading(false))

    // Pre-index the Obsidian vault on startup (best-effort)
    apiFetch('/api/vault/index', { method: 'GET' }).catch(() => {})
  }, [])

  // Apply theme
  useEffect(() => {
    document.documentElement.classList.toggle('light', theme === 'light')
  }, [theme])

  // Cerrar el menú móvil del header al tocar fuera de él.
  useEffect(() => {
    if (!headerMenuOpen) return
    const onClick = (e: MouseEvent) => {
      if (headerMenuRef.current && !headerMenuRef.current.contains(e.target as Node)) {
        setHeaderMenuOpen(false)
      }
    }
    document.addEventListener('mousedown', onClick)
    return () => document.removeEventListener('mousedown', onClick)
  }, [headerMenuOpen])

  // Si el arranque se demora demasiado (p. ej. un service worker viejo dejó la
  // app a medio cargar), ofrecemos una salida que limpia y recarga.
  useEffect(() => {
    const t = setTimeout(() => setRescueVisible(true), 8000)
    return () => clearTimeout(t)
  }, [])

  // Red de seguridad: pase lo que pase, no quedarse atascado en la pantalla de
  // carga. Si a los 12 s seguimos arrancando, entramos igual.
  useEffect(() => {
    const t = setTimeout(() => setInitialLoading(false), 12_000)
    return () => clearTimeout(t)
  }, [])

  // Marca de "la app ya arrancó" para el aviso de emergencia del HTML. Si está,
  // ocultamos ese aviso por si había aparecido mientras cargaba.
  useEffect(() => {
    if (initialLoading) return
    ;(window as Window & { __ariaBooted?: boolean }).__ariaBooted = true
    const el = document.getElementById('aria-boot-fallback')
    if (el) el.style.display = 'none'
  }, [initialLoading])

  // Preferencia de voz: persistente entre recargas.
  useEffect(() => {
    setAutoSpeak(localStorage.getItem('aria_autospeak') === '1')
  }, [])
  useEffect(() => {
    localStorage.setItem('aria_autospeak', autoSpeak ? '1' : '0')
  }, [autoSpeak])

  // Aviso de auto-cambio de modelo: se oculta solo a los pocos segundos.
  useEffect(() => {
    if (!modelNotice) return
    const id = setTimeout(() => setModelNotice(null), 9000)
    return () => clearTimeout(id)
  }, [modelNotice])

  // Banner de cuota: cuenta regresiva persistente hasta que la cuota vuelve.
  // Se re-renderiza cada 15 s para actualizar el "Xh Ym" (pausado con la
  // pestaña oculta, T3) y se autolimpia unos segundos tras el restablecimiento.
  usePausableInterval(() => setQuotaTick((t) => t + 1), quotaUntil ? 15_000 : null)
  useEffect(() => {
    if (!quotaUntil) return
    const ms = Date.parse(quotaUntil) - Date.now()
    const id = setTimeout(() => setQuotaUntil(null), Math.max(ms, 0) + 8000)
    return () => clearTimeout(id)
  }, [quotaUntil])

  // Detectar si el agente local está corriendo (para abrir apps en el PC).
  // Se revalida cada 30 s —pausado con la pestaña oculta (T3)— por si el
  // usuario lo arranca o lo cierra.
  const checkLocalAgentNow = useCallback(async () => {
    setLocalAgent(await checkLocalAgent())
  }, [])
  useEffect(() => {
    void checkLocalAgentNow()
  }, [checkLocalAgentNow])
  usePausableInterval(() => void checkLocalAgentNow(), 30_000)

  // `open_app` lo ejecuta el navegador contra el agente local, no el servidor.
  const runLocalTool = useCallback(async (tool: ToolInvocation, events: ToolInvocation[]) => {
    if (tool.name !== 'open_app' || tool.status !== 'done') return
    // Solo si el servidor delegó la apertura: con ARIA_SAFE_MODE=1 devuelve un
    // error y el navegador NO debe abrir nada.
    let delegated = false
    try {
      delegated = JSON.parse(tool.result ?? '')?.status === 'delegated_to_local_agent'
    } catch {
      delegated = false
    }
    if (!delegated) return
    const app = typeof tool.args.app === 'string' ? tool.args.app : ''
    const target = typeof tool.args.args === 'string' ? tool.args.args : undefined

    // `open_app` puede abrir cualquier cosa en el PC: el usuario autoriza cada
    // llamada viendo la app y los argumentos exactos que propone el modelo.
    if (typeof window !== 'undefined') {
      const argsLabel = target === undefined ? 'sin argumentos' : `argumentos: ${JSON.stringify(target)}`
      const approved = window.confirm(`¿Autorizas abrir "${app}"?\n\n${argsLabel}`)
      if (!approved) {
        tool.result = 'El usuario no autorizó abrir esta aplicación.'
        tool.status = 'error'
        setStreamingTools([...events])
        return
      }
    }

    let result = await openAppLocally(app, target)

    // El agente pide un token que la app aún no tiene: se lo pedimos una vez y
    // lo guardamos en el navegador (sin recompilar).
    if (!result.ok && result.needsToken && typeof window !== 'undefined') {
      const token = window.prompt('El agente local exige un token. Pega el ARIA_LOCAL_TOKEN:')
      if (token?.trim()) {
        saveLocalToken(token)
        result = await openAppLocally(app, target)
      }
    }

    tool.result = result.message
    tool.status = result.ok ? 'done' : 'error'
    setStreamingTools([...events])
  }, [])

  // Refleja el resultado de una confirmación en el estado de streaming y en la
  // conversación guardada (si el turno ya terminó), y persiste el cambio.
  const patchToolEverywhere = useCallback(
    (convId: string, token: string, patch: Partial<ToolInvocation>) => {
      toolPatchesRef.current.set(token, {
        ...toolPatchesRef.current.get(token),
        ...patch,
      })
      setStreamingTools((prev) =>
        prev.map((t) => (t.confirmation_token === token ? { ...t, ...patch } : t)),
      )
      const target = conversationsRef.current.find((c) => c.id === convId)
      if (!target) return
      const result = applyToolPatchesToMessages(target.messages, toolPatchesRef.current)
      if (!result.changed) return
      const updatedAt = new Date()
      conversationsRef.current = conversationsRef.current.map((c) =>
        c.id === convId ? { ...c, messages: result.messages, updatedAt } : c,
      )
      setConversations((prev) =>
        prev.map((c) => (c.id === convId ? { ...c, messages: result.messages, updatedAt } : c)),
      )
      void updateConversation(convId, { messages: result.messages }).catch(() => {})
    },
    [],
  )

  const resolveConfirmation = useCallback(
    async (pending: ConfirmationRequest, mode: 'confirm' | 'cancel') => {
      const tool = pending.tool
      const token = tool.confirmation_token
      const removePending = () =>
        setPendingConfirmations((prev) => prev.filter((p) => p.tool !== tool))
      if (!token) {
        removePending()
        return
      }
      if (mode === 'cancel') {
        const patch: Partial<ToolInvocation> = {
          result: 'El usuario canceló la acción.',
          status: 'rejected',
        }
        Object.assign(tool, patch)
        patchToolEverywhere(pending.convId, token, patch)
        removePending()
        return
      }
      if (confirmBusy) return
      setConfirmBusy(true)
      let patch: Partial<ToolInvocation> = {
        result: JSON.stringify({ error: 'No se pudo confirmar la acción.' }),
        status: 'error',
      }
      try {
        const res = await apiFetch('/api/tools/confirm', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            name: tool.name,
            args: tool.args,
            token,
            conversationId: pending.convId,
          }),
        })
        const data = (await res.json().catch(() => ({}))) as {
          ok?: boolean
          result?: string
          error?: string
        }
        if (!res.ok) {
          patch = {
            result: JSON.stringify({ error: data.error || `Error ${res.status}` }),
            status: 'error',
          }
        } else {
          const result =
            typeof data.result === 'string' ? data.result : JSON.stringify(data.result ?? {})
          let isError = data.ok === false
          try {
            const parsed = JSON.parse(result)
            if (parsed && typeof parsed === 'object' && 'error' in parsed && parsed.error) {
              isError = true
            }
          } catch {
            /* resultado no JSON */
          }
          patch = { result, status: isError ? 'error' : 'done' }
        }
      } catch (err) {
        patch = {
          result: JSON.stringify({
            error: `No se pudo confirmar la acción: ${err instanceof Error ? err.message : String(err)}`,
          }),
          status: 'error',
        }
      } finally {
        setConfirmBusy(false)
      }
      Object.assign(tool, patch)
      patchToolEverywhere(pending.convId, token, patch)
      removePending()
    },
    [confirmBusy, patchToolEverywhere],
  )

  const activeConversation = conversations.find((c) => c.id === activeId) || null

  const handleNew = useCallback(async () => {
    try {
      const conv = await createConversation(model)
      setConversations((prev) => [conv, ...prev])
      setActiveId(conv.id)
      setInput('')
      setSidebarOpen(false)
    } catch (err) {
      console.error('Error creating conversation:', err)
    }
  }, [model])

  const handleSelect = useCallback((id: string) => {
    setActiveId(id)
    setInput(loadDraft(id))
    setSidebarOpen(false)
  }, [])

  const handleDelete = useCallback(
    async (id: string) => {
      if (!window.confirm('¿Eliminar esta conversación?')) return
      try {
        await deleteConversation(id)
        const wasActive = activeId === id
        saveDraft(id, '')
        setConversations((prev) => {
          const updated = prev.filter((c) => c.id !== id)
          return updated
        })
        setActiveId((prev) => (prev === id ? null : prev))
        // Si se borraba la conversación activa, volvemos al inicio con su borrador.
        if (wasActive) setInput(loadDraft(null))
      } catch (err) {
        console.error('Error deleting conversation:', err)
      }
    },
    [activeId],
  )

  // Keyboard shortcuts
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setSidebarOpen(false)
      if ((e.ctrlKey || e.metaKey) && e.key === 'n') {
        e.preventDefault()
        handleNew()
      }
    }
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [handleNew])

  // Turno compartido de chat: envío y regeneración hacen lo mismo después de
  // preparar la conversación (armar mensajes, trims, estado). Antes esto vivía
  // duplicado en handleSubmit y handleRegenerate (~110 líneas casi idénticas).
  const runChatTurn = useCallback(
    async (opts: { convId: string; history: Message[]; model: string }): Promise<void> => {
      const { convId, history, model } = opts

      setIsLoading(true)
      setStreamingContent('')
      setStreamingTools([])
      setStreamingSources([])
      setStreamContext(null)

      const apiMessages = history.map((m) => ({ role: m.role, content: m.content }))

      try {
        abortRef.current = new AbortController()

        const result = await streamChat({
          messages: apiMessages,
          model,
          conversationId: convId,
          signal: abortRef.current.signal,
          onContent: setStreamingContent,
          onTool: (tool, all) => {
            setStreamingTools([...all])
            if (tool.name === 'open_app') void runLocalTool(tool, all)
            if (tool.status === 'pending_confirmation' && tool.confirmation_token) {
              const token = tool.confirmation_token
              setPendingConfirmations((prev) =>
                prev.some((p) => p.tool.confirmation_token === token)
                  ? prev
                  : [...prev, { convId, tool }],
              )
            }
          },
          onSources: (sources) => setStreamingSources(sources),
          onContext: (ctx) => setStreamContext(ctx),
          onFallback: (from, to, reason) => {
            const fromName = AVAILABLE_MODELS.find((m) => m.id === from)?.name ?? from
            const toName = AVAILABLE_MODELS.find((m) => m.id === to)?.name ?? to
            setModelNotice(
              reason === 'no_tools'
                ? `🔄 ${fromName} no ejecuta herramientas. Pasé a ${toName} para poder hacerlo.`
                : reason === 'quota'
                  ? `🔄 ${fromName} se quedó sin cuota. Pasé a ${toName}.`
                  : `🔄 ${fromName} no pudo responder. Pasé a ${toName}.`,
            )
          },
          onQuota: (until) => setQuotaUntil(until),
        })

        if (result.switchedFrom) setModel(result.model)
        // La cuota del día bajó: refrescar el badge del header.
        void refreshQuota()

        // Nunca guardar/mostrar un assistant vacío: si el modelo no devolvió
        // texto, es un turno fallido y debe quedar como error reintentable.
        if (!result.content.trim()) {
          throw new Error('El modelo no devolvió una respuesta. Reintenta o cambia de modelo.')
        }

        const assistantMessage: Message = {
          id: uuidv4(),
          role: 'assistant',
          content: result.content,
          createdAt: new Date(),
          model: result.model,
          tools:
            result.tools.length > 0
              ? applyPatchesToTools(result.tools, toolPatchesRef.current)
              : undefined,
          sources: result.sources.length > 0 ? result.sources : undefined,
          ...(result.context ? { context: result.context } : {}),
        }

        const finalMessages = [...history, assistantMessage]
        try {
          let updated = await updateConversation(convId, {
            messages: finalMessages,
            model: result.model,
          })
          // Alguna confirmación pudo resolverse mientras se guardaba el turno.
          const patched = applyToolPatchesToMessages(updated.messages, toolPatchesRef.current)
          if (patched.changed) {
            try {
              updated = await updateConversation(convId, { messages: patched.messages })
            } catch {
              updated = { ...updated, messages: patched.messages }
            }
          }
          setConversations((prev) =>
            prev.map((c) => (c.id === convId ? updated : c))
          )
        } catch {
          setConversations((prev) =>
            prev.map((c) => {
              if (c.id !== convId) return c
              return { ...c, messages: finalMessages, updatedAt: new Date() }
            })
          )
        }

        // Voz: se lee la respuesta final (no el streaming, que sería entrecortado).
        if (autoSpeak && result.content.trim()) speak(result.content)
      } catch (err: unknown) {
        if (err instanceof Error && err.name === 'AbortError') {
          // Stream cortado a mitad: conservar lo que ya se generó.
          if (streamingContent || streamingTools.length > 0 || streamingSources.length > 0) {
            const partialMessage: Message = {
              id: uuidv4(),
              role: 'assistant',
              content: streamingContent,
              createdAt: new Date(),
              model,
              tools: streamingTools.length > 0 ? streamingTools : undefined,
              sources: streamingSources.length > 0 ? streamingSources : undefined,
              ...(streamContext ? { context: streamContext } : {}),
            }
            setConversations((prev) =>
              prev.map((c) => {
                if (c.id !== convId) return c
                return {
                  ...c,
                  messages: [...c.messages, partialMessage],
                  updatedAt: new Date(),
                }
              })
            )
          }
          return
        }

        // El turno ya estaba en el estado local pero todavía no en el servidor
        // (solo se guarda al terminar). En caso de error se persiste igual,
        // usuario + error, para que un recargue no se lleve el mensaje.
        const errorMessage: Message = {
          id: uuidv4(),
          role: 'assistant',
          content: `${ERROR_MESSAGE_PREFIX} ${err instanceof Error ? err.message : 'No se pudo conectar con la API. Verifica tu GROQ_API_KEY en el archivo .env.local'}`,
          createdAt: new Date(),
        }
        const failedMessages = [...history, errorMessage]
        try {
          const updated = await updateConversation(convId, { messages: failedMessages })
          setConversations((prev) =>
            prev.map((c) => (c.id === convId ? updated : c))
          )
        } catch {
          setConversations((prev) =>
            prev.map((c) => {
              if (c.id !== convId) return c
              return { ...c, messages: failedMessages, updatedAt: new Date() }
            })
          )
        }
      } finally {
        setIsLoading(false)
        setStreamingContent('')
        setStreamingTools([])
        setStreamingSources([])
        setStreamContext(null)
        abortRef.current = null
      }
    },
    [
      streamingContent,
      streamingTools,
      streamingSources,
      streamContext,
      runLocalTool,
      autoSpeak,
      speak,
      refreshQuota,
    ],
  )

  const handleSubmit = useCallback(async () => {
    const content = input.trim()
    if (!content || isLoading) return
    // Gesto del usuario (clic/Enter) → desbloquea la voz en iOS antes del fetch.
    if (autoSpeak) prime()

    let convId = activeId
    let existingMessages: Message[] = []
    let conv = conversations.find((c) => c.id === convId)
    if (!conv) {
      try {
        const newConv = await createConversation(model)
        setConversations((prev) => [newConv, ...prev])
        convId = newConv.id
        setActiveId(convId)
        conv = newConv
      } catch {
        return
      }
    }
    existingMessages = conv.messages

    const userMessage: Message = {
      id: uuidv4(),
      role: 'user',
      content,
      createdAt: new Date(),
    }

    const isFirst = existingMessages.length === 0
    const updatedMessages = [...existingMessages, userMessage]

    setConversations((prev) =>
      prev.map((c) => {
        if (c.id !== convId) return c
        return {
          ...c,
          title: isFirst ? generateTitle(content) : c.title,
          messages: updatedMessages,
          updatedAt: new Date(),
        }
      })
    )
    setInput('')
    // El texto ya pasó a la conversación: el borrador del input se agota.
    saveDraft(activeId, '')

    void runChatTurn({ convId: convId!, history: updatedMessages, model })
  }, [input, isLoading, activeId, conversations, model, autoSpeak, prime, runChatTurn])

  const handleStop = useCallback(() => {
    abortRef.current?.abort()
  }, [])

  const handleRegenerate = useCallback(async (messageId?: string) => {
    if (!activeConversation || isLoading) return
    const msgs = activeConversation.messages
    if (msgs.length < 2) return
    if (autoSpeak) prime()

    // Sin id: regenerar la última respuesta. Con id: reintentar un turno
    // fallido, descartando desde su mensaje de error en adelante.
    const idx = messageId ? msgs.findIndex((m) => m.id === messageId) : msgs.length - 1
    if (idx < 1) return
    const trimmed = msgs.slice(0, idx)
    const convId = activeConversation.id

    setConversations((prev) =>
      prev.map((c) => {
        if (c.id !== convId) return c
        return { ...c, messages: trimmed, updatedAt: new Date() }
      })
    )

    const lastUser = trimmed[trimmed.length - 1]
    if (!lastUser || lastUser.role !== 'user') return

    void runChatTurn({ convId, history: trimmed, model: activeConversation.model })
  }, [activeConversation, isLoading, autoSpeak, prime, runChatTurn])

  const handleSuggestion = (text: string) => {
    setInput(text)
    saveDraft(activeId, text)
  }

  // La pestaña refleja el chat: «ARIA escribiendo…» mientras responde y vuelve
  // al título normal al terminar o cancelar (sin pisar el del layout).
  useEffect(() => {
    if (!isLoading) return
    defaultTitleRef.current = defaultTitleRef.current ?? document.title
    document.title = 'ARIA escribiendo…'
    return () => {
      document.title = defaultTitleRef.current ?? 'ARIA - AI Assistant'
    }
  }, [isLoading])

  const handleInputChange = useCallback(
    (value: string) => {
      setInput(value)
      saveDraft(activeId, value)
    },
    [activeId],
  )

  const toggleAutoSpeak = useCallback(() => {
    const next = !autoSpeak
    setAutoSpeak(next)
    if (next) prime()
    else stopSpeech()
  }, [autoSpeak, prime, stopSpeech])

  // Lee el flag 3D al montar y lo conmuta desde el header (opt-in, sin recargar).
  useEffect(() => {
    try {
      setThreeDEnabled(localStorage.getItem('aria_3d_enabled') === '1')
    } catch {
      setThreeDEnabled(false)
    }
  }, [])

  const toggleThreeDEnabled = useCallback(() => {
    setThreeDEnabled((prev) => {
      const next = !prev
      try {
        localStorage.setItem('aria_3d_enabled', next ? '1' : '0')
      } catch {
        // sin localStorage (modo privado): el flag dura solo la sesión
      }
      return next
    })
  }, [])

  const handleExportMarkdown = () => {
    if (!activeConversation) return
    const { title, messages, model } = activeConversation

    const lines: string[] = []
    lines.push(`# ${title}`)
    lines.push('')
    lines.push(`- **Conversación con ARIA** — Modelo: \`${model}\``)
    lines.push(`- **Exportada:** ${new Date().toLocaleString('es-ES')}`)
    lines.push(`- **Mensajes:** ${messages.length}`)
    lines.push('')
    lines.push('---')
    lines.push('')

    for (const msg of messages) {
      const author = msg.role === 'user' ? '## 👤 Usuario' : '## 🤖 ARIA'
      lines.push(author)
      lines.push('')
      if (msg.tools && msg.tools.length > 0) {
        lines.push('### Herramientas usadas')
        lines.push('')
        for (const tool of msg.tools) {
          lines.push(`- **${tool.name}** (${tool.status})`)
          lines.push(`  - Args: \`${JSON.stringify(tool.args)}\``)
          if (tool.result) {
            lines.push(`  - Resultado: \`${tool.result.slice(0, 300)}${tool.result.length > 300 ? '…' : ''}\``)
          }
        }
        lines.push('')
      }
      if (msg.sources && msg.sources.length > 0) {
        lines.push('### Fuentes del cerebro usadas')
        lines.push('')
        for (const src of msg.sources) {
          const pct = Math.round(Math.min(1, Math.max(0, src.score)) * 100)
          lines.push(`- **${src.title ?? src.kind}** (${pct}%)`)
          if (src.snippet) lines.push(`  - ${src.snippet.slice(0, 300)}`)
        }
        lines.push('')
      }
      lines.push(msg.content)
      lines.push('')
    }

    const safeTitle = title.replace(/[\\/:*?"<>|]/g, '-').slice(0, 60) || 'conversacion'
    downloadBlob(new Blob([lines.join('\n')], { type: 'text/markdown;charset=utf-8' }), `ARIA-${safeTitle}.md`)
  }

  // Salida de emergencia: desregistra el service worker, borra cachés y recarga.
  const hardReset = async () => {
    try {
      if ('serviceWorker' in navigator) {
        const regs = await navigator.serviceWorker.getRegistrations()
        await Promise.all(regs.map((r) => r.unregister()))
      }
      if (typeof caches !== 'undefined') {
        const keys = await caches.keys()
        await Promise.all(keys.map((k) => caches.delete(k)))
      }
    } catch {
      // Aunque algo falle, recargamos igual.
    }
    window.location.reload()
  }

  if (initialLoading) {
    return (
      <div className="relative flex h-dvh items-center justify-center" style={{ background: 'var(--app-bg)' }}>
        <CountachViewer neuralOpacity={0.35} enabled={threeDEnabled} onStatusChange={setThreeDStatus} />
        <div className="relative z-10 flex flex-col items-center gap-3">
          <div
            className="flex items-center justify-center rounded-2xl"
            style={{
              width: 56,
              height: 56,
              background: 'radial-gradient(circle at 50% 40%, rgba(255,46,77,0.25), transparent 70%)',
              border: '1px solid rgba(255,46,77,0.3)',
              animation: 'pulse 1.8s ease-in-out infinite',
            }}
          >
            <AriaMark size={34} />
          </div>
          <span className="text-sm" style={{ color: 'var(--text-muted)' }}>Cargando conversaciones...</span>
          {rescueVisible && (
            <button
              onClick={hardReset}
              className="mt-2 text-xs px-3 py-1.5 rounded-xl transition hover:opacity-80 cursor-pointer"
              style={{
                color: 'var(--accent)',
                background: 'var(--accent-muted)',
                border: '1px solid rgba(255,46,77,0.3)',
              }}
            >
              ¿Tarda mucho? Recargar y limpiar caché
            </button>
          )}
        </div>
      </div>
    )
  }

  // Acciones secundarias del header. En pantallas grandes se ven como botones;
  // en móvil van dentro del menú "⋮" para que el header no se amontone.
  const headerActions = [
    {
      key: 'agent',
      label: 'Agente local',
      title: localAgent
        ? 'Agente local conectado: ARIA puede abrir apps en tu PC'
        : 'Agente local desconectado: ARIA no puede abrir apps en tu PC. Arráncalo con: node local-agent/aria-local-agent.mjs',
      icon: <span className="w-1.5 h-1.5 rounded-full" style={{ background: localAgent ? '#34d399' : '#6b7280' }} />,
      onClick: async () => setLocalAgent(await checkLocalAgent()),
      active: false,
      disabled: false,
    },
    {
      key: 'voice',
      label: 'Voz',
      title: autoSpeak ? 'Voz activada: ARIA lee sus respuestas en voz alta' : 'Leer las respuestas en voz alta',
      icon: autoSpeak ? <Volume2 size={14} /> : <VolumeX size={14} />,
      onClick: toggleAutoSpeak,
      active: autoSpeak,
      disabled: false,
    },
    ...(activeConversation && activeConversation.messages.length >= 2
      ? [
          {
            key: 'regen',
            label: 'Regenerar',
            title: 'Volver a generar la última respuesta',
            icon: <RefreshCw size={14} />,
            onClick: () => void handleRegenerate(),
            active: false,
            disabled: isLoading,
          },
        ]
      : []),
    ...(activeConversation && activeConversation.messages.length > 0
      ? [
          {
            key: 'export',
            label: 'Exportar',
            title: 'Exportar conversación a Markdown',
            icon: <Download size={14} />,
            onClick: handleExportMarkdown,
            active: false,
            disabled: false,
          },
        ]
      : []),
    {
      key: 'scene3d',
      label: '3D',
      title:
        threeDStatus === 'webgl'
          ? '3D no disponible: este navegador no soporta WebGL'
          : threeDStatus === 'init-failed'
            ? '3D no disponible: la escena no pudo iniciar'
            : threeDStatus === 'static'
              ? 'Escena 3D sin animación: tu sistema tiene "reducir movimiento" activado (clic para volver al fondo)'
              : threeDEnabled
                ? 'Escena 3D del Countach activada: clic para volver al fondo de red neuronal'
                : 'Escena 3D del Countach desactivada por defecto: clic para activarla',
      icon: <Box size={14} />,
      onClick: toggleThreeDEnabled,
      active: threeDEnabled,
      disabled: false,
    },
    {
      key: 'github',
      label: 'Repositorios',
      title: 'Repositorios de GitHub y GitLab que ARIA puede leer y revisar',
      icon: <Github size={14} />,
      onClick: () => setGithubOpen(true),
      active: false,
      disabled: false,
    },
    {
      key: 'notes',
      label: 'Notas',
      title: 'Carpeta ARIA: notas guardadas en la nube, exportables a Obsidian',
      icon: <FileText size={14} />,
      onClick: () => setNotesOpen(true),
      active: false,
      disabled: false,
    },
  ]

  return (
    <div className="relative flex h-dvh overflow-hidden" style={{ background: 'var(--app-bg)' }}>
      <CountachViewer neuralOpacity={0.4} enabled={threeDEnabled} onStatusChange={setThreeDStatus} />
      <Sidebar
        conversations={conversations}
        activeId={activeId}
        onSelect={handleSelect}
        onNew={handleNew}
        onDelete={handleDelete}
        isOpen={sidebarOpen}
        onClose={() => setSidebarOpen(false)}
        theme={theme}
        onToggleTheme={() => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))}
        onOpenMemory={() => setMemoryOpen(true)}
      />

      {memoryOpen && <MemoryInspector open={memoryOpen} onClose={() => setMemoryOpen(false)} />}

      {githubOpen && <GithubRepos open={githubOpen} onClose={() => setGithubOpen(false)} />}

      {notesOpen && <NotesPanel open={notesOpen} onClose={() => setNotesOpen(false)} />}

      <ConfirmationModal
        request={pendingConfirmations[0] ?? null}
        busy={confirmBusy}
        onConfirm={() => {
          const pending = pendingConfirmations[0]
          if (pending) void resolveConfirmation(pending, 'confirm')
        }}
        onCancel={() => {
          const pending = pendingConfirmations[0]
          if (pending) void resolveConfirmation(pending, 'cancel')
        }}
      />

      <div className="relative z-10 flex flex-col flex-1 min-w-0 h-full">
        <header
          className="flex items-center justify-between gap-2 px-4 py-3 flex-shrink-0 safe-top"
          style={{ borderBottom: '1px solid var(--border)', background: 'var(--surface-1)' }}
        >
          <div className="flex items-center gap-3 min-w-0">
            <button
              onClick={() => setSidebarOpen(true)}
              className="lg:hidden w-8 h-8 flex items-center justify-center rounded-xl hover:opacity-70 transition cursor-pointer"
              style={{ color: 'var(--text-secondary)' }}
            >
              <Menu size={16} />
            </button>
            <span className="text-sm font-medium truncate" style={{ color: 'var(--text-secondary)' }}>
              {activeConversation?.title || 'ARIA — AI Assistant'}
            </span>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2 flex-shrink-0">
            {/* Acciones secundarias: visibles desde md; en móvil van al menú ⋮. */}
            <div className="hidden md:flex items-center gap-2">
              {headerActions.map((a) => (
                <button
                  key={a.key}
                  onClick={a.onClick}
                  disabled={a.disabled}
                  title={a.title}
                  className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl text-xs transition hover:opacity-70 disabled:opacity-40"
                  style={{
                    color: a.active ? 'var(--accent)' : 'var(--text-muted)',
                    background: a.active ? 'var(--accent-muted)' : 'var(--surface-2)',
                    border: '1px solid var(--border)',
                  }}
                >
                  {a.icon}
                  <span className="hidden lg:inline">{a.label}</span>
                </button>
              ))}
            </div>

            <QuotaBadge quota={quota} />
            <ModelSelector value={model} onChange={setModel} />
            <InstallButton />

            <div ref={headerMenuRef} className="relative md:hidden">
              <button
                onClick={() => setHeaderMenuOpen((o) => !o)}
                aria-label="Más opciones"
                aria-expanded={headerMenuOpen}
                className="w-8 h-8 flex items-center justify-center rounded-xl transition hover:opacity-70"
                style={{
                  color: 'var(--text-secondary)',
                  background: 'var(--surface-2)',
                  border: '1px solid var(--border)',
                }}
              >
                <MoreVertical size={15} />
              </button>
              {headerMenuOpen && (
                <div
                  className="absolute right-0 top-full mt-2 w-56 rounded-2xl p-1.5 z-[70] animate-fade-in"
                  style={{
                    background: 'var(--surface-1)',
                    border: '1px solid var(--border)',
                    boxShadow: '0 16px 48px rgba(0,0,0,0.55)',
                  }}
                >
                  {headerActions.map((a) => (
                    <button
                      key={a.key}
                      onClick={() => {
                        setHeaderMenuOpen(false)
                        a.onClick()
                      }}
                      disabled={a.disabled}
                      className="w-full flex items-center gap-2.5 px-3 py-2.5 rounded-xl text-sm text-left transition hover:opacity-80 disabled:opacity-40"
                      style={{
                        color: a.active ? 'var(--accent)' : 'var(--text-primary)',
                        background: a.active ? 'var(--accent-muted)' : 'transparent',
                      }}
                    >
                      {a.icon}
                      {a.label}
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
        </header>

        {modelNotice && (
          <div
            className="flex items-center gap-2 px-4 py-2 text-xs flex-shrink-0"
            style={{
              background: 'var(--accent-muted)',
              color: 'var(--accent)',
              borderBottom: '1px solid var(--border)',
            }}
          >
            <span className="flex-1">{modelNotice}</span>
            <button
              onClick={() => setModelNotice(null)}
              className="hover:opacity-70"
              aria-label="Cerrar aviso"
            >
              <X size={13} />
            </button>
          </div>
        )}

        {quotaUntil && (
          <div
            className="flex items-center gap-2 px-4 py-2 text-xs flex-shrink-0"
            style={{
              background: 'var(--accent-muted)',
              color: 'var(--accent)',
              borderBottom: '1px solid var(--border)',
            }}
          >
            <span className="flex-1">
              {Date.parse(quotaUntil) > Date.now() ? (
                <>
                  ⏳ La cuota diaria de Groq está agotada. Sigo respondiendo con
                  el modelo de reserva gratuito (Workers AI). Se recupera en{' '}
                  {formatRemaining(Date.parse(quotaUntil) - Date.now())}.
                </>
              ) : (
                <>✅ Se restableció la cuota diaria. ARIA vuelve a trabajar con Groq.</>
              )}
            </span>
            <button
              onClick={() => setQuotaUntil(null)}
              className="hover:opacity-70"
              aria-label="Cerrar aviso de cuota"
            >
              <X size={13} />
            </button>
          </div>
        )}

        <ChatContainer
          messages={activeConversation?.messages || []}
          isLoading={isLoading}
          streamingContent={streamingContent}
          streamingTools={streamingTools}
          streamingSources={streamingSources}
          streamingContext={streamContext}
          currentModel={model}
          onSuggestion={handleSuggestion}
          onRetry={handleRegenerate}
        />

        <div
          className="flex-shrink-0 px-4 pt-3 safe-bottom"
          style={{ background: 'var(--surface-1)', borderTop: '1px solid var(--border)' }}
        >
          <div className="max-w-3xl mx-auto">
            <ChatInput
              value={input}
              onChange={handleInputChange}
              onSubmit={handleSubmit}
              onStop={handleStop}
              isLoading={isLoading}
            />
            <p className="text-center text-xs mt-2" style={{ color: 'var(--text-muted)' }}>
              ARIA puede cometer errores. Verifica información importante.
            </p>
          </div>
        </div>
      </div>
    </div>
  )
}
