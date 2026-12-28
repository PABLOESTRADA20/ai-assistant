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

  it('skipDedupe inserta con vector sin buscar duplicados ni conflictos', async () => {
    embedMod.embed.mockResolvedValue('[0.1,0.2]')

    const memory = await createMemory({ ...input, skipDedupe: true })

    expect(embedMod.embed).toHaveBeenCalledTimes(1)
    expect(db.prisma.$queryRaw).not.toHaveBeenCalled()
    expect(db.prisma.$executeRaw).toHaveBeenCalledTimes(1)
    const values = db.prisma.$executeRaw.mock.calls[0].slice(1)
    expect(values).toContain('[0.1,0.2]')
    expect(memory.id).toBe(MEM_ID)
    expect(memory.embeddingPending).toBeUndefined()
  })

  it('avisa de un valor distinto para el mismo dato con reason value', async () => {
    embedMod.embed.mockResolvedValue('[0.1,0.2]')
    db.prisma.$queryRaw.mockResolvedValue([
      {
        id: '22222222-2222-4222-8222-222222222222',
        type: 'long_term',
        category: 'preference',
        content: 'mi color favorito es azul',
        importance: 0.7,
        confidence: 0.8,
        tags: [],
        source: 'assistant',
        isCompressed: false,
        createdAt: new Date('2026-01-01T00:00:00Z'),
        similarity: 0.9,
      },
    ])

    const memory = await createMemory({ ...input, content: 'mi color favorito es rojo' })

    expect(memory.conflicts).toEqual([
      expect.objectContaining({
        content: 'mi color favorito es azul',
        reason: 'value',
      }),
    ])
    expect(db.prisma.$executeRaw).toHaveBeenCalledTimes(1)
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

  it('no marca preferencias compatibles ni datos de temas distintos', () => {
    expect(detectConflictReason('al usuario le gusta el café', 'al usuario le gusta el té')).toBeNull()
    expect(detectConflictReason('mi color favorito es azul', 'mi comida favorita es pizza')).toBeNull()
    expect(detectConflictReason('mi color favorito es azul', 'mi color favorito es azul')).toBeNull()
    expect(detectConflictReason('', 'algo')).toBeNull()
  })

  it('marca un valor distinto para el mismo dato (favorito)', () => {
    expect(detectConflictReason('mi color favorito es azul', 'mi color favorito es rojo')).toBe('value')
    expect(
      detectConflictReason('mi color favorito es el azul', 'mi color favorito es rojo'),
    ).toBe('value')
    expect(
      detectConflictReason('Mi lenguaje favorito es TypeScript', 'mi lenguaje favorito es JavaScript'),
    ).toBe('value')
  })

  it('marca números distintos como cambio de valor sin importar el orden', () => {
    expect(
      detectConflictReason('el servidor escucha en el puerto 3000', 'el servidor escucha en el puerto 4000'),
    ).toBe('value')
    expect(
      detectConflictReason('tengo 2 perros y 1 gato', 'tengo 1 gato y 2 perros'),
    ).toBeNull()
    expect(
      detectConflictReason('mi cumpleaños es el 5 de mayo', 'mi cumpleaños es el 12 de junio'),
    ).toBe('value')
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
