import { NextResponse } from 'next/server'
import { withRoute, jsonError, jsonInvalid, readJson } from '@/app/lib/api'
import { memorySnapshot, parseMemoryPatch } from '@/app/lib/memory-meta'

export const PATCH = withRoute(async (
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) => {
  const { id } = await params
  try {
    const raw = await readJson<unknown>(req)
    if (raw === null) return jsonInvalid()

    const parsed = parseMemoryPatch(raw)
    if (parsed.error) {
      return NextResponse.json({ error: parsed.error }, { status: 400 })
    }

    const [memory, changelog] = await Promise.all([
      import('@/app/lib/memory'),
      import('@/app/lib/changelog'),
    ])

    const before = await memory.findMemoryById(id)
    if (!before) {
      return NextResponse.json({ error: 'Memoria no encontrada' }, { status: 404 })
    }

    const recent = await changelog.countRecentChanges('memory', id)
    if (recent >= changelog.MAX_CHANGES_PER_MINUTE) {
      return NextResponse.json(
        {
          error: `Demasiados cambios seguidos en esta memoria (límite ${changelog.MAX_CHANGES_PER_MINUTE}/min). Esperá un momento.`,
        },
        { status: 429 },
      )
    }

    let updated: Awaited<ReturnType<typeof memory.updateMemory>>
    try {
      updated = await memory.updateMemory(id, parsed.patch)
    } catch (err) {
      if (err instanceof Error && err.message === 'Memoria no encontrada') {
        return jsonError(err, 404)
      }
      return jsonError(err)
    }

    const change = await changelog.recordChange({
      entity: 'memory',
      entityId: id,
      before: memorySnapshot(before),
      after: memorySnapshot(updated),
    })

    return NextResponse.json({
      memory: updated,
      changeId: change.id,
      ...(updated.embeddingPending
        ? {
            warning:
              'La memoria se actualizó, pero no se pudo recalcular su embedding (búsqueda semántica pendiente hasta reindexar).',
          }
        : {}),
    })
  } catch (err) {
    return jsonError(err)
  }
})

export const DELETE = withRoute(async (
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) => {
  const { id } = await params
  try {
    const { deleteMemory } = await import('@/app/lib/memory')
    await deleteMemory(id)
    return NextResponse.json({ ok: true })
  } catch (err) {
    if (err instanceof Error && err.message === 'Memoria no encontrada') {
      return NextResponse.json({ error: 'Memoria no encontrada' }, { status: 404 })
    }
    return jsonError(err)
  }
})
