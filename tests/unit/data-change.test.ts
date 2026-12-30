import { beforeEach, describe, expect, it, vi } from 'vitest'
import { executeToolCall } from '@/app/lib/tools'

/**
 * Herramientas de modificación de datos (FASE 4): `save_memory`,
 * `forget_memory`, `update_memory`, `update_cloud_note` y `revert_change`.
 *
 * Se mockean los tres módulos que tocan datos (memory, notes, changelog) para
 * no depender de red ni de Postgres. Lo que se comprueba aquí es la lógica:
 * id obligatorio, lista blanca de campos, topes, límite anti edición masiva,
 * auditoría antes/después y reversión. La auditoría REAL (el SQL crudo de
 * `changelog.ts`) se valida con `npm run db:smoke-changelog` contra la base.
 */
const memoryMod = vi.hoisted(() => ({
  createMemory: vi.fn(),
  findMemoryById: vi.fn(),
  updateMemory: vi.fn(),
  // quota.ts importa estas dos desde el mismo módulo; deben existir en el mock.
  getContext: vi.fn(),
  setContext: vi.fn(),
}))
const notesMod = vi.hoisted(() => ({ getNote: vi.fn(), updateNote: vi.fn() }))
const brainMod = vi.hoisted(() => ({ mirrorNoteToMemory: vi.fn() }))
const changeMod = vi.hoisted(() => ({
  MAX_CHANGES_PER_MINUTE: 12,
  recordChange: vi.fn(),
  countRecentChanges: vi.fn(),
  getChange: vi.fn(),
  latestChange: vi.fn(),
  markReverted: vi.fn(),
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
  createMemory: memoryMod.createMemory,
  findMemoryById: memoryMod.findMemoryById,
  updateMemory: memoryMod.updateMemory,
  getContext: memoryMod.getContext,
  setContext: memoryMod.setContext,
}))
vi.mock('@/app/lib/notes', () => ({
  getNote: notesMod.getNote,
  updateNote: notesMod.updateNote,
}))
vi.mock('@/app/lib/brain', () => ({
  mirrorNoteToMemory: brainMod.mirrorNoteToMemory,
}))
vi.mock('@/app/lib/changelog', () => ({
  MAX_CHANGES_PER_MINUTE: changeMod.MAX_CHANGES_PER_MINUTE,
  recordChange: changeMod.recordChange,
  countRecentChanges: changeMod.countRecentChanges,
  getChange: changeMod.getChange,
  latestChange: changeMod.latestChange,
  markReverted: changeMod.markReverted,
}))

const MEM_ID = '11111111-1111-4111-8111-111111111111'
const NOTE_ID = '22222222-2222-4222-8222-222222222222'
const CHANGE_ID = '33333333-3333-4333-8333-333333333333'

/** Llama a una herramienta como lo haría el bucle de tool-calling. */
const call = (name: string, args: Record<string, unknown>) =>
  executeToolCall({
    id: 'call-1',
    type: 'function',
    function: { name, arguments: JSON.stringify(args) },
  } as never)

const memoryRow = (over: Record<string, unknown> = {}) => ({
  id: MEM_ID,
  type: 'fact',
  category: 'perfil',
  content: 'Usa Next.js',
  importance: 0.5,
  confidence: 0.5,
  tags: ['stack'],
  source: 'conversation',
  isCompressed: false,
  createdAt: new Date('2026-01-01T00:00:00Z'),
  ...over,
})

const noteRow = (over: Record<string, unknown> = {}) => ({
  id: NOTE_ID,
  title: 'Ideas',
  content: 'contenido',
  tags: ['x'],
  source: 'aria',
  pinned: false,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  ...over,
})

const changeRow = (over: Record<string, unknown> = {}) => ({
  id: CHANGE_ID,
  entity: 'memory',
  entityId: MEM_ID,
  action: 'update',
  before: { content: 'Usa Next.js', importance: 0.5, confidence: 0.5, category: 'perfil', type: 'fact', tags: ['stack'] },
  after: { content: 'Usa Deno' },
  actor: 'aria',
  revertedAt: null,
  createdAt: '2026-01-01T00:00:00.000Z',
  ...over,
})

