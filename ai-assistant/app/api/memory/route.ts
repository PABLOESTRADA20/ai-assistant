import { NextResponse } from 'next/server'
import { withAuth, jsonError } from '@/app/lib/api'

export const GET = withAuth(async (req: Request) => {
  const url = new URL(req.url)
  const type = url.searchParams.get('type') || undefined
  const category = url.searchParams.get('category') || undefined
  const minImportance = url.searchParams.get('minImportance')
    ? Number(url.searchParams.get('minImportance'))
    : undefined
  const includeCompressed = url.searchParams.get('includeCompressed') === 'true'
  const limit = Math.min(Number(url.searchParams.get('limit') || 50), 200)

  try {
    const { searchMemories, getMemoryStats } = await import('@/app/lib/memory')
    const [memories, stats] = await Promise.all([
      searchMemories({ type, category, minImportance, limit, includeCompressed }),
      getMemoryStats(),
    ])
    return NextResponse.json({ memories, total: memories.length, stats })
  } catch (err) {
    return jsonError(err)
  }
})

export const POST = withAuth(async (req: Request) => {
  try {
    const body = await req.json()
    const { type, category, content, importance, confidence, tags, source } = body
    if (!content || typeof content !== 'string') {
      return NextResponse.json({ error: 'content es requerido' }, { status: 400 })
    }

    const { createMemory } = await import('@/app/lib/memory')
    const memory = await createMemory({
      type: typeof type === 'string' ? type : 'factual',
      category: typeof category === 'string' ? category : 'fact',
      content,
      importance: typeof importance === 'number' ? importance : 0.5,
      confidence: typeof confidence === 'number' ? confidence : 0.6,
      tags: Array.isArray(tags) ? tags : [],
      source: typeof source === 'string' ? source : 'manual',
    })
    return NextResponse.json(
      {
        memory,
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