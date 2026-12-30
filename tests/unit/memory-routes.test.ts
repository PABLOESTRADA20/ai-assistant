import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * Rutas `/api/memory*`: validación de JSON/query, normalización de entrada,
 * auditoría en PATCH y códigos 400/404/429/500 sin filtrar errores de Prisma.
 */
const memoryMod = vi.hoisted(() => ({
  searchMemories: vi.fn(),
  searchMemoriesHybrid: vi.fn(),
  getMemoryStats: vi.fn(),
  createMemory: vi.fn(),
  findMemoryById: vi.fn(),
  updateMemory: vi.fn(),
  deleteMemory: vi.fn(),
}))
const changelogMod = vi.hoisted(() => ({
  MAX_CHANGES_PER_MINUTE: 12,
  countRecentChanges: vi.fn(),
  recordChange: vi.fn(),
}))

vi.mock('@/app/lib/memory', () => memoryMod)
vi.mock('@/app/lib/changelog', () => changelogMod)

import { GET as memoryGet, POST as memoryPost } from '@/app/api/memory/route'
import { PATCH as memoryPatch, DELETE as memoryDelete } from '@/app/api/memory/[id]/route'
import { POST as searchPost } from '@/app/api/memory/search/route'

const MEM_ID = '11111111-1111-4111-8111-111111111111'
const CHANGE_ID = '33333333-3333-4333-8333-333333333333'

const row = (over: Record<string, unknown> = {}) => ({
  id: MEM_ID,
  type: 'factual',
  category: 'fact',
  content: 'al usuario le gusta el café',
  importance: 0.5,
  confidence: 0.6,
  tags: [],
  source: 'manual',
  isCompressed: false,
  createdAt: new Date('2026-01-01T00:00:00Z'),
  ...over,
})

const stats = { total: 1, compressed: 0, byType: {}, byCategory: {}, avgImportance: 0.5, updatedAt: '' }

function call(
  handler: (req: Request, ctx: never) => Promise<Response>,
  url: string,
  init?: RequestInit,
) {
  return handler(new Request(url, init), {} as never)
}

function jsonRequest(url: string, method: string, body: unknown) {
  return call(
    method === 'PATCH' ? (memoryPatch as never) : method === 'DELETE' ? (memoryDelete as never) : (memoryPost as never),
    url,
    {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: typeof body === 'string' ? body : JSON.stringify(body),
    },
  )
}

const patchReq = (body: unknown, id = MEM_ID) =>
  memoryPatch(
    new Request(`http://localhost/api/memory/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: typeof body === 'string' ? body : JSON.stringify(body),
    }),
    { params: Promise.resolve({ id }) } as never,
  )

const deleteReq = (id = MEM_ID) =>
  memoryDelete(new Request(`http://localhost/api/memory/${id}`, { method: 'DELETE' }), {
    params: Promise.resolve({ id }),
  } as never)

beforeEach(() => {
  vi.clearAllMocks()
  memoryMod.searchMemories.mockResolvedValue([row()])
  memoryMod.searchMemoriesHybrid.mockResolvedValue([row({ match: 'both' })])
  memoryMod.getMemoryStats.mockResolvedValue(stats)
  memoryMod.createMemory.mockResolvedValue(row())
  memoryMod.findMemoryById.mockResolvedValue(row())
  memoryMod.updateMemory.mockResolvedValue(row())
  memoryMod.deleteMemory.mockResolvedValue(undefined)
  changelogMod.countRecentChanges.mockResolvedValue(0)
  changelogMod.recordChange.mockResolvedValue({ id: CHANGE_ID })
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('GET /api/memory', () => {
  it('rechaza filtros de consulta inválidos con 400 sin llamar a Prisma', async () => {
    for (const query of [
      'limit=abc',
      'limit=-5',
      'limit=0',
      'limit=1.5',
      'minImportance=abc',
      'minImportance=1.5',
      'type=inventado',
      'category=inventada',
    ]) {
      const res = await call(memoryGet, `http://localhost/api/memory?${query}`)
      expect(res.status).toBe(400)
    }
    expect(memoryMod.searchMemories).not.toHaveBeenCalled()
  })

  it('acota limit a 200 y pasa filtros válidos', async () => {
    const res = await call(
      memoryGet,
      'http://localhost/api/memory?limit=999&minImportance=0.7&type=long_term&category=fact&q=caf%C3%A9',
    )

    expect(res.status).toBe(200)
    expect(memoryMod.searchMemories).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'long_term',
        category: 'fact',
        q: 'café',
        minImportance: 0.7,
        limit: 200,
        includeCompressed: false,
      }),
    )
  })

  it('oculta errores internos de Prisma tras un 500 genérico', async () => {
    memoryMod.searchMemories.mockRejectedValue(
      new Error('PrismaClientValidationError: invalid take value -5'),
    )

    const res = await call(memoryGet, 'http://localhost/api/memory')

    expect(res.status).toBe(500)
    const body = await res.json()
    expect(body).toEqual({ error: 'Error interno del servidor' })
  })
})

