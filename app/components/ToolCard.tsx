'use client'

import { useState } from 'react'
import { Search, FileText, BookOpen, Wrench, Calculator, Clock, ChevronDown, ChevronRight, CheckCircle2, XCircle, Loader2, Github, Mail, AlertTriangle } from 'lucide-react'
import { ToolInvocation } from '@/app/types'
import clsx from 'clsx'

const TOOL_ICONS: Record<string, { icon: typeof Search; label: string }> = {
  web_search: { icon: Search, label: 'Búsqueda web' },
  search_vault: { icon: BookOpen, label: 'Búsqueda en vault' },
  read_note: { icon: FileText, label: 'Leer nota' },
  save_note: { icon: FileText, label: 'Guardar nota' },
  calculate: { icon: Calculator, label: 'Cálculo' },
  get_time: { icon: Clock, label: 'Hora' },
  open_app: { icon: Wrench, label: 'Abrir aplicación' },
  send_email: { icon: Mail, label: 'Enviar correo' },
  github_repo_overview: { icon: Github, label: 'GitHub · repo' },
  github_repo_audit: { icon: Github, label: 'GitHub · auditoría' },
  github_list_files: { icon: Github, label: 'GitHub · archivos' },
  github_read_file: { icon: FileText, label: 'GitHub · leer archivo' },
  github_list_issues: { icon: Github, label: 'GitHub · issues' },
  github_create_pull_request: { icon: Github, label: 'GitHub · crear PR' },
  github_apply_patch: { icon: Github, label: 'GitHub · parche' },
  github_delete_file: { icon: Github, label: 'GitHub · borrar archivos' },
  github_merge_pull_request: { icon: Github, label: 'GitHub · fusionar PR' },
  save_cloud_note: { icon: FileText, label: 'Guardar en carpeta ARIA' },
  list_cloud_notes: { icon: BookOpen, label: 'Notas de ARIA' },
  read_cloud_note: { icon: FileText, label: 'Leer nota de ARIA' },
}

function formatArgs(name: string, args: Record<string, unknown>): string {
  if (name === 'send_email') {
    const to = typeof args.to === 'string' ? args.to : ''
    const subject = typeof args.subject === 'string' ? args.subject : ''
    return [to, subject].filter(Boolean).join(' · ') || JSON.stringify(args)
  }
  if (name.startsWith('github_')) {
    const repo = typeof args.repo === 'string' ? args.repo : ''
    const path = typeof args.path === 'string' ? args.path : ''
    const focus = typeof args.focus === 'string' ? args.focus : ''
    return [repo, path, focus].filter(Boolean).join(' · ') || JSON.stringify(args)
  }
  if (name === 'web_search' || name === 'search_vault') {
    return typeof args.query === 'string' ? args.query : JSON.stringify(args)
  }
  if (name === 'read_note' || name === 'save_note') {
    return typeof args.path === 'string' ? args.path.replace(/\.md$/, '') : JSON.stringify(args)
  }
  if (name === 'calculate') {
    return typeof args.expression === 'string' ? args.expression : JSON.stringify(args)
  }
  const str = JSON.stringify(args)
  return !str || str === '{}' ? '...' : str.slice(0, 80) + (str.length > 80 ? '…' : '')
}

function formatResult(result: string | undefined): string {
  if (!result) return 'Ejecutando…'
  try {
    const parsed = JSON.parse(result)
    if (parsed.error) return `Error: ${parsed.error}`
    if (parsed.answer) {
      const answer = parsed.answer as string
      return answer.length > 120 ? answer.slice(0, 120) + '…' : answer
    }
    if (parsed.result !== undefined) return `Resultado: ${parsed.result}`
    if (parsed.success && parsed.note) return 'Nota guardada en la carpeta ARIA'
    if (Array.isArray(parsed.notes)) return `${parsed.count ?? parsed.notes.length} notas en la carpeta`
    if (parsed.success) return `Guardado en vault`
    if (Array.isArray(parsed.files)) {
      return `${parsed.files.length} archivos encontrados`
    }
    if (parsed.repo && parsed.tree && parsed.signals) {
      const shown = parsed.tree.shown ?? parsed.tree.files?.length ?? 0
      const total = parsed.tree.total ?? shown
      const manifests = Array.isArray(parsed.manifests) ? parsed.manifests.length : 0
      return `${parsed.repo} · ${shown}/${total} archivos · ${manifests} manifiestos (${parsed.focus || 'general'})`
    }
    if (parsed.repo && Array.isArray(parsed.issues)) {
      return `${parsed.count ?? parsed.issues.length} issues en ${parsed.repo}`
    }
    if (parsed.repo && parsed.top_level) {
      return `${parsed.repo}: ${parsed.description || 'sin descripción'}`
    }
    if (parsed.path && parsed.content !== undefined) {
      const content = parsed.content as string
      return content.length > 120 ? content.slice(0, 120) + '…' : content
    }
    return result.length > 150 ? result.slice(0, 150) + '…' : result
  } catch {
    return result.length > 150 ? result.slice(0, 150) + '…' : result
  }
}