beforeEach(() => {
  vi.clearAllMocks()
  changeMod.countRecentChanges.mockResolvedValue(0)
  changeMod.recordChange.mockResolvedValue({ id: CHANGE_ID })
  brainMod.mirrorNoteToMemory.mockResolvedValue(true)
})

describe('save_memory', () => {
  it('rechaza contenido vacío y no toca la base', async () => {
    const res = JSON.parse(await call('save_memory', { content: '   ' }))
    expect(res.error).toMatch(/contenido/)
    expect(memoryMod.createMemory).not.toHaveBeenCalled()
  })

  it('acota el contenido al máximo configurado', async () => {
    const res = JSON.parse(await call('save_memory', { content: 'x'.repeat(4001) }))
    expect(res.error).toMatch(/4000/)
    expect(memoryMod.createMemory).not.toHaveBeenCalled()
  })

  it('valida tipo, categoría e importance contra la lista blanca', async () => {
    expect(JSON.parse(await call('save_memory', { content: 'x', type: 'otro' })).error).toMatch(
      /Tipo de memoria/,
    )
    expect(
      JSON.parse(await call('save_memory', { content: 'x', category: 'otra' })).error,
    ).toMatch(/Categoría/)
    expect(JSON.parse(await call('save_memory', { content: 'x', importance: 2 })).error).toMatch(
      /importance/,
    )
    expect(memoryMod.createMemory).not.toHaveBeenCalled()
  })

  it('guarda con valores por defecto y devuelve el id', async () => {
    memoryMod.createMemory.mockResolvedValue(
      memoryRow({
        id: MEM_ID,
        type: 'long_term',
        category: 'fact',
        content: 'al usuario le gusta el café',
        importance: 0.7,
        tags: [],
      }),
    )

    const res = JSON.parse(
      await call('save_memory', { content: 'al usuario le gusta el café' }),
    )

    expect(res.success).toBe(true)
    expect(res.id).toBe(MEM_ID)
    expect(memoryMod.createMemory).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'long_term',
        category: 'fact',
        content: 'al usuario le gusta el café',
        importance: 0.7,
        confidence: 0.9,
        source: 'assistant',
      }),
    )
  })

  it('recorta etiquetas y avisa si se guardó sin embedding', async () => {
    memoryMod.createMemory.mockResolvedValue(
      memoryRow({
        embeddingPending: true,
        tags: ['stack', 'editor'],
      }),
    )

    const res = JSON.parse(
      await call('save_memory', {
        content: 'al usuario le gusta VS Code',
        type: 'long_term',
        category: 'preference',
        importance: 0.9,
        tags: [' stack ', 42, 'editor'],
      }),
    )

    expect(res.success).toBe(true)
    expect(res.warning).toMatch(/sin embedding/)
    expect(memoryMod.createMemory).toHaveBeenCalledWith(
      expect.objectContaining({ tags: ['stack', 'editor'], importance: 0.9 }),
    )
  })

  it('informa cuando la memoria se fusionó con una casi idéntica', async () => {
    memoryMod.createMemory.mockResolvedValue(memoryRow({ merged: true }))

    const res = JSON.parse(await call('save_memory', { content: 'al usuario le gusta el café' }))

    expect(res.success).toBe(true)
    expect(res.merged).toBe(true)
    expect(res.message).toMatch(/reforzada/)
  })

  it('devuelve conflictos y combina los avisos sin borrar nada', async () => {
    memoryMod.createMemory.mockResolvedValue(
      memoryRow({
        embeddingPending: true,
        conflicts: [
          {
            id: '22222222-2222-4222-8222-222222222222',
            type: 'long_term',
            category: 'preference',
            content: 'al usuario no le gusta el café',
            similarity: 0.88,
            reason: 'negation',
          },
        ],
      }),
    )

    const res = JSON.parse(await call('save_memory', { content: 'al usuario le gusta el café' }))

    expect(res.conflicts).toHaveLength(1)
    expect(res.warning).toMatch(/contradecirla/)
    expect(res.warning).toMatch(/sin embedding/)
    // El conflicto solo se informa: la herramienta no archiva ni borra.
    expect(memoryMod.updateMemory).not.toHaveBeenCalled()
  })
})

