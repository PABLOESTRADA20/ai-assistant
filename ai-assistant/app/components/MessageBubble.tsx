// app/components/MessageBubble.tsx
'use client'

import { lazy, Suspense, useState } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { Brain, Copy, Check, User, Sparkles, Volume2, VolumeX, RotateCcw, X } from 'lucide-react'
import { Message, MemoryConflict } from '@/app/types'
import { useTTS } from '@/app/hooks/useTTS'
import { isErrorContent } from '@/app/lib/error-message'
import { apiFetch } from '@/app/lib/auth-client'
import {
  MEMORY_CATEGORY_LABELS as CATEGORY_LABELS,
  MEMORY_CATEGORY_VALUES as CATEGORIES,
  MEMORY_CONTENT_MAX,
  MEMORY_DEFAULT_IMPORTANCE,
} from '@/app/lib/memory-meta'
import MemoryConflicts from './MemoryConflicts'
import ToolCard from './ToolCard'
import SourceChips from './SourceChips'
import clsx from 'clsx'

// Highlighter perezoso: vive en su propio chunk y solo se descarga cuando
// aparece un bloque de código (crédito: T2 de la fase de rendimiento).
const CodeHighlighter = lazy(() => import('./CodeHighlighter'))

interface Props {
  message: Message
  isStreaming?: boolean
  /** Reintenta el turno fallido al que pertenece este mensaje de error. */
  onRetry?: () => void
}

function CopyButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false)

  const handleCopy = async () => {
    await navigator.clipboard.writeText(text)
    setCopied(true)
    setTimeout(() => setCopied(false), 2000)
  }

  return (
    <button
      onClick={handleCopy}
      className="flex items-center gap-1.5 px-2 py-1 rounded text-xs transition-all duration-200"
      style={{
        color: copied ? '#4ade80' : 'var(--text-muted)',
        background: copied ? 'rgba(74,222,128,0.1)' : 'var(--surface-3)',
      }}
    >
      {copied ? <Check size={11} /> : <Copy size={11} />}
      {copied ? 'Copiado' : 'Copiar'}
    </button>
  )
}

function CodeBlock({ language, code }: { language: string; code: string }) {
  return (
    <div className="rounded-xl overflow-hidden my-3" style={{ border: '1px solid var(--border)' }}>
      <div
        className="flex items-center justify-between px-4 py-2.5"
        style={{ background: 'var(--surface-3)', borderBottom: '1px solid var(--border)' }}
      >
        <span className="text-xs font-medium" style={{ color: 'var(--text-muted)', fontFamily: 'var(--font-mono)' }}>
          {language || 'code'}
        </span>
        <CopyButton text={code} />
      </div>
      <Suspense
        fallback={
          <pre
            className="overflow-x-auto"
            style={{
              margin: 0,
              padding: '1rem',
              fontSize: '0.8125rem',
              lineHeight: '1.6',
              background: 'var(--surface-0)',
              fontFamily: 'var(--font-mono)',
            }}
          >
            <code>{code}</code>
          </pre>
        }
      >
        <CodeHighlighter language={language || ''} code={code} />
      </Suspense>
    </div>
  )
}

// ── Web Speech API TTS ──────────────────────────────────────────────────────
function SpeakButton({ text }: { text: string }) {
  const { speak, stop, speaking } = useTTS()
  const speechSupported = typeof window !== 'undefined' && 'speechSynthesis' in window

  const handleSpeak = () => {
    if (speaking) { stop(); return }
    speak(text)
  }

  if (!speechSupported) return null

  return (
    <button
      onClick={handleSpeak}
      title={speaking ? 'Detener lectura' : 'Leer en voz alta'}
      className="flex items-center gap-1 text-xs px-2 py-1 rounded-lg transition-all duration-200"
      style={{
        color: speaking ? 'var(--accent)' : 'var(--text-muted)',
        background: speaking ? 'var(--accent-muted)' : 'transparent',
      }}
    >
      {speaking ? <VolumeX size={11} /> : <Volume2 size={11} />}
      {speaking ? 'Detener' : 'Escuchar'}
    </button>
  )
}
// ────────────────────────────────────────────────────────────────────────────

/**
 * Editor para guardar una respuesta de ARIA como memoria.
 *
 * Usa el mismo contrato que el Inspector (`POST /api/memory`): valida el tope
 * de contenido, muestra conflictos y no cierra el panel hasta que el usuario
 * los revisa. El origen queda como `chat` para distinguirlo de lo manual.
 */
