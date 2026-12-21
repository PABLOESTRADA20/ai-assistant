import { describe, expect, it } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import Sidebar from '@/app/components/Sidebar'
import type { Conversation } from '@/app/types'

const conversations: Conversation[] = []

const baseProps = {
  conversations,
  activeId: null,
  onSelect: () => {},
  onNew: () => {},
  onDelete: () => {},
  isOpen: true,
  onClose: () => {},
  theme: 'dark' as const,
  onToggleTheme: () => {},
  onOpenMemory: () => {},
}

describe('Sidebar · cerrar sesión', () => {
  it('muestra el botón "Cerrar sesión" cuando la app lo habilita', () => {
    const html = renderToStaticMarkup(
      createElement(Sidebar, { ...baseProps, onLogout: () => {} }),
    )
    expect(html).toContain('Cerrar sesión')
  })

  it('oculta el botón cuando la app no exige autenticación', () => {
    const html = renderToStaticMarkup(createElement(Sidebar, baseProps))
    expect(html).not.toContain('Cerrar sesión')
  })
})
