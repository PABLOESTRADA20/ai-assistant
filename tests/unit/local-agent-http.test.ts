import { afterEach, describe, expect, it, vi, type Mock } from 'vitest'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { createAgentHandler } from '../../local-agent/http-handler.mjs'

const ORIGIN = 'https://ai-assistant.usuario.workers.dev'
const TOKEN = 'token-de-prueba-1234567890'

type HandlerOptions = Parameters<typeof createAgentHandler>[0]

describe('agente local HTTP (FASE 5)', () => {
  let server: Server | undefined
  let base = ''
  let launch: Mock<(target: string, args?: string) => void>
  let logs: string[]

  async function start(options: Partial<Omit<HandlerOptions, 'launch'>> = {}) {
    launch = vi.fn<(target: string, args?: string) => void>()
    logs = []
    const handler = createAgentHandler({
      token: TOKEN,
      launch,
      log: (message) => logs.push(message),
      ...options,
    })
    server = createServer(handler)
    await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve))
    const { port } = server.address() as AddressInfo
    base = `http://127.0.0.1:${port}`
  }

  afterEach(async () => {
    if (server) {
      const s = server
      server = undefined
      await new Promise<void>((resolve) => {
        s.close(() => resolve())
        s.closeAllConnections?.()
      })
    }
  })

  function request(
    path: string,
    init: RequestInit & { origin?: string | null; token?: string } = {},
  ) {
    const { origin = ORIGIN, token, ...rest } = init
    const headers: Record<string, string> = {
      ...((rest.headers as Record<string, string> | undefined) ?? {}),
    }
    if (origin !== null) headers.Origin = origin
    if (token !== undefined) headers['X-ARIA-Token'] = token
    return fetch(`${base}${path}`, { ...rest, headers })
  }

  it('rechaza con 403 cualquier petición sin Origin o con Origin no permitido', async () => {
    await start()
    for (const [method, path] of [
      ['GET', '/health'],
      ['GET', '/apps'],
      ['POST', '/open'],
      ['OPTIONS', '/health'],
    ] as const) {
      const noOrigin = await request(path, { method, origin: null })
      expect(noOrigin.status, `${method} ${path} sin Origin`).toBe(403)
      expect(noOrigin.headers.get('access-control-allow-origin')).toBeNull()

      const badOrigin = await request(path, { method, origin: 'https://evil.example' })
      expect(badOrigin.status, `${method} ${path} con Origin ajeno`).toBe(403)
      expect(badOrigin.headers.get('access-control-allow-origin')).toBeNull()
    }
    expect(launch).not.toHaveBeenCalled()
  })

  it('permite el preflight solo desde orígenes autorizados', async () => {
    await start()
    const ok = await request('/open', { method: 'OPTIONS' })
    expect(ok.status).toBe(204)
    expect(ok.headers.get('access-control-allow-origin')).toBe(ORIGIN)
    expect(ok.headers.get('access-control-allow-headers')).toContain('X-ARIA-Token')

    const local = await request('/health', { origin: 'http://localhost:3000' })
    expect(local.status).toBe(200)
    expect(local.headers.get('access-control-allow-origin')).toBe('http://localhost:3000')
  })

  it('acepta orígenes extra configurados en ARIA_ALLOWED_ORIGINS', async () => {
    await start({ extraOrigins: ['https://mi-dominio.example'] })
    const res = await request('/health', { origin: 'https://mi-dominio.example' })
    expect(res.status).toBe(200)
    expect(res.headers.get('access-control-allow-origin')).toBe('https://mi-dominio.example')
  })

  it('/health responde sin token y no revela secretos', async () => {
    await start()
    const res = await request('/health')
    expect(res.status).toBe(200)
    const data = (await res.json()) as Record<string, unknown>
    expect(data).toEqual({
      ok: true,
      name: 'aria-local-agent',
      platform: process.platform,
      allowAny: false,
      authRequired: true,
    })
    expect(JSON.stringify(data)).not.toContain(TOKEN)
  })

  it('/apps exige token válido', async () => {
    await start()
    expect((await request('/apps')).status).toBe(401)
    expect((await request('/apps', { token: 'incorrecto' })).status).toBe(401)

    const ok = await request('/apps', { token: TOKEN })
    expect(ok.status).toBe(200)
    const data = (await ok.json()) as { aliases: string[] }
    expect(data.aliases).toContain('spotify')
  })

  it('/open exige token, valida la política y no lanza nada si falla', async () => {
    await start()
    const post = (body: unknown, token?: string) =>
      request('/open', {
        method: 'POST',
        token,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })

    expect((await post({ app: 'spotify' })).status).toBe(401)
    expect((await post({ app: 'spotify' }, 'mal')).status).toBe(401)
    expect(launch).not.toHaveBeenCalled()

    const denied = await post({ app: 'file:///etc/passwd' }, TOKEN)
    expect(denied.status).toBe(403)
    expect(launch).not.toHaveBeenCalled()

    const badJson = await request('/open', {
      method: 'POST',
      token: TOKEN,
      headers: { 'Content-Type': 'application/json' },
      body: '{',
    })
    expect(badJson.status).toBe(400)

    const badArgs = await post({ app: 'chrome', args: 42 }, TOKEN)
    expect(badArgs.status).toBe(400)

    const ok = await post({ app: 'Chrome', args: 'https://example.com' }, TOKEN)
    expect(ok.status).toBe(200)
    expect(launch).toHaveBeenCalledWith('chrome', 'https://example.com')
    expect(logs).toContain('[open] Chrome (https://example.com) -> alias:chrome')
  })

  it('si no hay token cargado bloquea /open y /apps aunque llegue una cabecera', async () => {
    await start({ token: '' })
    const apps = await request('/apps', { token: '' })
    expect(apps.status).toBe(401)
    const open = await request('/open', {
      method: 'POST',
      token: 'cualquiera',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ app: 'spotify' }),
    })
    expect(open.status).toBe(401)
    expect(launch).not.toHaveBeenCalled()

    const health = await request('/health')
    expect(health.status).toBe(200)
    const data = (await health.json()) as { authRequired: boolean }
    expect(data.authRequired).toBe(false)
  })

  it('devuelve 404 para rutas desconocidas con Origin permitido', async () => {
    await start()
    const res = await request('/no-existe')
    expect(res.status).toBe(404)
  })
})
