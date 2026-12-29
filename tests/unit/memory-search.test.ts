import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * Filtro de texto del Inspector: `q` debe buscar literalmente en contenido y
 * fuente (case-insensitive), sin pasar por embeddings, y respetar el filtro de
 * archivados. Se mockea Prisma para inspeccionar el `where` generado.
 */
const db = vi.hoisted(() => ({
  findMany: vi.fn(),
}))

vi.mock('@/app/lib/prisma', () => ({
  prisma: { memory: { findMany: db.findMany } },
}))
vi.mock('@/app/lib/llm-embed', () => ({
  embed: vi.fn(),
  MODEL: '@cf/baai/bge-m3',
  EMBEDDING_DIM: 1024,
}))

const { searchMemories } = await import('@/app/lib/memory')

const row = (over: Record<string, unknown> = {}) => ({
  id: '11111111-1111-4111-8111-111111111111',
  type: 'long_term',
  category: 'fact',
  content: 'al usuario le gusta el café',
  importance: 0.7,
  confidence: 0.9,
  tags: [],
  source: 'chat',
  isCompressed: false,
  createdAt: new Date('2026-01-01T00:00:00Z'),
  ...over,
})

beforeEach(() => {
  vi.clearAllMocks()
  db.findMany.mockResolvedValue([row()])
})

describe('searchMemories', () => {
  it('busca el texto en contenido o fuente sin distinguir mayúsculas', async () => {
    const memories = await searchMemories({ q: '  Café  ' })

    expect(db.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          isCompressed: false,
          OR: [
            { content: { contains: 'Café', mode: 'insensitive' } },
            { source: { contains: 'Café', mode: 'insensitive' } },
          ],
        },
      }),
    )
    expect(memories).toHaveLength(1)
  })

  it('no añade OR cuando el texto está vacío', async () => {
    await searchMemories({ q: '   ' })

    const where = db.findMany.mock.calls[0][0].where
    expect(where).toEqual({ isCompressed: false })
  })

  it('incluye archivados cuando se pide y combina con los demás filtros', async () => {
    await searchMemories({
      q: 'café',
      type: 'long_term',
      category: 'fact',
      includeCompressed: true,
      limit: 10,
    })

    const args = db.findMany.mock.calls[0][0]
    expect(args.where.isCompressed).toBeUndefined()
    expect(args.where.type).toBe('long_term')
    expect(args.where.category).toBe('fact')
    expect(args.take).toBe(10)
  })
})
