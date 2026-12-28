import { NextResponse } from 'next/server'
import { withRoute, jsonError, jsonInvalid, readJson } from '@/app/lib/api'
import { isUnitScore } from '@/app/lib/memory-meta'

const DEFAULT_LIMIT = 8
const MAX_LIMIT = 50

export const POST = withRoute(async (req: Request) => {
  try {
    const raw = await readJson<unknown>(req)
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return jsonInvalid()
    const body = raw as Record<string, unknown>

    const query = typeof body.query === 'string' ? body.query.trim() : ''
    if (!query) {
      return NextResponse.json({ error: 'query es requerido' }, { status: 400 })
    }

    let take = DEFAULT_LIMIT
    if (body.limit !== undefined) {
      if (
        typeof body.limit !== 'number' ||
        !Number.isInteger(body.limit) ||
        body.limit < 1
      ) {
        return NextResponse.json(
          { error: `limit debe ser un entero positivo (máximo ${MAX_LIMIT})` },
          { status: 400 },
        )
      }
      take = Math.min(body.limit, MAX_LIMIT)
    }

    let floor = 0
    if (body.minSimilarity !== undefined) {
      if (!isUnitScore(body.minSimilarity)) {
        return NextResponse.json(
          { error: 'minSimilarity debe ser un número entre 0 y 1' },
          { status: 400 },
        )
      }
      floor = body.minSimilarity
    }

    const { searchMemoriesHybrid } = await import('@/app/lib/memory')
    const memories = await searchMemoriesHybrid(query, take, floor)
    return NextResponse.json({ memories, mode: 'hybrid' })
  } catch (err) {
    return jsonError(err)
  }
})