describe('forget_memory', () => {
  it('rechaza un id que no es uuid y no toca nada', async () => {
    const res = JSON.parse(await call('forget_memory', { id: 'nope' }))
    expect(res.error).toMatch(/id de memoria válido/)
    expect(memoryMod.updateMemory).not.toHaveBeenCalled()
    expect(changeMod.recordChange).not.toHaveBeenCalled()
  })

  it('archiva en vez de borrar y audita el cambio', async () => {
    memoryMod.findMemoryById.mockResolvedValue(memoryRow())
    memoryMod.updateMemory.mockResolvedValue(memoryRow({ isCompressed: true }))

    const res = JSON.parse(await call('forget_memory', { id: MEM_ID }))

    expect(res.success).toBe(true)
    expect(res.changeId).toBe(CHANGE_ID)
    expect(res.memory.isCompressed).toBe(true)
    expect(memoryMod.updateMemory).toHaveBeenCalledWith(MEM_ID, { isCompressed: true })
    expect(changeMod.recordChange).toHaveBeenCalledWith({
      entity: 'memory',
      entityId: MEM_ID,
      before: expect.objectContaining({ isCompressed: false }),
      after: expect.objectContaining({ isCompressed: true }),
    })
  })

  it('no falla si ya estaba archivada', async () => {
    memoryMod.findMemoryById.mockResolvedValue(memoryRow({ isCompressed: true }))
    const res = JSON.parse(await call('forget_memory', { id: MEM_ID }))
    expect(res.success).toBe(true)
    expect(res.alreadyArchived).toBe(true)
    expect(memoryMod.updateMemory).not.toHaveBeenCalled()
  })

  it('informa si la memoria no existe', async () => {
    memoryMod.findMemoryById.mockResolvedValue(null)
    const res = JSON.parse(await call('forget_memory', { id: MEM_ID }))
    expect(res.error).toMatch(/No encontré/)
  })

  it('respeta el límite anti edición masiva', async () => {
    memoryMod.findMemoryById.mockResolvedValue(memoryRow())
    changeMod.countRecentChanges.mockResolvedValue(12)

    const res = JSON.parse(await call('forget_memory', { id: MEM_ID }))

    expect(res.error).toMatch(/Demasiados cambios/)
    expect(memoryMod.updateMemory).not.toHaveBeenCalled()
  })
})