function MemoryEditor({ text, onClose }: { text: string; onClose: () => void }) {
  const [content, setContent] = useState(text)
  const [category, setCategory] = useState('fact')
  const [importance, setImportance] = useState(MEMORY_DEFAULT_IMPORTANCE)
  const [saving, setSaving] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [conflicts, setConflicts] = useState<MemoryConflict[]>([])

  const save = async () => {
    const trimmed = content.trim()
    if (!trimmed || saving) return
    if (trimmed.length > MEMORY_CONTENT_MAX) {
      setError(`Máximo ${MEMORY_CONTENT_MAX} caracteres`)
      return
    }
    setSaving(true)
    setError(null)
    setNotice(null)
    setConflicts([])
    try {
      const res = await apiFetch('/api/memory', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          content: trimmed,
          type: 'long_term',
          category,
          importance,
          source: 'chat',
        }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        throw new Error(typeof data.error === 'string' ? data.error : 'No se pudo guardar')
      }
      const nextConflicts = Array.isArray(data.conflicts) ? data.conflicts : []
      setConflicts(nextConflicts)
      setNotice(
        data.merged
          ? 'Ya existía una memoria casi idéntica; se reforzó'
          : typeof data.warning === 'string'
            ? data.warning
            : nextConflicts.length > 0
              ? 'Guardado. Revisá la posible contradicción.'
              : 'Guardado en memoria',
      )
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Error al guardar')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div
      className="w-full max-w-md flex flex-col gap-2 p-2.5 rounded-xl text-xs"
      style={{ background: 'var(--surface-2)', border: '1px solid var(--border)' }}
    >
      <div className="flex items-center gap-1.5 font-medium" style={{ color: 'var(--text-secondary)' }}>
        <Brain size={12} style={{ color: 'var(--accent)' }} />
        Guardar en memoria
        <button
          onClick={onClose}
          className="ml-auto w-5 h-5 rounded flex items-center justify-center transition hover:opacity-70"
          style={{ color: 'var(--text-muted)' }}
          title="Cerrar"
        >
          <X size={11} />
        </button>
      </div>

      <textarea
        value={content}
        onChange={(e) => setContent(e.target.value)}
        rows={3}
        maxLength={MEMORY_CONTENT_MAX}
        placeholder="Qué debe recordar ARIA…"
        className="px-2.5 py-2 rounded-lg text-xs outline-none resize-none"
        style={{
          background: 'var(--surface-1)',
          border: '1px solid var(--border)',
          color: 'var(--text-primary)',
        }}
      />

      <div className="flex items-center gap-2 flex-wrap">
        <select
          value={category}
          onChange={(e) => setCategory(e.target.value)}
          className="px-2 py-1 rounded-lg text-xs outline-none"
          style={{ background: 'var(--surface-1)', border: '1px solid var(--border)', color: 'var(--text-primary)' }}
        >
          {CATEGORIES.map((c) => (
            <option key={c} value={c}>{CATEGORY_LABELS[c] ?? c}</option>
          ))}
        </select>
        <label className="flex items-center gap-1.5" style={{ color: 'var(--text-muted)' }}>
          Importancia
          <input
            type="range"
            min={0}
            max={1}
            step={0.05}
            value={importance}
            onChange={(e) => setImportance(Number(e.target.value))}
          />
          {importance.toFixed(2)}
        </label>
        <span className="text-[10px] ml-auto" style={{ color: 'var(--text-muted)' }}>
          {content.trim().length}/{MEMORY_CONTENT_MAX}
        </span>
        <button
          onClick={() => void save()}
          disabled={saving || !content.trim()}
          className="px-3 py-1 rounded-lg font-medium transition hover:opacity-80 disabled:opacity-40"
          style={{ background: 'var(--accent-muted)', color: 'var(--accent)' }}
        >
          {saving ? 'Guardando…' : 'Guardar'}
        </button>
      </div>

      {notice && (
        <div className="px-2.5 py-1.5 rounded-lg" style={{ background: 'var(--accent-muted)', color: 'var(--accent)' }}>
          {notice}
        </div>
      )}
      {error && (
        <div className="px-2.5 py-1.5 rounded-lg" style={{ background: 'rgba(248,113,113,0.12)', color: '#f87171' }}>
          {error}
        </div>
      )}
      {conflicts.length > 0 && (
        <MemoryConflicts
          conflicts={conflicts}
          onArchived={(id) => setConflicts((prev) => prev.filter((c) => c.id !== id))}
        />
      )}
    </div>
  )
}

