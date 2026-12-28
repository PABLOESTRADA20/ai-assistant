import { NextResponse } from 'next/server'
import { withRoute, jsonError, jsonInvalid, readJson } from '@/app/lib/api'
import {
  isMemoryCategory,
  isMemoryType,
  isUnitScore,
  MEMORY_CATEGORY_ERROR,
  MEMORY_CONTENT_MAX,
  MEMORY_TYPE_ERROR,
  normalizeMemoryTags,
} from '@/app/lib/memory-meta'

const DEFAULT_LIMIT = 50
const MAX_LIMIT = 200

export const GET = withRoute(async (req: Request) => {
  const url = new URL(req.url)
  const rawType = url.searchParams.get('type')?.trim() || undefined
  const rawCategory = url.searchParams.get('category')?.trim() || undefined
  const q = url.searchParams.get('q')?.trim() || undefined
  const includeCompressed = url.searchParams.get('includeCompressed') === 'true'

  if (rawType !== undefined && !isMemoryType(rawType)) {
    return NextResponse.json({ error: MEMORY_TYPE_ERROR }, { status: 400 })
  }
  if (rawCategory !== undefined && !isMemoryCategory(rawCategory)) {
    return NextResponse.json({ error: MEMORY_CATEGORY_ERROR }, { status: 400 })
  }

  let minImportance: number | undefined
  const rawMinImportance = url.searchParams.get('minImportance')?.trim()
  if (rawMinImportance) {
    const parsed = Number(rawMinImportance)
    if (!isUnitScore(parsed)) {
      return NextResponse.json(
        { error: 'minImportance debe ser un número entre 0 y 1' },
        { status: 400 },
      )
    }
    minImportance = parsed
  }

  let limit = DEFAULT_LIMIT
  const rawLimit = url.searchParams.get('limit')?.trim()
  if (rawLimit) {
    const parsed = Number(rawLimit)
    if (!Number.isInteger(parsed) || parsed < 1) {
      return NextResponse.json(
        { error: `limit debe ser un entero positivo (máximo ${MAX_LIMIT})` },
        { status: 400 },
      )
    }
    limit = Math.min(parsed, MAX_LIMIT)
  }

  try {
    const { searchMemories, getMemoryStats } = await import('@/app/lib/memory')
    const [memories, stats] = await Promise.all([
      searchMemories({ type: rawType, category: rawCategory, q, minImportance, limit, includeCompressed }),
      getMemoryStats(),
    ])
    return NextResponse.json({ memories, total: memories.length, stats })
  } catch (err) {
    return jsonError(err)
  }
})

export const POST = withRoute(async (req: Request) => {
  try {
    const raw = await readJson<unknown>(req)
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return jsonInvalid()
    const body = raw as Record<string, unknown>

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

    const type = body.type === undefined ? 'factual' : body.type
    if (!isMemoryType(type)) {
      return NextResponse.json({ error: MEMORY_TYPE_ERROR }, { status: 400 })
    }

    const category = body.category === undefined ? 'fact' : body.category
    if (!isMemoryCategory(category)) {
      return NextResponse.json({ error: MEMORY_CATEGORY_ERROR }, { status: 400 })
    }

    let importance = 0.5
    if (body.importance !== undefined) {
      if (!isUnitScore(body.importance)) {
        return NextResponse.json(
          { error: 'importance debe ser un número entre 0 y 1' },
          { status: 400 },
        )
      }
      importance = body.importance
    }

    let confidence = 0.6
    if (body.confidence !== undefined) {
      if (!isUnitScore(body.confidence)) {
        return NextResponse.json(
          { error: 'confidence debe ser un número entre 0 y 1' },
          { status: 400 },
        )
      }
      confidence = body.confidence
    }

    let tags: string[] = []
    if (body.tags !== undefined) {
      if (!Array.isArray(body.tags)) {
        return NextResponse.json({ error: 'tags debe ser una lista de textos' }, { status: 400 })
      }
      tags = normalizeMemoryTags(body.tags)
    }
    const source =
      typeof body.source === 'string' && body.source.trim() ? body.source.trim() : 'manual'

    const { createMemory } = await import('@/app/lib/memory')
    const saved = await createMemory({
      type,
      category,
      content,
      importance,
      confidence,
      tags,
      source,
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