describe('update_memory', () => {
  it('rechaza un id que no es uuid y no toca nada', async () => {
    const res = JSON.parse(await call('update_memory', { id: 'nope', content: 'x' }))
    expect(res.error).toMatch(/id de memoria válido/)
    expect(memoryMod.updateMemory).not.toHaveBeenCalled()
  })

  it('exige al menos un campo que cambiar', async () => {
    const res = JSON.parse(await call('update_memory', { id: MEM_ID }))
    expect(res.error).toMatch(/ningún campo/)
  })

  it('acota el contenido al máximo configurado', async () => {
    const res = JSON.parse(await call('update_memory', { id: MEM_ID, content: 'x'.repeat(4001) }))
    expect(res.error).toMatch(/4000/)
    expect(memoryMod.updateMemory).not.toHaveBeenCalled()
  })

  it('valida el rango de importance', async () => {
    const res = JSON.parse(await call('update_memory', { id: MEM_ID, importance: 2 }))
    expect(res.error).toMatch(/importance/)
  })

  it('valida tipo y categoría contra la lista blanca y normaliza etiquetas', async () => {
    expect(
      JSON.parse(await call('update_memory', { id: MEM_ID, type: 'inventado' })).error,
    ).toMatch(/Tipo de memoria/)
    expect(
      JSON.parse(await call('update_memory', { id: MEM_ID, category: 'inventada' })).error,
    ).toMatch(/Categoría/)
    expect(memoryMod.updateMemory).not.toHaveBeenCalled()

    memoryMod.findMemoryById.mockResolvedValue(memoryRow())
    memoryMod.updateMemory.mockResolvedValue(memoryRow({ tags: ['x', 'y'] }))

    const ok = JSON.parse(
      await call('update_memory', {
        id: MEM_ID,
        category: 'knowledge',
        type: 'factual',
        tags: [' x ', '', 42, 'x', 'y'],
      }),
    )

    expect(ok.success).toBe(true)
    expect(memoryMod.updateMemory).toHaveBeenCalledWith(MEM_ID, {
      category: 'knowledge',
      type: 'factual',
      tags: ['x', 'y'],
    })
  })

  it('actualiza y audita el valor anterior y el nuevo', async () => {
    memoryMod.findMemoryById.mockResolvedValue(memoryRow())
    memoryMod.updateMemory.mockResolvedValue(memoryRow({ content: 'Usa Deno', importance: 0.9 }))

    const res = JSON.parse(
      await call('update_memory', { id: MEM_ID, content: 'Usa Deno', importance: 0.9 }),
    )

    expect(res.success).toBe(true)
    expect(res.changeId).toBe(CHANGE_ID)
    expect(memoryMod.updateMemory).toHaveBeenCalledWith(MEM_ID, { content: 'Usa Deno', importance: 0.9 })
    expect(changeMod.recordChange).toHaveBeenCalledWith({
      entity: 'memory',
      entityId: MEM_ID,
      before: expect.objectContaining({ content: 'Usa Next.js', importance: 0.5 }),
      after: expect.objectContaining({ content: 'Usa Deno', importance: 0.9 }),
    })
  })

  it('corta ante demasiados cambios seguidos (anti edición masiva)', async () => {
    memoryMod.findMemoryById.mockResolvedValue(memoryRow())
    changeMod.countRecentChanges.mockResolvedValue(12)

    const res = JSON.parse(await call('update_memory', { id: MEM_ID, importance: 0.9 }))

    expect(res.error).toMatch(/Demasiados cambios/)
    expect(memoryMod.updateMemory).not.toHaveBeenCalled()
    expect(changeMod.recordChange).not.toHaveBeenCalled()
  })

  it('informa si la memoria no existe', async () => {
    memoryMod.findMemoryById.mockResolvedValue(null)
    const res = JSON.parse(await call('update_memory', { id: MEM_ID, importance: 0.9 }))
    expect(res.error).toMatch(/No encontré/)
  })

  it('audita igual si el embedding no se pudo recalcular', async () => {
    memoryMod.findMemoryById.mockResolvedValue(memoryRow())
    memoryMod.updateMemory.mockResolvedValue(
      memoryRow({ content: 'Usa Deno', embeddingPending: true }),
    )

    const res = JSON.parse(await call('update_memory', { id: MEM_ID, content: 'Usa Deno' }))

    expect(res.success).toBe(true)
    expect(res.warning).toMatch(/embedding/)
    expect(res.warning).toMatch(/reindexar/)
    expect(changeMod.recordChange).toHaveBeenCalledTimes(1)
    expect(changeMod.recordChange).toHaveBeenCalledWith(
      expect.objectContaining({ after: expect.objectContaining({ content: 'Usa Deno' }) }),
    )
  })

  it('devuelve conflictos al editar contenido parecido sin archivar nada', async () => {
    memoryMod.findMemoryById.mockResolvedValue(memoryRow())
    memoryMod.updateMemory.mockResolvedValue(
      memoryRow({
        content: 'mi color favorito es rojo',
        conflicts: [
          {
            id: '22222222-2222-4222-8222-222222222222',
            type: 'long_term',
            category: 'preference',
            content: 'mi color favorito es azul',
            similarity: 0.9,
            reason: 'value',
          },
        ],
      }),
    )

    const res = JSON.parse(
      await call('update_memory', { id: MEM_ID, content: 'mi color favorito es rojo' }),
    )

    expect(res.success).toBe(true)
    expect(res.conflicts).toHaveLength(1)
    expect(res.conflicts[0].reason).toBe('value')
    expect(res.warning).toMatch(/contradecirla/)
    expect(memoryMod.updateMemory).toHaveBeenCalledTimes(1)
  })
})