export default function ToolCard({ tool }: { tool: ToolInvocation }) {
  const [expanded, setExpanded] = useState(false)
  const meta = TOOL_ICONS[tool.name] || { icon: Wrench, label: tool.name }
  const Icon = meta.icon

  return (
    <div
      className="rounded-xl overflow-hidden text-xs transition-all duration-200"
      style={{
        background: 'var(--surface-3)',
        border: '1px solid var(--border)',
        opacity: tool.status === 'running' ? 0.8 : 1,
      }}
    >
      <button
        onClick={() => setExpanded((e) => !e)}
        className="w-full flex items-center gap-2 px-3 py-2 text-left hover:opacity-80 transition cursor-pointer"
        aria-expanded={expanded}
      >
        <span
          className="flex-shrink-0 w-6 h-6 rounded-lg flex items-center justify-center"
          style={{ background: 'var(--accent-muted)' }}
        >
          <Icon size={12} style={{ color: 'var(--accent)' }} />
        </span>

        <span className="font-medium flex-1 truncate" style={{ color: 'var(--text-primary)' }}>
          {meta.label}
        </span>

        {tool.status === 'running' ? (
          <Loader2 size={12} className="animate-spin" style={{ color: 'var(--accent)' }} />
        ) : tool.status === 'pending_confirmation' ? (
          <AlertTriangle size={12} style={{ color: '#fbbf24' }} />
        ) : tool.status === 'error' || tool.status === 'rejected' ? (
          <XCircle size={12} style={{ color: '#f87171' }} />
        ) : (
          <CheckCircle2 size={12} style={{ color: '#4ade80' }} />
        )}

        {expanded ? (
          <ChevronDown size={12} style={{ color: 'var(--text-muted)' }} />
        ) : (
          <ChevronRight size={12} style={{ color: 'var(--text-muted)' }} />
        )}
      </button>

      <div
        className={clsx('flex items-center gap-1.5 px-4 pb-2', expanded && 'hidden')}
        style={{ color: 'var(--text-muted)' }}
      >
        <span className="truncate leading-relaxed">
          {tool.status === 'pending_confirmation'
            ? tool.summary || 'Pendiente de confirmación'
            : tool.status === 'done' || tool.status === 'error' || tool.status === 'rejected'
              ? formatResult(tool.result)
              : `Ejecutando ${meta.label.toLowerCase()}…`}
        </span>
      </div>

      {expanded && (
        <div className="px-4 pb-3 pt-1 space-y-2 border-t" style={{ borderColor: 'var(--border)' }}>
          <div>
            <span className="block font-medium mb-1" style={{ color: 'var(--text-muted)' }}>
              Argumentos
            </span>
            <code
              className="block rounded-lg px-2 py-1.5 whitespace-pre-wrap break-all leading-relaxed"
              style={{ background: 'var(--surface-0)', color: 'var(--text-secondary)', fontSize: '0.68rem' }}
            >
              {formatArgs(tool.name, tool.args)}
            </code>
          </div>
          <div>
            <span className="block font-medium mb-1" style={{ color: 'var(--text-muted)' }}>
              Resultado
            </span>
            <code
              className="block rounded-lg px-2 py-1.5 whitespace-pre-wrap break-all leading-relaxed"
              style={{ background: 'var(--surface-0)', color: 'var(--text-secondary)', fontSize: '0.68rem' }}
            >
              {tool.result || '—'}
            </code>
          </div>
        </div>
      )}
    </div>
  )
}