describe('POST /api/memory', () => {
  it('devuelve 400 ante JSON inválido o cuerpo no objeto', async () => {
    for (const raw of ['{roto', '[]', 'null', '5']) {
      const res = await jsonRequest('http://localhost/api/memory', 'POST', raw)
      expect(res.status).toBe(400)
      expect((await res.json()).error).toMatch(/JSON inválido/)
    }
    expect(memoryMod.createMemory).not.toHaveBeenCalled()
  })

  it('valida contenido, tipo, categoría, puntuaciones y etiquetas', async () => {
    const invalid = [
      {},
      { content: '   ' },
      { content: 'x'.repeat(4001) },
      { content: 'x', type: 'inventado' },
      { content: 'x', category: 'inventada' },
      { content: 'x', importance: 2 },
      { content: 'x', confidence: 'alta' },
      { content: 'x', tags: 'café' },
    ]
    for (const body of invalid) {
      const res = await jsonRequest('http://localhost/api/memory', 'POST', body)
      expect(res.status).toBe(400)
    }
    expect(memoryMod.createMemory).not.toHaveBeenCalled()
  })

  it('aplica valores por defecto y normaliza etiquetas y contenido', async () => {
    const res = await jsonRequest('http://localhost/api/memory', 'POST', {
      content: '  al usuario le gusta el café  ',
      tags: [' café ', '', 42, 'café', 'bebida'],
      source: '  chat  ',
    })

    expect(res.status).toBe(201)
    expect(memoryMod.createMemory).toHaveBeenCalledWith({
      type: 'factual',
      category: 'fact',
      content: 'al usuario le gusta el café',
      importance: 0.5,
      confidence: 0.6,
      tags: ['café', 'bebida'],
      source: 'chat',
    })
  })

  it('incluye warning si la memoria quedó sin embedding', async () => {
    memoryMod.createMemory.mockResolvedValue(row({ embeddingPending: true }))

    const res = await jsonRequest('http://localhost/api/memory', 'POST', { content: 'x' })
    const body = await res.json()

    expect(res.status).toBe(201)
    expect(body.warning).toMatch(/sin embedding/)
  })
})

describe('PATCH /api/memory/[id]', () => {
  it('devuelve 400 ante JSON inválido y valida el parche como la API', async () => {
    expect((await patchReq('{roto')).status).toBe(400)
    for (const body of [
      {},
      { type: 'inventado' },
      { category: 'inventada' },
      { content: '' },
      { importance: 2 },
      { confidence: -1 },
      { tags: 'x' },
      { isCompressed: 'sí' },
    ]) {
      const res = await patchReq(body)
      expect(res.status).toBe(400)
    }
    expect(memoryMod.updateMemory).not.toHaveBeenCalled()
  })

  it('devuelve 404 si la memoria no existe', async () => {
    memoryMod.findMemoryById.mockResolvedValue(null)

    const res = await patchReq({ importance: 0.9 })

    expect(res.status).toBe(404)
    expect(memoryMod.updateMemory).not.toHaveBeenCalled()
  })

  it('actualiza, audita el cambio y devuelve changeId', async () => {
    const updated = row({ content: 'Usa Deno', importance: 0.9, tags: ['deno'] })
    memoryMod.updateMemory.mockResolvedValue(updated)

    const res = await patchReq({ content: ' Usa Deno ', importance: 0.9, tags: [' deno ', 'deno'] })

    expect(res.status).toBe(200)
    expect(memoryMod.updateMemory).toHaveBeenCalledWith(MEM_ID, {
      content: 'Usa Deno',
      importance: 0.9,
      tags: ['deno'],
    })
    expect(changelogMod.recordChange).toHaveBeenCalledWith({
      entity: 'memory',
      entityId: MEM_ID,
      before: expect.objectContaining({ content: 'al usuario le gusta el café', isCompressed: false }),
      after: expect.objectContaining({ content: 'Usa Deno', importance: 0.9, isCompressed: false }),
    })
    expect(await res.json()).toMatchObject({ changeId: CHANGE_ID, memory: { id: MEM_ID } })
  })

  it('corta con 429 si hay demasiados cambios seguidos', async () => {
    changelogMod.countRecentChanges.mockResolvedValue(12)

    const res = await patchReq({ importance: 0.9 })

    expect(res.status).toBe(429)
    expect(memoryMod.updateMemory).not.toHaveBeenCalled()
  })
})

describe('DELETE /api/memory/[id]', () => {
  it('devuelve 404 si no existía y 200 si borra', async () => {
    memoryMod.deleteMemory.mockRejectedValueOnce(new Error('Memoria no encontrada'))
    const missing = await deleteReq()
    expect(missing.status).toBe(404)
    expect(await missing.json()).toEqual({ error: 'Memoria no encontrada' })

    const ok = await deleteReq()
    expect(ok.status).toBe(200)
    expect(await ok.json()).toEqual({ ok: true })
  })
})

describe('POST /api/memory/search', () => {
  it('devuelve 400 ante JSON inválido o parámetros inválidos', async () => {
    const badJson = await call(searchPost, 'http://localhost/api/memory/search', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{roto',
    })
    expect(badJson.status).toBe(400)

    for (const body of [
      {},
      { query: '   ' },
      { query: 'café', limit: 0 },
      { query: 'café', limit: '5' },
      { query: 'café', minSimilarity: 2 },
    ]) {
      const res = await call(searchPost, 'http://localhost/api/memory/search', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
      expect(res.status).toBe(400)
    }
  })

  it('busca con límite acotado a 50 y umbral validado', async () => {
    const res = await call(searchPost, 'http://localhost/api/memory/search', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: '  café  ', limit: 999, minSimilarity: 0.2 }),
    })

    expect(res.status).toBe(200)
    expect(memoryMod.searchMemoriesHybrid).toHaveBeenCalledWith('café', 50, 0.2)
    expect(await res.json()).toMatchObject({ mode: 'hybrid', memories: [{ match: 'both' }] })
  })
})


