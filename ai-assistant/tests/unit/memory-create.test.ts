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

const { createMemory, detectConflictReason } = await import('@/app/lib/memory')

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

  it('reutiliza una memoria casi idéntica y une sus etiquetas', async () => {
    embedMod.embed.mockResolvedValue('[0.1,0.2]')
    db.prisma.$queryRaw.mockResolvedValue([
      {
        id: MEM_ID,
        importance: 0.5,
        confidence: 0.5,
        tags: ['café'],
        similarity: 0.97,
      },
    ])

    const memory = await createMemory({ ...input, tags: ['bebida'] })

    // Solo el UPDATE de refuerzo; nada de INSERT.
    expect(db.prisma.$executeRaw).toHaveBeenCalledTimes(1)
    expect(memory.id).toBe(MEM_ID)
    expect(memory.merged).toBe(true)
    // El JSON de etiquetas viaja como valor del SQL crudo: conserva ambas.
    const values = db.prisma.$executeRaw.mock.calls[0].slice(1)
    expect(
      values.some(
        (v) => typeof v === 'string' && v.includes('café') && v.includes('bebida'),
      ),
    ).toBe(true)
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

  it('avisa de una negación compatible pero no archiva nada', async () => {
    embedMod.embed.mockResolvedValue('[0.1,0.2]')
    db.prisma.$queryRaw.mockResolvedValue([
      {
        id: '22222222-2222-4222-8222-222222222222',
        type: 'long_term',
        category: 'preference',
        content: 'al usuario no le gusta el café',
        importance: 0.6,
        confidence: 0.7,
        tags: [],
        source: 'assistant',
        isCompressed: false,
        createdAt: new Date('2026-01-01T00:00:00Z'),
        similarity: 0.88,
      },
    ])

    const memory = await createMemory(input)

    expect(memory.conflicts).toEqual([
      expect.objectContaining({
        content: 'al usuario no le gusta el café',
        similarity: 0.88,
        reason: 'negation',
      }),
    ])
    // Solo el INSERT; nada de UPDATE/archivado automático.
    expect(db.prisma.$executeRaw).toHaveBeenCalledTimes(1)
  })

  it('ignora vecinos por debajo del umbral de conflicto', async () => {
    embedMod.embed.mockResolvedValue('[0.1,0.2]')
    db.prisma.$queryRaw.mockResolvedValue([
      {
        id: '22222222-2222-4222-8222-222222222222',
        type: 'long_term',
        category: 'preference',
        content: 'al usuario no le gusta el café',
        importance: 0.6,
        confidence: 0.7,
        tags: [],
        source: 'assistant',
        isCompressed: false,
        createdAt: new Date('2026-01-01T00:00:00Z'),
        similarity: 0.5,
      },
    ])

    const memory = await createMemory(input)

    expect(memory.conflicts).toBeUndefined()
  })
})

describe('detectConflictReason', () => {
  it('detecta una afirmación frente a su negación', () => {
    expect(detectConflictReason('al usuario le gusta el café', 'al usuario no le gusta el café')).toBe(
      'negation',
    )
  })

  it('detecta marcas explícitas de cambio', () => {
    expect(detectConflictReason('ahora uso VS Code', 'uso WebStorm')).toBe('change')
    expect(detectConflictReason('uso WebStorm', 'ya no uso WebStorm')).toBe('negation')
  })

  it('no marca preferencias compatibles ni cambios de valor sin señal', () => {
    expect(detectConflictReason('al usuario le gusta el café', 'al usuario le gusta el té')).toBeNull()
    expect(detectConflictReason('mi color favorito es azul', 'mi color favorito es rojo')).toBeNull()
    expect(detectConflictReason('', 'algo')).toBeNull()
  })

  it('no confunde "sin" ni "no solo" con una negación', () => {
    expect(detectConflictReason('tomo café sin azúcar', 'tomo café con azúcar')).toBeNull()
    expect(detectConflictReason('no solo me gusta el café', 'me gusta el café')).toBeNull()
  })

  it('detecta cambios expresados con verbos frecuentes', () => {
    expect(detectConflictReason('me mudé a Madrid', 'vivo en Barcelona')).toBe('change')
    expect(detectConflictReason('dejé de fumar', 'fumo')).toBe('change')
    expect(detectConflictReason('cambié de editor', 'uso VS Code')).toBe('change')
    expect(detectConflictReason('comencé a usar TypeScript', 'uso JavaScript')).toBe('change')
  })
})
