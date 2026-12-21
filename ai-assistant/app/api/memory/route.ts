import { NextResponse } from 'next/server'
import { withRoute, jsonError } from '@/app/lib/api'
import {
  MEMORY_CATEGORY_VALUES,
  MEMORY_CONTENT_MAX,
  MEMORY_TYPE_VALUES,
} from '@/app/lib/memory-meta'

export const GET = withRoute(async (req: Request) => {
  const url = new URL(req.url)
  const type = url.searchParams.get('type') || undefined
  const category = url.searchParams.get('category') || undefined
  const q = url.searchParams.get('q')?.trim() || undefined
  const minImportance = url.searchParams.get('minImportance')
    ? Number(url.searchParams.get('minImportance'))
    : undefined
  const includeCompressed = url.searchParams.get('includeCompressed') === 'true'
  const limit = Math.min(Number(url.searchParams.get('limit') || 50), 200)

  try {
    const { searchMemories, getMemoryStats } = await import('@/app/lib/memory')
    const [memories, stats] = await Promise.all([
      searchMemories({ type, category, q, minImportance, limit, includeCompressed }),
      getMemoryStats(),
    ])
    return NextResponse.json({ memories, total: memories.length, stats })
  } catch (err) {
    return jsonError(err)
  }
})

export const POST = withRoute(async (req: Request) => {
  try {
    const body = await req.json()
    const content = typeof body.content === 'string' ? body.content.trim() : ''
    if (!content) {
      return NextResponse.json({ error: 'content es requerido' }, { status: 400 })
    }
    if (content.length > MEMORY_CONTENT_MAX) {
      return NextResponse.json(
        { error: `El contenido supera el máximo de ${MEMORY_CONTENT_MAX} caracteres` },
        { status: 400 },
      )
    }

    const type = typeof body.type === 'string' && body.type.trim() ? body.type.trim() : 'factual'
    const types = new Set<string>(MEMORY_TYPE_VALUES)
    if (!types.has(type)) {
      return NextResponse.json(
        { error: `Tipo de memoria no válido. Usa: ${[...types].join(', ')}` },
        { status: 400 },
      )
    }

    const category =
      typeof body.category === 'string' && body.category.trim() ? body.category.trim() : 'fact'
    const categories = new Set<string>(MEMORY_CATEGORY_VALUES)
    if (!categories.has(category)) {
      return NextResponse.json(
        { error: `Categoría no válida. Usa: ${[...categories].join(', ')}` },
        { status: 400 },
      )
    }

    const tags = Array.isArray(body.tags)
      ? body.tags
          .filter((t: unknown): t is string => typeof t === 'string')
          .map((t: string) => t.trim())
          .filter(Boolean)
          .slice(0, 8)
      : []

    const { createMemory } = await import('@/app/lib/memory')
    const saved = await createMemory({
      type,
      category,
      content,
      importance: typeof body.importance === 'number' ? body.importance : 0.5,
      confidence: typeof body.confidence === 'number' ? body.confidence : 0.6,
      tags,
      source: typeof body.source === 'string' ? body.source : 'manual',
    })
    const { conflicts, merged, ...memory } = saved

    return NextResponse.json(
      {
        memory,
        ...(merged ? { merged: true } : {}),
        ...(conflicts && conflicts.length > 0 ? { conflicts } : {}),
        ...(memory.embeddingPending
          ? {
              warning:
                'La memoria se guardó sin embedding (cuota de Workers AI). ' +
                'No aparecerá en la búsqueda semántica hasta reindexar.',
            }
          : {}),
      },
      { status: 201 },
    )
  } catch (err) {
    return jsonError(err)
  }
})