describe('update_cloud_note', () => {
  it('rechaza id inválido y exige campos', async () => {
    expect(JSON.parse(await call('update_cloud_note', { id: 'x', title: 'T' })).error).toMatch(
      /id de nota válido/,
    )
    expect(JSON.parse(await call('update_cloud_note', { id: NOTE_ID })).error).toMatch(/ningún campo/)
  })

  it('actualiza y audita', async () => {
    notesMod.getNote.mockResolvedValue(noteRow())
    notesMod.updateNote.mockResolvedValue(noteRow({ title: 'Ideas v2', pinned: true }))

    const res = JSON.parse(
      await call('update_cloud_note', { id: NOTE_ID, title: 'Ideas v2', pinned: true }),
    )

    expect(res.success).toBe(true)
    expect(res.note.title).toBe('Ideas v2')
    expect(notesMod.updateNote).toHaveBeenCalledWith(NOTE_ID, { title: 'Ideas v2', pinned: true })
    expect(changeMod.recordChange).toHaveBeenCalledWith({
      entity: 'note',
      entityId: NOTE_ID,
      before: expect.objectContaining({ title: 'Ideas', pinned: false }),
      after: expect.objectContaining({ title: 'Ideas v2', pinned: true }),
    })
    // El espejo en Memoria se refresca con la nota ya actualizada.
    expect(brainMod.mirrorNoteToMemory).toHaveBeenCalledWith(
      expect.objectContaining({ id: NOTE_ID, title: 'Ideas v2', pinned: true }),
    )
  })

  it('no falla si refrescar el espejo de la nota falla', async () => {
    notesMod.getNote.mockResolvedValue(noteRow())
    notesMod.updateNote.mockResolvedValue(noteRow({ title: 'Ideas v2' }))
    brainMod.mirrorNoteToMemory.mockRejectedValue(new Error('sin embedding'))

    const res = JSON.parse(await call('update_cloud_note', { id: NOTE_ID, title: 'Ideas v2' }))

    expect(res.success).toBe(true)
    expect(changeMod.recordChange).toHaveBeenCalledTimes(1)
  })

  it('informa si la nota no existe o no se pudo guardar', async () => {
    notesMod.getNote.mockResolvedValue(null)
    expect(JSON.parse(await call('update_cloud_note', { id: NOTE_ID, title: 'X' })).error).toMatch(
      /No encontré/,
    )

    notesMod.getNote.mockResolvedValue(noteRow())
    notesMod.updateNote.mockResolvedValue(null)
    expect(JSON.parse(await call('update_cloud_note', { id: NOTE_ID, title: 'X' })).error).toMatch(
      /No se pudo actualizar/,
    )
    expect(changeMod.recordChange).not.toHaveBeenCalled()
  })
})

