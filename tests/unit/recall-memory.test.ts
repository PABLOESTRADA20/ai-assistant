import { beforeEach, describe, expect, it, vi } from 'vitest'
import { MEMORY_CONTENT_MAX } from '@/app/lib/memory-meta'
import { executeToolCall } from '@/app/lib/tools'

const memoryMod = vi.hoisted(() => ({
  searchMemoriesHybrid: vi.fn(),
  getContext: vi.fn(),
  setContext: vi.fn(),
}))

vi.mock('@/app/lib/memory', () => ({
  MEMORY_TYPES: {
    longTerm: 'long_term',
    episodic: 'episodic',
    factual: 'factual',
    procedural: 'procedural',
    semantic: 'semantic',
  },
  MEMORY_CATEGORIES: {
    preference: 'preference',
    knowledge: 'knowledge',
    event: 'event',
    skill: 'skill',
    fact: 'fact',
  },
  searchMemoriesHybrid: memoryMod.searchMemoriesHybrid,
  getContext: memoryMod.getContext,
  setContext: memoryMod.setContext,
}))

const call = (args: Record<string, unknown>) =>
  executeToolCall({
    id: 'call-1',
    type: 'function',
    function: { name: 'recall_memory', arguments: JSON.stringify(args) },
  } as never)

const row = (over: Record<string, unknown> = {}) => ({
  id: '11111111-1111-4111-8111-111111111111',
  type: 'long_term',
  category: 'preference',
  content: 'A Pablo le gusta el café sin azúcar',
  importance: 0.9,
  confidence: 0.8,
  tags: ['café', 'preferencia'],
  similarity: 0.63,
  match: 'both',
  createdAt: new Date('2026-01-01T00:00:00Z'),
  ...over,
})

beforeEach(() => {
  vi.clearAllMocks()
  memoryMod.getContext.mockResolvedValue({})
  memoryMod.setContext.mockResolvedValue(undefined)
  memoryMod.searchMemoriesHybrid.mockResolvedValue([row()])
})

describe('recall_memory', () => {
  it('devuelve detalle completo y piso bajo por defecto', async () => {
    const out = JSON.parse(await call({ query: 'café' }))
    expect(memoryMod.searchMemoriesHybrid).toHaveBeenCalledWith('café', 5, 0.15)
    expect(out.count).toBe(1)
    expect(out.memories[0]).toMatchObject({
      id: '11111111-1111-4111-8111-111111111111',
      content: 'A Pablo le gusta el café sin azúcar',
      type: 'long_term',
      category: 'preference',
      importance: 0.9,
      confidence: 0.8,
      tags: ['café', 'preferencia'],
      similarity: 0.63,
      match: 'both',
      createdAt: '2026-01-01T00:00:00.000Z',
      recalledAt: '2026-01-01T00:00:00.000Z',
    })
  })

  it('respeta limit y lo acota entre 1 y 10', async () => {
    await call({ query: 'café', limit: 8 })
    expect(memoryMod.searchMemoriesHybrid).toHaveBeenCalledWith('café', 8, 0.15)

    await call({ query: 'café', limit: 99 })
    expect(memoryMod.searchMemoriesHybrid).toHaveBeenLastCalledWith('café', 10, 0.15)

    await call({ query: 'café', limit: 0 })
    expect(memoryMod.searchMemoriesHybrid).toHaveBeenLastCalledWith('café', 1, 0.15)

    await call({ query: 'café', limit: 'no es número' })
    expect(memoryMod.searchMemoriesHybrid).toHaveBeenLastCalledWith('café', 5, 0.15)

    await call({ query: 'café', limit: null })
    expect(memoryMod.searchMemoriesHybrid).toHaveBeenLastCalledWith('café', 5, 0.15)

    await call({ query: 'café', limit: '' })
    expect(memoryMod.searchMemoriesHybrid).toHaveBeenLastCalledWith('café', 5, 0.15)
  })

  it('avisa con count=0 cuando no hay memorias relevantes', async () => {
    memoryMod.searchMemoriesHybrid.mockResolvedValue([])
    const out = JSON.parse(await call({ query: 'algo inexistente' }))
    expect(out).toMatchObject({ memories: [], count: 0 })
    expect(out.note).toMatch(/No hay memorias/)
  })

  it('devuelve error acotado si falla la búsqueda', async () => {
    memoryMod.searchMemoriesHybrid.mockRejectedValue(new Error('db caída'))
    const out = JSON.parse(await call({ query: 'café' }))
    expect(out.error).toMatch(/Error recordando/)
  })

  it('el tope de contenido de memoria permite textos detallados', () => {
    expect(MEMORY_CONTENT_MAX).toBe(4000)
  })
})
