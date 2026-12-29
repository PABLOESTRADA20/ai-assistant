import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * Reindexado de memorias pendientes (`embedding IS NULL`): completa solo las
 * filas sin vector, corta ante el primer fallo de Workers AI y devuelve
 * cuántas quedan pendientes.
 */
const db = vi.hoisted(() => ({
  prisma: {
    $queryRaw: vi.fn(),
    $executeRaw: vi.fn(),
  },
}))
const embedMod = vi.hoisted(() => ({ embed: vi.fn() }))

vi.mock('@/app/lib/prisma', () => ({ prisma: db.prisma }))
vi.mock('@/app/lib/llm-embed', () => ({
  embed: embedMod.embed,
  MODEL: '@cf/baai/bge-m3',
  EMBEDDING_DIM: 1024,
}))

const { reindexMemoryEmbeddings } = await import('@/app/lib/memory')

beforeEach(() => {
  vi.clearAllMocks()
  vi.spyOn(console, 'warn').mockImplementation(() => {})
})

describe('reindexMemoryEmbeddings', () => {
  it('recalcula los vectores pendientes y devuelve cuántos quedan', async () => {
    db.prisma.$queryRaw
      .mockResolvedValueOnce([
        { id: '11111111-1111-4111-8111-111111111111', content: 'memoria uno' },
        { id: '22222222-2222-4222-8222-222222222222', content: 'memoria dos' },
      ])
      .mockResolvedValueOnce([{ count: 0 }])
    embedMod.embed.mockResolvedValue('[0.1,0.2]')
    db.prisma.$executeRaw.mockResolvedValue(1)

    const res = await reindexMemoryEmbeddings()

    expect(res).toEqual({ pending: 0, reindexed: 2, failed: 0 })
    expect(embedMod.embed).toHaveBeenNthCalledWith(1, 'passage: memoria uno')
    expect(embedMod.embed).toHaveBeenNthCalledWith(2, 'passage: memoria dos')
    expect(db.prisma.$executeRaw).toHaveBeenCalledTimes(2)
  })

  it('corta ante el primer fallo y deja constancia de las pendientes', async () => {
    db.prisma.$queryRaw
      .mockResolvedValueOnce([
        { id: '11111111-1111-4111-8111-111111111111', content: 'memoria uno' },
        { id: '22222222-2222-4222-8222-222222222222', content: 'memoria dos' },
      ])
      .mockResolvedValueOnce([{ count: 2 }])
    embedMod.embed.mockRejectedValue(new Error('cuota agotada'))

    const res = await reindexMemoryEmbeddings()

    expect(res).toEqual({ pending: 2, reindexed: 0, failed: 1 })
    expect(embedMod.embed).toHaveBeenCalledTimes(1)
    expect(db.prisma.$executeRaw).not.toHaveBeenCalled()
  })

  it('respeta el límite de lote solicitado', async () => {
    db.prisma.$queryRaw
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ count: 0 }])

    await reindexMemoryEmbeddings({ limit: 7 })

    // El SQL crudo recibe el límite como valor parametrizado.
    const [, ...values] = db.prisma.$queryRaw.mock.calls[0]
    expect(values).toContain(7)
  })
})
