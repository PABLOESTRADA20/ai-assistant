'use client'

import { useState } from 'react'
import { AlertTriangle, Archive, Loader2 } from 'lucide-react'
import { apiFetch } from '@/app/lib/http'
import type { MemoryConflict } from '@/app/types'

const REASON_LABEL: Record<string, string> = {
  negation: 'una afirmación y su negación',
  change: 'un cambio reciente',
  value: 'un valor distinto para el mismo dato',
}

interface Props {
  conflicts: MemoryConflict[]
  /** Se llama después de archivar la memoria anterior. */
  onArchived?: (id: string) => void
}

/**
 * Aviso de posibles contradicciones al guardar una memoria.
 *
 * No borra nada: archiva (`isCompressed=true`) la memoria anterior para que
 * deje de recuperarse, y se puede restaurar desde el Inspector marcando
 * "Archivados". El aviso es conservador; el usuario tiene la última palabra.
 */
export default function MemoryConflicts({ conflicts, onArchived }: Props) {
  const [hidden, setHidden] = useState<Set<string>>(new Set())
  const [busyId, setBusyId] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const visible = conflicts.filter((c) => !hidden.has(c.id))
  if (visible.length === 0) return null

  const archive = async (id: string) => {
    setBusyId(id)
    setError(null)
    try {
      const res = await apiFetch(`/api/memory/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ isCompressed: true }),
      })
      if (!res.ok) throw new Error('No se pudo archivar la memoria anterior')
      setHidden((prev) => new Set(prev).add(id))
      onArchived?.(id)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Error al archivar')
    } finally {
      setBusyId(null)
    }
  }

  return (
    <div
      className="rounded-xl p-2.5 text-xs flex flex-col gap-1.5"
      style={{
        background: 'rgba(251,191,36,0.08)',
        border: '1px solid rgba(251,191,36,0.25)',
      }}
    >
      <div className="flex items-center gap-1.5 font-medium" style={{ color: '#fbbf24' }}>
        <AlertTriangle size={12} />
        Posible contradicción
      </div>
      {visible.map((c) => (
        <div key={c.id} className="flex flex-col gap-1">
          <p style={{ color: 'var(--text-secondary)' }}>{c.content}</p>
          <div className="flex items-center gap-2">
            <span className="text-[10px]" style={{ color: 'var(--text-muted)' }}>
              {Math.round(c.similarity * 100)}% · {REASON_LABEL[c.reason] ?? c.reason}
            </span>
            <button
              onClick={() => void archive(c.id)}
              disabled={busyId === c.id}
              className="ml-auto flex items-center gap-1 px-2 py-1 rounded-lg text-[10px] transition hover:opacity-80 disabled:opacity-40"
              style={{ background: 'rgba(251,191,36,0.15)', color: '#fbbf24' }}
              title="Archivar la memoria anterior (se puede restaurar desde Archivados)"
            >
              {busyId === c.id ? (
                <Loader2 size={10} className="animate-spin" />
              ) : (
                <Archive size={10} />
              )}
              Archivar anterior
            </button>
          </div>
        </div>
      ))}
      {error && (
        <p style={{ color: '#f87171' }}>{error}</p>
      )}
    </div>
  )
}
