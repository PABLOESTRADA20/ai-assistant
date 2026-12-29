'use client'

import { AlertTriangle, Loader2 } from 'lucide-react'
import type { ToolInvocation } from '@/app/types'

export interface ConfirmationRequest {
  tool: ToolInvocation
  convId: string
}

interface Props {
  request: ConfirmationRequest | null
  busy?: boolean
  onConfirm: () => void
  onCancel: () => void
}

/**
 * Modal de confirmación humana para herramientas sensibles (FASE 4):
 * `send_email`, escrituras de GitHub y sobrescritura de notas del vault.
 *
 * Muestra la herramienta, el resumen y los argumentos EXACTOS que envió el
 * modelo. La acción no se ejecuta hasta pulsar "Confirmar"; el servidor exige
 * además el token firmado que acompaña a esta petición.
 */
export default function ConfirmationModal({ request, busy = false, onConfirm, onCancel }: Props) {
  if (!request) return null
  const { tool } = request
  let prettyArgs = ''
  try {
    prettyArgs = JSON.stringify(tool.args, null, 2)
  } catch {
    prettyArgs = String(tool.args)
  }

  return (
    <div
      className="fixed inset-0 z-[120] flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="aria-confirm-title"
      style={{ background: 'rgba(0,0,0,0.62)', backdropFilter: 'blur(3px)' }}
    >
      <div
        className="w-full max-w-lg rounded-2xl overflow-hidden shadow-2xl animate-fade-in"
        style={{ background: 'var(--surface-1)', border: '1px solid var(--border)' }}
      >
        <div
          className="flex items-center gap-2.5 px-4 py-3"
          style={{ borderBottom: '1px solid var(--border)', background: 'var(--surface-2)' }}
        >
          <span
            className="flex-shrink-0 w-7 h-7 rounded-lg flex items-center justify-center"
            style={{ background: 'var(--accent-muted)', color: 'var(--accent)' }}
          >
            <AlertTriangle size={15} />
          </span>
          <div className="min-w-0">
            <h2 id="aria-confirm-title" className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
              Confirmar acción
            </h2>
            <p className="text-xs truncate" style={{ color: 'var(--text-muted)' }}>
              ARIA no ejecutará esto hasta que lo confirmes
            </p>
          </div>
        </div>

        <div className="px-4 py-3 space-y-3 max-h-[60vh] overflow-y-auto">
          <div>
            <div className="text-xs font-medium mb-1" style={{ color: 'var(--text-muted)' }}>
              Acción
            </div>
            <div className="text-sm" style={{ color: 'var(--text-primary)' }}>
              {tool.summary || tool.name}
            </div>
            <code className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
              {tool.name}
            </code>
          </div>
          <div>
            <div className="text-xs font-medium mb-1" style={{ color: 'var(--text-muted)' }}>
              Argumentos exactos
            </div>
            <pre
              className="rounded-lg px-2.5 py-2 text-[11px] leading-relaxed whitespace-pre-wrap break-words max-h-64 overflow-y-auto"
              style={{ background: 'var(--surface-0)', color: 'var(--text-secondary)', border: '1px solid var(--border)' }}
            >
              {prettyArgs}
            </pre>
          </div>
        </div>

        <div
          className="flex items-center justify-end gap-2 px-4 py-3"
          style={{ borderTop: '1px solid var(--border)', background: 'var(--surface-2)' }}
        >
          <button
            type="button"
            onClick={onCancel}
            disabled={busy}
            className="px-3 py-1.5 rounded-xl text-xs transition hover:opacity-80 disabled:opacity-40 cursor-pointer"
            style={{
              color: 'var(--text-secondary)',
              background: 'var(--surface-1)',
              border: '1px solid var(--border)',
            }}
          >
            Cancelar
          </button>
          <button
            type="button"
            onClick={onConfirm}
            disabled={busy}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium transition hover:opacity-90 disabled:opacity-50 cursor-pointer"
            style={{ background: 'var(--accent)', color: '#fff' }}
          >
            {busy && <Loader2 size={12} className="animate-spin" />}
            Confirmar y ejecutar
          </button>
        </div>
      </div>
    </div>
  )
}
