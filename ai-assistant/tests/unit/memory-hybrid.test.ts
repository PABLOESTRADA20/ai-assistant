import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * Búsqueda híbrida de memorias: la vía vectorial y la léxica se funden por id.
 * Se mockean Prisma y el embedding para comprobar el merge, el `match` y la
 * degradación a solo-léxica cuando Workers AI falla.
 */
const db = vi.hoisted(() => ({ queryRaw: vi.fn() }))
const embedMod = vi.hoisted(() => ({ embed: vi.fn() }))

vi.mock('@/app/lib/prisma', () => ({
  prisma: { $queryRaw: db.queryRaw },
}))
vi.mock('@/app/lib/llm-embed', () => ({
  embed: embedMod.embed,
  MODEL: '@cf/baai/bge-m3',
  EMBEDDING_DIM: 1024,
}))

const { searchMemoriesHybrid } = await import('@/app/lib/memory')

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
  similarity: 0.6,
  ...over,
})

beforeEach(() => {
  vi.clearAllMocks()
  embedMod.embed.mockResolvedValue('[0.1,0.2]')
})

describe('searchMemoriesHybrid', () => {
  it('funde vectorial y léxica cuando la misma memoria aparece en ambas', async () => {
    db.queryRaw
      .mockResolvedValueOnce([row({ similarity: 0.7 })])
      .mockResolvedValueOnce([row({ similarity: undefined, rank: 0.2 })])

    const hits = await searchMemoriesHybrid('café')

    expect(hits).toHaveLength(1)
    expect(hits[0].match).toBe('both')
    // 0,7 y 0,8 (rank normalizado) se combinan como OR: 1 − 0,3·0,2 = 0,94.
    expect(hits[0].similarity).toBeGreaterThan(0.9)
  })

  it('devuelve coincidencias solo léxicas con match text', async () => {
    db.queryRaw
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([row({ id: '22222222-2222-4222-8222-222222222222', similarity: undefined, rank: 0.5 })])

    const hits = await searchMemoriesHybrid('café')

    expect(hits).toHaveLength(1)
    expect(hits[0].match).toBe('text')
    expect(hits[0].similarity).toBeGreaterThan(0.8)
  })

  it('si el embedding falla sigue buscando por texto', async () => {
    embedMod.embed.mockRejectedValue(new Error('cuota agotada'))
    db.queryRaw.mockResolvedValueOnce([row({ similarity: undefined, rank: 0.3 })])

    const hits = await searchMemoriesHybrid('café')

    expect(db.queryRaw).toHaveBeenCalledTimes(1)
    expect(hits).toHaveLength(1)
    expect(hits[0].match).toBe('text')
  })

  it('la vía léxica indexa solo el contenido, no el metadato source', async () => {
    db.queryRaw
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([row({ similarity: undefined, rank: 0.4 })])

    await searchMemoriesHybrid('conversation')

    // La segunda llamada es la consulta léxica (la primera es la vectorial).
    const sql = (db.queryRaw.mock.calls[1][0] as TemplateStringsArray).join(' ? ')
    expect(sql).toContain(`to_tsvector('spanish', "content")`)
    expect(sql).not.toContain(`"content" || ' ' || "source"`)
    // Selecciona source para devolverlo en el resultado, pero no lo indexa.
    expect(sql).toContain('"source"')
  })

  it('respeta minSimilarity sobre el puntaje fundido', async () => {
    db.queryRaw
      .mockResolvedValueOnce([row({ similarity: 0.3 })])
      .mockResolvedValueOnce([])

    const hits = await searchMemoriesHybrid('café', 8, 0.5)

    expect(hits).toEqual([])
  })

  it('devuelve vacío sin consultar si la query está vacía', async () => {
    const hits = await searchMemoriesHybrid('   ')

    expect(hits).toEqual([])
    expect(db.queryRaw).not.toHaveBeenCalled()
    expect(embedMod.embed).not.toHaveBeenCalled()
  })
})
