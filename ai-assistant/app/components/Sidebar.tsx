'use client'

import { useState } from 'react'
import { Plus, MessageSquare, Trash2, Sparkles, X, Sun, Moon, Search, Brain, LogOut } from 'lucide-react'
import { Conversation } from '@/app/types'
import clsx from 'clsx'

interface Props {
  conversations: Conversation[]
  activeId: string | null
  onSelect: (id: string) => void
  onNew: () => void
  onDelete: (id: string) => void
  isOpen: boolean
  onClose: () => void
  theme: 'dark' | 'light'
  onToggleTheme: () => void
  onOpenMemory: () => void
  /** Si se pasa, muestra el botón "Cerrar sesión" (solo cuando la app exige auth). */
  onLogout?: () => void
}

function timeAgo(date: Date): string {
  const diff = Date.now() - new Date(date).getTime()
  const min = Math.floor(diff / 60000)
  if (min < 1) return 'ahora'
  if (min < 60) return `hace ${min}m`
  const h = Math.floor(min / 60)
  if (h < 24) return `hace ${h}h`
  const d = Math.floor(h / 24)
  return `hace ${d}d`
}

export default function Sidebar({
  conversations,
  activeId,
  onSelect,
  onNew,
  onDelete,
  isOpen,
  onClose,
  theme,
  onToggleTheme,
  onOpenMemory,
  onLogout,
}: Props) {
  const [hoveredId, setHoveredId] = useState<string | null>(null)
  const [search, setSearch] = useState('')

  const filtered = conversations
    .filter((c) => c.title.toLowerCase().includes(search.toLowerCase()))
    .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime())

  return (
    <>
      {isOpen && (
        <div
          className="fixed inset-0 z-20 lg:hidden"
          style={{ background: theme === 'dark' ? 'rgba(0,0,0,0.6)' : 'rgba(0,0,0,0.3)' }}
          onClick={onClose}
        />
      )}

      <aside
        className={clsx(
          'fixed lg:relative top-0 left-0 h-full z-30 flex flex-col transition-transform duration-300',
          isOpen ? 'translate-x-0' : '-translate-x-full lg:translate-x-0'
        )}
        style={{
          width: '260px',
          background: 'var(--surface-1)',
          borderRight: '1px solid var(--border)',
          flexShrink: 0,
        }}
      >
        <div
          className="flex items-center justify-between p-4"
          style={{ borderBottom: '1px solid var(--border)' }}
        >
          <div className="flex items-center gap-2">
            <div
              className="w-7 h-7 rounded-lg flex items-center justify-center"
              style={{ background: 'linear-gradient(135deg, #ff2e4d, #c81e3c)' }}
            >
              <Sparkles size={14} color="#fff" />
            </div>
            <span className="font-semibold text-sm" style={{ color: 'var(--text-primary)' }}>
              ARIA
            </span>
          </div>

          <div className="flex items-center gap-1">
            <button
              onClick={onToggleTheme}
              className="w-7 h-7 rounded-lg flex items-center justify-center transition-all hover:opacity-70 cursor-pointer"
              style={{ color: 'var(--text-muted)' }}
            >
              {theme === 'dark' ? <Sun size={14} /> : <Moon size={14} />}
            </button>
            <button
              onClick={onClose}
              className="lg:hidden w-7 h-7 rounded-lg flex items-center justify-center transition-all hover:opacity-70 cursor-pointer"
              style={{ color: 'var(--text-muted)' }}
            >
              <X size={14} />
            </button>
          </div>
        </div>

        <div className="p-3">
          <button
            onClick={onNew}
            className="w-full flex items-center gap-2.5 px-3 py-2.5 rounded-xl text-sm font-medium transition-all duration-200 hover:opacity-80 active:opacity-80"
            style={{
              background: 'var(--accent-muted)',
              color: 'var(--accent)',
              border: '1px solid rgba(255,46,77,0.2)',
            }}
          >
            <Plus size={15} />
            Nueva conversación
          </button>
        </div>

        {/* Search */}
        <div className="px-3 pb-2">
          <div
            className="flex items-center gap-2 px-2.5 py-1.5 rounded-xl text-xs"
            style={{ background: 'var(--surface-2)', border: '1px solid var(--border)' }}
          >
            <Search size={12} style={{ color: 'var(--text-muted)' }} />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Buscar conversaciones..."
              className="bg-transparent outline-none flex-1 text-xs"
              style={{ color: 'var(--text-primary)' }}
            />
          </div>
        </div>

        <div className="flex-1 overflow-y-auto px-2 pb-4">
          {filtered.length === 0 ? (
            <div className="text-center py-8 px-4">
              <MessageSquare size={24} style={{ color: 'var(--text-muted)', margin: '0 auto 8px' }} />
              <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
                {search ? 'Sin resultados' : 'Sin conversaciones aún'}
              </p>
            </div>
          ) : (
            <div className="space-y-0.5">
              {filtered.map((conv) => (
                <div
                  key={conv.id}
                  className="relative group"
                  onMouseEnter={() => setHoveredId(conv.id)}
                  onMouseLeave={() => setHoveredId(null)}
                >
                  <button
                    onClick={() => onSelect(conv.id)}
                    className="w-full text-left px-3 py-2.5 rounded-xl transition-all duration-150"
                    style={{
                      background:
                        activeId === conv.id
                          ? 'var(--accent-muted)'
                          : hoveredId === conv.id
                          ? 'var(--surface-2)'
                          : 'transparent',
                      border: activeId === conv.id
                        ? '1px solid rgba(255,46,77,0.2)'
                        : '1px solid transparent',
                    }}
                  >
                    <div
                      className="text-xs font-medium truncate pr-6"
                      style={{ color: activeId === conv.id ? 'var(--accent)' : 'var(--text-primary)' }}
                    >
                      {conv.title}
                    </div>
                    <div className="text-xs mt-0.5 flex items-center gap-2" style={{ color: 'var(--text-muted)' }}>
                      <span>{conv.messages.length} mensajes</span>
                      <span>·</span>
                      <span>{timeAgo(conv.updatedAt)}</span>
                    </div>
                  </button>

                  <button
                    onClick={(e) => { e.stopPropagation(); onDelete(conv.id) }}
                    className="absolute right-2 top-1/2 -translate-y-1/2 w-6 h-6 rounded-lg flex items-center justify-center opacity-0 group-hover:opacity-100 transition-all duration-200 hover:bg-red-500/20"
                    style={{ color: '#f87171' }}
                  >
                    <Trash2 size={11} />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>

        <div
          className="p-3"
          style={{ borderTop: '1px solid var(--border)' }}
        >
          <button
            onClick={onOpenMemory}
            className="w-full flex items-center gap-2.5 px-3 py-2.5 rounded-xl text-sm font-medium transition-all duration-200 hover:opacity-80"
            style={{
              background: 'var(--surface-2)',
              color: 'var(--text-secondary)',
              border: '1px solid var(--border)',
            }}
          >
            <Brain size={15} style={{ color: 'var(--accent)' }} />
            Memoria de ARIA
          </button>
          {onLogout && (
            <button
              onClick={onLogout}
              title="Cerrar sesión en este navegador"
              className="w-full mt-2 flex items-center gap-2.5 px-3 py-2.5 rounded-xl text-sm font-medium transition-all duration-200 hover:opacity-80 cursor-pointer"
              style={{
                background: 'var(--surface-2)',
                color: 'var(--text-secondary)',
                border: '1px solid var(--border)',
              }}
            >
              <LogOut size={15} style={{ color: 'var(--accent)' }} />
              Cerrar sesión
            </button>
          )}
          <p className="text-xs text-center mt-3" style={{ color: 'var(--text-muted)' }}>
            ARIA v1.0 · Powered by Groq
          </p>
        </div>
      </aside>
    </>
  )
}
