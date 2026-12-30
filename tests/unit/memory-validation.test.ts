import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  normalizeMemoryTags,
  parseMemoryPatch,
} from '@/app/lib/memory-meta'

/**
 * Validación central de memoria: `createMemory`/`updateMemory` rechazan
 * metadatos o contenido fuera de contrato y normalizan etiquetas; el parser
 * compartido de parches es el usado por la API PATCH y `update_memory`.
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

const { createMemory, updateMemory } = await import('@/app/lib/memory')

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

beforeEach(() => {
  vi.clearAllMocks()
  embedMod.embed.mockResolvedValue('[0.1,0.2]')
  db.prisma.$queryRaw.mockResolvedValue([])
  db.prisma.$executeRaw.mockResolvedValue(1)
  db.prisma.memory.update.mockResolvedValue(storedRow())
  db.prisma.memory.findUnique.mockResolvedValue(storedRow())
})

describe('normalizeMemoryTags', () => {
  it('recorta, descarta vacíos/no textos, deduplica y limita a 8', () => {
    const tags = normalizeMemoryTags([
      ' café ',
      '',
      '   ',
      42,
      'café',
      'a',
      'b',
      'c',
      'd',
      'e',
      'f',
      'g',
      'h',
      'i',
    ])
    expect(tags).toEqual(['café', 'a', 'b', 'c', 'd', 'e', 'f', 'g'])
    expect(normalizeMemoryTags('no-es-array')).toEqual([])
  })
})

describe('parseMemoryPatch', () => {
  it('rechaza cuerpos que no son objeto o sin campos', () => {
    expect(parseMemoryPatch(null).error).toMatch(/objeto JSON/)
    expect(parseMemoryPatch([]).error).toMatch(/objeto JSON/)
    expect(parseMemoryPatch({ id: MEM_ID }).error).toMatch(/ningún campo/)
  })

  it('valida listas blancas, contenido, puntuaciones, etiquetas y archivado', () => {
    expect(parseMemoryPatch({ type: 'inventado' }).error).toMatch(/Tipo de memoria/)
    expect(parseMemoryPatch({ category: 'inventada' }).error).toMatch(/Categoría/)
    expect(parseMemoryPatch({ content: '   ' }).error).toMatch(/vacío/)
    expect(parseMemoryPatch({ content: 'x'.repeat(4001) }).error).toMatch(/4000/)
    expect(parseMemoryPatch({ importance: 2 }).error).toMatch(/importance/)
    expect(parseMemoryPatch({ confidence: Number.NaN }).error).toMatch(/confidence/)
    expect(parseMemoryPatch({ tags: 'x' }).error).toMatch(/tags/)
    expect(parseMemoryPatch({ isCompressed: 'sí' }).error).toMatch(/isCompressed/)
  })

  it('normaliza contenido y etiquetas e ignora campos ajenos como id', () => {
    const parsed = parseMemoryPatch({
      id: MEM_ID,
      content: '  al usuario usa Neovim  ',
      importance: 0.8,
      category: 'skill',
      tags: [' editor ', '', 'editor', 'vim'],
    })
    expect(parsed.error).toBeNull()
    expect(parsed.patch).toEqual({
      content: 'al usuario usa Neovim',
      importance: 0.8,
      category: 'skill',
      tags: ['editor', 'vim'],
    })
  })
})

describe('createMemory validación', () => {
  it('rechaza tipo, categoría y contenido fuera de contrato sin tocar la base', async () => {
    await expect(
      createMemory({ type: 'inventado', category: 'fact', content: 'x' }),
    ).rejects.toThrow(/Tipo de memoria/)
    await expect(
      createMemory({ type: 'long_term', category: 'inventada', content: 'x' }),
    ).rejects.toThrow(/Categoría/)
    await expect(
      createMemory({ type: 'long_term', category: 'fact', content: 'x'.repeat(4001) }),
    ).rejects.toThrow(/4000/)
    expect(embedMod.embed).not.toHaveBeenCalled()
    expect(db.prisma.$executeRaw).not.toHaveBeenCalled()
  })

  it('inserta las etiquetas ya normalizadas', async () => {
    await createMemory({
      type: 'long_term',
      category: 'preference',
      content: 'al usuario le gusta el café',
      tags: [' café ', '', 'café', 'bebida'],
    })

    const params = db.prisma.$executeRaw.mock.calls[0]
    expect(params).toContain(JSON.stringify(['café', 'bebida']))
  })
})

describe('updateMemory validación', () => {
  it('rechaza campos inválidos sin actualizar ni gastar embeddings', async () => {
    await expect(updateMemory(MEM_ID, { type: 'inventado' })).rejects.toThrow(/Tipo de memoria/)
    await expect(updateMemory(MEM_ID, { category: 'inventada' })).rejects.toThrow(/Categoría/)
    await expect(updateMemory(MEM_ID, { content: '' })).rejects.toThrow(/vacío/)
    await expect(updateMemory(MEM_ID, { content: 'x'.repeat(4001) })).rejects.toThrow(/4000/)
    await expect(updateMemory(MEM_ID, { importance: -0.1 })).rejects.toThrow(/importance/)
    await expect(updateMemory(MEM_ID, { confidence: 1.2 })).rejects.toThrow(/confidence/)
    expect(db.prisma.$executeRaw).not.toHaveBeenCalled()
    expect(embedMod.embed).not.toHaveBeenCalled()
  })

  it('guarda etiquetas normalizadas, contenido recortado y vector en un solo UPDATE', async () => {
    await updateMemory(MEM_ID, {
      content: '  al usuario usa Neovim  ',
      tags: [' editor ', '', 'editor', 'vim'],
    })

    const arg = lastSql()
    expect(arg.sql).toContain('UPDATE "Memory"')
    expect(arg.sql).toContain('"embedding" =')
    expect(arg.values).toEqual(
      expect.arrayContaining([
        'al usuario usa Neovim',
        JSON.stringify(['editor', 'vim']),
        '[0.1,0.2]',
        MEM_ID,
      ]),
    )
  })

  it('desarchiva al editar cualquier campo (también solo etiquetas o tipo)', async () => {
    db.prisma.memory.findUnique.mockResolvedValue(storedRow({ isCompressed: false }))

    await updateMemory(MEM_ID, { tags: ['nueva'] })
    let arg = lastSql()
    expect(arg.sql).toContain('"isCompressed" = false')
    expect(arg.values).toContain(JSON.stringify(['nueva']))

    await updateMemory(MEM_ID, { type: 'semantic' })
    arg = lastSql()
    expect(arg.sql).toContain('"isCompressed" = false')
    expect(arg.values).toContain('semantic')

    // Si se pide archivar explícitamente, manda el booleano.
    await updateMemory(MEM_ID, { isCompressed: true, importance: 0.4 })
    arg = lastSql()
    expect(arg.sql).not.toContain('"isCompressed" = false')
    expect(arg.values).toEqual(expect.arrayContaining([true, 0.4]))
  })

  it('si el embedding falla guarda el contenido nuevo con vector nulo y avisa pending', async () => {
    db.prisma.memory.findUnique
      .mockResolvedValueOnce(storedRow({ content: 'contenido viejo' }))
      .mockResolvedValueOnce(storedRow({ content: 'contenido nuevo' }))
    embedMod.embed.mockRejectedValue(new Error('cuota agotada'))
    vi.spyOn(console, 'warn').mockImplementation(() => {})

    const updated = await updateMemory(MEM_ID, { content: 'contenido nuevo' })

    expect(updated.embeddingPending).toBe(true)
    const arg = lastSql()
    expect(arg.sql).toContain('"embedding" = NULL')
    expect(arg.values).toContain('contenido nuevo')
    expect(arg.values).not.toContain('[0.1,0.2]')
    // Sin vector nuevo no se buscan vecinos para detectar conflictos.
    expect(db.prisma.$queryRaw).not.toHaveBeenCalled()
  })

  it('no re-embebe ni pisa el vector si el contenido no cambió', async () => {
    const updated = await updateMemory(MEM_ID, {
      content: 'al usuario le gusta el café',
      importance: 0.8,
    })

    expect(embedMod.embed).not.toHaveBeenCalled()
    expect(db.prisma.$queryRaw).not.toHaveBeenCalled()
    const arg = lastSql()
    expect(arg.sql).not.toContain('"embedding"')
    expect(arg.sql).not.toContain('"content"')
    expect(arg.values).toEqual(expect.arrayContaining([0.8, MEM_ID]))
    expect(updated.embeddingPending).toBeUndefined()
    expect(updated.conflicts).toBeUndefined()
  })

  it('al cambiar el contenido busca vecinos y devuelve conflictos de valor', async () => {
    db.prisma.memory.findUnique
      .mockResolvedValueOnce(storedRow({ content: 'mi color favorito es azul' }))
      .mockResolvedValueOnce(storedRow({ content: 'mi color favorito es rojo' }))
    db.prisma.$queryRaw.mockResolvedValueOnce([
      {
        id: '22222222-2222-4222-8222-222222222222',
        type: 'long_term',
        category: 'preference',
        content: 'mi color favorito es azul',
        importance: 0.7,
        confidence: 0.9,
        tags: [],
        source: 'assistant',
        isCompressed: false,
        createdAt: new Date('2026-01-01T00:00:00Z'),
        similarity: 0.91,
      },
    ])

    const updated = await updateMemory(MEM_ID, { content: 'mi color favorito es rojo' })

    expect(embedMod.embed).toHaveBeenCalledWith('passage: mi color favorito es rojo')
    expect(db.prisma.$queryRaw).toHaveBeenCalledTimes(1)
    expect(updated.conflicts).toEqual([
      expect.objectContaining({
        id: '22222222-2222-4222-8222-222222222222',
        content: 'mi color favorito es azul',
        similarity: 0.91,
        reason: 'value',
      }),
    ])
  })

  it('si falla la búsqueda de conflictos al editar, actualiza igual', async () => {
    db.prisma.memory.findUnique
      .mockResolvedValueOnce(storedRow({ content: 'contenido viejo' }))
      .mockResolvedValueOnce(storedRow({ content: 'contenido nuevo' }))
    db.prisma.$queryRaw.mockRejectedValueOnce(new Error('db caída'))
    vi.spyOn(console, 'warn').mockImplementation(() => {})

    const updated = await updateMemory(MEM_ID, { content: 'contenido nuevo' })

    expect(updated.content).toBe('contenido nuevo')
    expect(updated.conflicts).toBeUndefined()
    expect(updated.embeddingPending).toBeUndefined()
  })

  it('lanza Memoria no encontrada si la memoria no existe antes de editar', async () => {
    db.prisma.memory.findUnique.mockResolvedValueOnce(null)
    await expect(updateMemory(MEM_ID, { importance: 0.4 })).rejects.toThrow('Memoria no encontrada')
    expect(db.prisma.$executeRaw).not.toHaveBeenCalled()
  })

  it('lanza Memoria no encontrada si el UPDATE no afectó filas', async () => {
    db.prisma.$executeRaw.mockResolvedValue(0)
    await expect(updateMemory(MEM_ID, { importance: 0.4 })).rejects.toThrow('Memoria no encontrada')
  })
})

function lastSql(): { sql: string; values: unknown[] } {
  return db.prisma.$executeRaw.mock.calls.at(-1)?.[0] as { sql: string; values: unknown[] }
}