describe('revert_change', () => {
  it('exige changeId o entity + entityId', async () => {
    const res = JSON.parse(await call('revert_change', {}))
    expect(res.error).toMatch(/changeId/)
  })

  it('revierte por changeId reaplicando el valor anterior', async () => {
    changeMod.getChange.mockResolvedValue(changeRow())
    memoryMod.findMemoryById.mockResolvedValue(memoryRow({ content: 'Usa Deno' }))
    memoryMod.updateMemory.mockResolvedValue(memoryRow())
    changeMod.markReverted.mockResolvedValue(true)

    const res = JSON.parse(await call('revert_change', { changeId: CHANGE_ID }))

    expect(res.success).toBe(true)
    expect(memoryMod.updateMemory).toHaveBeenCalledWith(
      MEM_ID,
      expect.objectContaining({ content: 'Usa Next.js', importance: 0.5 }),
    )
    expect(changeMod.markReverted).toHaveBeenCalledWith(CHANGE_ID)
  })

  it('restaura el archivado al revertir un forget_memory', async () => {
    changeMod.getChange.mockResolvedValue(
      changeRow({
        before: {
          type: 'fact',
          category: 'perfil',
          content: 'Usa Next.js',
          importance: 0.5,
          confidence: 0.5,
          tags: ['stack'],
          isCompressed: false,
        },
        after: {
          type: 'fact',
          category: 'perfil',
          content: 'Usa Next.js',
          importance: 0.5,
          confidence: 0.5,
          tags: ['stack'],
          isCompressed: true,
        },
      }),
    )
    memoryMod.findMemoryById.mockResolvedValue(memoryRow({ isCompressed: true }))
    memoryMod.updateMemory.mockResolvedValue(memoryRow())
    changeMod.markReverted.mockResolvedValue(true)

    const res = JSON.parse(await call('revert_change', { changeId: CHANGE_ID }))

    expect(res.success).toBe(true)
    expect(memoryMod.updateMemory).toHaveBeenCalledWith(
      MEM_ID,
      expect.objectContaining({ isCompressed: false }),
    )
  })

  it('revierte el último cambio de una nota por entity + entityId', async () => {
    changeMod.latestChange.mockResolvedValue(
      changeRow({
        entity: 'note',
        entityId: NOTE_ID,
        before: { title: 'Ideas', content: 'hola', tags: [], pinned: false },
      }),
    )
    notesMod.getNote.mockResolvedValue(noteRow())
    notesMod.updateNote.mockResolvedValue(noteRow())
    changeMod.markReverted.mockResolvedValue(true)

    const res = JSON.parse(await call('revert_change', { entity: 'note', entityId: NOTE_ID }))

    expect(res.success).toBe(true)
    expect(changeMod.latestChange).toHaveBeenCalledWith('note', NOTE_ID)
    expect(notesMod.updateNote).toHaveBeenCalledWith(
      NOTE_ID,
      expect.objectContaining({ title: 'Ideas', content: 'hola' }),
    )
    expect(brainMod.mirrorNoteToMemory).toHaveBeenCalledWith(
      expect.objectContaining({ id: NOTE_ID, title: 'Ideas' }),
    )
  })

  it('avisa si al revertir una nota no se pudo guardar', async () => {
    changeMod.latestChange.mockResolvedValue(
      changeRow({
        entity: 'note',
        entityId: NOTE_ID,
        before: { title: 'Ideas', content: 'hola', tags: [], pinned: false },
      }),
    )
    notesMod.getNote.mockResolvedValue(noteRow())
    notesMod.updateNote.mockResolvedValue(null)

    const res = JSON.parse(await call('revert_change', { entity: 'note', entityId: NOTE_ID }))

    expect(res.error).toMatch(/No se pudo revertir la nota/)
    expect(changeMod.markReverted).not.toHaveBeenCalled()
    expect(brainMod.mirrorNoteToMemory).not.toHaveBeenCalled()
  })

  it('no revierte dos veces el mismo cambio', async () => {
    changeMod.getChange.mockResolvedValue(changeRow({ revertedAt: '2026-01-02T00:00:00.000Z' }))
    const res = JSON.parse(await call('revert_change', { changeId: CHANGE_ID }))
    expect(res.error).toMatch(/ya estaba revertido/)
    expect(memoryMod.updateMemory).not.toHaveBeenCalled()
  })

  it('avisa si el cambio no guarda valor anterior', async () => {
    changeMod.getChange.mockResolvedValue(changeRow({ before: null }))
    const res = JSON.parse(await call('revert_change', { changeId: CHANGE_ID }))
    expect(res.error).toMatch(/valor anterior/)
    expect(changeMod.markReverted).not.toHaveBeenCalled()
  })

  it('avisa si el registro ya no existe', async () => {
    changeMod.getChange.mockResolvedValue(changeRow())
    memoryMod.findMemoryById.mockResolvedValue(null)
    const res = JSON.parse(await call('revert_change', { changeId: CHANGE_ID }))
    expect(res.error).toMatch(/ya no existe/)
    expect(changeMod.markReverted).not.toHaveBeenCalled()
  })

  it('avisa si al revertir no se pudo recalcular el embedding', async () => {
    changeMod.getChange.mockResolvedValue(changeRow())
    memoryMod.findMemoryById.mockResolvedValue(memoryRow({ content: 'Usa Deno' }))
    memoryMod.updateMemory.mockResolvedValue(
      memoryRow({ content: 'Usa Next.js', embeddingPending: true }),
    )
    changeMod.markReverted.mockResolvedValue(true)

    const res = JSON.parse(await call('revert_change', { changeId: CHANGE_ID }))

    expect(res.success).toBe(true)
    expect(res.warning).toMatch(/embedding/)
    expect(res.warning).toMatch(/reindexar/)
  })
})
