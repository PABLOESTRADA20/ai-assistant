import { NextResponse } from 'next/server'
import { withRoute, jsonError } from '@/app/lib/api'

export const POST = withRoute(async (req: Request) => {
  try {
    const body = await req.json()
    const { query, limit = 8, minSimilarity = 0 } = body
    if (!query || typeof query !== 'string') {
      return NextResponse.json({ error: 'query es requerido' }, { status: 400 })
    }

    const take = Math.min(Math.max(1, Math.floor(Number(limit) || 8)), 50)
    const floor = Math.max(0, Math.min(1, Number(minSimilarity) || 0))

    const { searchMemoriesHybrid } = await import('@/app/lib/memory')
    const memories = await searchMemoriesHybrid(query, take, floor)
    return NextResponse.json({ memories, mode: 'hybrid' })
  } catch (err) {
    return jsonError(err)
  }
})