export default function MessageBubble({ message, isStreaming, onRetry }: Props) {
  const isUser = message.role === 'user'
  const [copied, setCopied] = useState(false)
  const [memoryOpen, setMemoryOpen] = useState(false)
  // Un turno fallido deja un mensaje de error de ARIA: ofrecemos reintentarlo.
  const showRetry = Boolean(onRetry) && !isUser && !isStreaming && isErrorContent(message.content)

  const handleCopyMessage = async () => {
    await navigator.clipboard.writeText(message.content)
    setCopied(true)
    setTimeout(() => setCopied(false), 2000)
  }

  return (
    <div
      className={clsx(
        'flex gap-3 w-full animate-slide-up',
        isUser ? 'flex-row-reverse' : 'flex-row'
      )}
    >
      {/* Avatar */}
      <div
        className="flex-shrink-0 w-8 h-8 rounded-full flex items-center justify-center mt-0.5"
        style={{
          background: isUser
            ? 'linear-gradient(135deg, #ff2e4d, #ff7a8c)'
            : 'linear-gradient(135deg, #1c1c22, #3a1420)',
          border: isUser ? 'none' : '1px solid var(--border)',
        }}
      >
        {isUser ? (
          <User size={14} style={{ color: '#fff' }} />
        ) : (
          <Sparkles size={14} style={{ color: 'var(--accent)' }} />
        )}
      </div>

      {/* Content */}
      <div className={clsx('flex flex-col gap-1 max-w-[85%]', isUser && 'items-end')}>
        <span className="text-xs font-medium px-1" style={{ color: 'var(--text-muted)' }}>
          {isUser ? 'Tú' : 'ARIA'}
          {message.model && !isUser && (
            <span
              className="ml-2 px-1.5 py-0.5 rounded text-xs"
              style={{ background: 'var(--accent-muted)', color: 'var(--accent)', fontSize: '0.65rem' }}
            >
              {message.model}
            </span>
          )}
          {!isUser && message.context && message.context.summarizedCount > 0 && (
            <span
              className="ml-1 px-1.5 py-0.5 rounded text-xs"
              style={{ background: 'var(--accent-muted)', color: 'var(--text-muted)', fontSize: '0.65rem' }}
              title={`${message.context.summarizedCount} mensajes previos plegados en el resumen`}
            >
              compactado ({message.context.summarizedCount})
            </span>
          )}
        </span>

        {!isUser && message.tools && message.tools.length > 0 && (
          <div className={clsx('flex flex-col gap-1.5 w-full max-w-md', isUser && 'items-end')}>
            {message.tools.map((tool, i) => (
              <ToolCard key={`${tool.name}-${i}`} tool={tool} />
            ))}
          </div>
        )}

        {!isUser && message.sources && message.sources.length > 0 && (
          <div className="flex flex-col gap-0.5 w-full">
            <span className="text-[10px] uppercase tracking-[0.12em] px-1" style={{ color: 'var(--text-muted)' }}>
              🧠 Fuentes del cerebro
            </span>
            <SourceChips sources={message.sources} />
          </div>
        )}

        <div
          className={clsx('rounded-2xl px-4 py-3 text-sm leading-relaxed', isUser && 'rounded-tr-sm')}
          style={
            isUser
              ? {
                  background: 'linear-gradient(135deg, #ff2e4d, #c81e3c)',
                  color: '#fff',
                }
              : {
                  background: 'var(--surface-2)',
                  border: '1px solid var(--border)',
                  borderTopLeftRadius: '4px',
                }
          }
        >
          {isUser ? (
            <p className="whitespace-pre-wrap text-sm leading-relaxed">{message.content}</p>
          ) : (
            <div className="prose-chat">
              <ReactMarkdown
                remarkPlugins={[remarkGfm]}
                components={{
                  code({ node, className, children, ...props }) {
                    const match = /language-(\w+)/.exec(className || '')
                    const code = String(children).replace(/\n$/, '')
                    const isBlock = code.includes('\n') || (match && match[1])

                    if (isBlock) {
                      return <CodeBlock language={match?.[1] || ''} code={code} />
                    }
                    return (
                      <code className={className} {...props}>
                        {children}
                      </code>
                    )
                  },
                }}
              >
                {message.content}
              </ReactMarkdown>
              {isStreaming && <span className="cursor-blink" />}
            </div>
          )}
        </div>

        {/* Action buttons for assistant messages */}
        {!isUser && !isStreaming && (
          <div className="flex items-center gap-1 ml-1">
            {showRetry && (
              <button
                onClick={onRetry}
                title="Reintentar: elimina el error y vuelve a pedir la respuesta"
                className="flex items-center gap-1 text-xs px-2 py-1 rounded-lg transition-all duration-200 hover:opacity-80"
                style={{ color: 'var(--accent)', background: 'var(--accent-muted)' }}
              >
                <RotateCcw size={11} />
                Reintentar
              </button>
            )}
            <button
              onClick={handleCopyMessage}
              className="flex items-center gap-1 text-xs px-2 py-1 rounded-lg transition-all duration-200"
              style={{ color: copied ? '#4ade80' : 'var(--text-muted)' }}
            >
              {copied ? <Check size={11} /> : <Copy size={11} />}
              {copied ? 'Copiado' : 'Copiar'}
            </button>
            <SpeakButton text={message.content} />
            {!showRetry && message.content.trim() && (
              <button
                onClick={() => setMemoryOpen((v) => !v)}
                title="Guardar esta respuesta en la memoria de ARIA"
                className="flex items-center gap-1 text-xs px-2 py-1 rounded-lg transition-all duration-200"
                style={{
                  color: memoryOpen ? 'var(--accent)' : 'var(--text-muted)',
                  background: memoryOpen ? 'var(--accent-muted)' : 'transparent',
                }}
              >
                <Brain size={11} />
                Memoria
              </button>
            )}
          </div>
        )}

        {!isUser && memoryOpen && (
          <MemoryEditor text={message.content} onClose={() => setMemoryOpen(false)} />
        )}
      </div>

    </div>
  )
}