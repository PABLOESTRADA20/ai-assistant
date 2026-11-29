/**
 * Liveness probe. No toca base de datos, IA ni secretos: si responde, el
 * Worker está vivo. Para saber si ARIA puede atender, usar `/api/ready`.
 */
export const dynamic = 'force-dynamic'

export async function GET() {
  return Response.json(
    {
      ok: true,
      service: 'aria',
      time: new Date().toISOString(),
    },
    { headers: { 'Cache-Control': 'no-store' } },
  )
}
