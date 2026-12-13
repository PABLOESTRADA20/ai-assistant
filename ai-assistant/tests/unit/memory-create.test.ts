import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * `createMemory` debe guardar aunque falle el embedding.
 *
 * El vector es deseable (búsqueda semántica), pero no imprescindible: si
 * Workers AI agotó la cuota, la memoria queda con `embedding = NULL` y se
 * puede reindexar después. Se mockean Prisma y `embed` para comprobar la
 * lógica sin red ni Postgres.
 */
const db = vi.hoisted(() => ({
  prisma: {
    $queryRaw: vi.fn(),
    $executeRaw: vi.fn(),
    memory: {
      findUnique: vi.fn(),
      update: vi.fn(),
    },
  },
}))
const embedMod = vi.hoisted(() => ({ embed: vi.fn() }))

vi.mock('@/app/lib/prisma', () => ({ prisma: db.prisma }))
vi.mock('@/app/lib/llm-embed', () => ({
  embed: embedMod.embed,
  MODEL: '@cf/baai/bge-m3',
  EMBEDDING_DIM: 1024,
}))

const { createMemory } = await import('@/app/lib/memory')

const MEM_ID = '11111111-1111-4111-8111-111111111111'

const storedRow = (over: Record<string, unknown> = {}) => ({
  id: MEM_ID,
  type: 'long_term',
  category: 'fact',
  content: 'al usuario le gusta el café',
  importance: 0.7,
  confidence: 0.9,
  tags: [],
  source: 'assistant',
  isCompressed: false,
  createdAt: new Date('2026-01-01T00:00:00Z'),
  ...over,
})

const input = {
  type: 'long_term',
  category: 'fact',
  content: 'al usuario le gusta el café',
  importance: 0.7,
  confidence: 0.9,
  source: 'assistant',
}

beforeEach(() => {
  vi.clearAllMocks()
  db.prisma.$queryRaw.mockResolvedValue([])
  db.prisma.$executeRaw.mockResolvedValue(1)
  db.prisma.memory.findUnique.mockResolvedValue(storedRow())
})

describe('createMemory', () => {
  it('con embedding busca duplicados e inserta el vector', async () => {
    embedMod.embed.mockResolvedValue('[0.1,0.2]')

    const memory = await createMemory(input)

    expect(embedMod.embed).toHaveBeenCalledWith('passage: al usuario le gusta el café')
    expect(db.prisma.$queryRaw).toHaveBeenCalledTimes(1)
    expect(db.prisma.$executeRaw).toHaveBeenCalledTimes(1)
    expect(memory.id).toBe(MEM_ID)
    expect(memory.embeddingPending).toBeUndefined()
  })

  it('reutiliza una memoria casi idéntica en vez de duplicarla', async () => {
    embedMod.embed.mockResolvedValue('[0.1,0.2]')
    db.prisma.$queryRaw.mockResolvedValue([
      { id: MEM_ID, importance: 0.5, confidence: 0.5, similarity: 0.97 },
    ])

    const memory = await createMemory(input)

    // Solo el UPDATE de refuerzo; nada de INSERT.
    expect(db.prisma.$executeRaw).toHaveBeenCalledTimes(1)
    expect(memory.id).toBe(MEM_ID)
  })

  it('si el embedding falla guarda igual con vector nulo y lo avisa', async () => {
    embedMod.embed.mockRejectedValue(new Error('cuota de Workers AI agotada'))

    const memory = await createMemory(input)

    expect(db.prisma.$queryRaw).not.toHaveBeenCalled()
    expect(db.prisma.$executeRaw).toHaveBeenCalledTimes(1)
    expect(memory.embeddingPending).toBe(true)
    expect(memory.content).toBe(input.content)
  })

  it('rechaza contenido vacío sin tocar la base', async () => {
    await expect(createMemory({ ...input, content: '   ' })).rejects.toThrow('Contenido vacío')
    expect(embedMod.embed).not.toHaveBeenCalled()
    expect(db.prisma.$executeRaw).not.toHaveBeenCalled()
  })
})
