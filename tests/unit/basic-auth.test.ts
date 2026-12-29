import { describe, expect, it, vi } from 'vitest'
import {
  AUTH_RATE_LIMIT_PERIOD_SECONDS,
  BASIC_AUTH_USER,
  basicAuthFailureKey,
  basicAuthGuard,
  parseBasicAuthorization,
  rateLimitFailedBasicAuth,
  verifyBasicAuth,
} from '@/app/lib/basic-auth'

const PASSWORD = 'clave-segura-de-prueba-2026'

function basicHeader(user: string, password: string): string {
  const encoded = Buffer.from(`${user}:${password}`, 'utf8').toString('base64')
  return `Basic ${encoded}`
}

describe('parseBasicAuthorization', () => {
  it('decodifica una cabecera Basic valida sin importar mayusculas del esquema', () => {
    const header = `bAsIc ${Buffer.from('aria:clave', 'utf8').toString('base64')}`
    expect(Buffer.from(parseBasicAuthorization(header)!).toString('utf8')).toBe('aria:clave')
  })

  it('rechaza esquemas distintos, cabeceras vacias y base64 invalido', () => {
    expect(parseBasicAuthorization(null)).toBeNull()
    expect(parseBasicAuthorization('')).toBeNull()
    expect(parseBasicAuthorization('Bearer abc')).toBeNull()
    expect(parseBasicAuthorization('Basic !!!')).toBeNull()
    expect(parseBasicAuthorization('Basic')).toBeNull()
  })
})

describe('verifyBasicAuth', () => {
  it('autoriza con usuario aria y la clave configurada', async () => {
    const outcome = await verifyBasicAuth(basicHeader(BASIC_AUTH_USER, PASSWORD), PASSWORD)
    expect(outcome).toBe('authorized')
  })

  it('acepta claves con dos puntos y caracteres UTF-8', async () => {
    const password = 'clave:ñandú-2026'
    const outcome = await verifyBasicAuth(basicHeader('aria', password), password)
    expect(outcome).toBe('authorized')
  })

  it('rechaza usuario distinto, clave incorrecta o cabecera ausente', async () => {
    expect(await verifyBasicAuth(basicHeader('otro', PASSWORD), PASSWORD)).toBe('unauthorized')
    expect(await verifyBasicAuth(basicHeader('aria', 'otra-clave'), PASSWORD)).toBe('unauthorized')
    expect(await verifyBasicAuth(basicHeader('aria', `${PASSWORD}x`), PASSWORD)).toBe('unauthorized')
    expect(await verifyBasicAuth(null, PASSWORD)).toBe('unauthorized')
    expect(await verifyBasicAuth('Bearer ' + PASSWORD, PASSWORD)).toBe('unauthorized')
  })

  it('falla cerrado si no hay clave configurada', async () => {
    const header = basicHeader('aria', PASSWORD)
    expect(await verifyBasicAuth(header, undefined)).toBe('unconfigured')
    expect(await verifyBasicAuth(header, null)).toBe('unconfigured')
    expect(await verifyBasicAuth(header, '')).toBe('unconfigured')
    expect(await verifyBasicAuth(header, '   ')).toBe('unconfigured')
  })
})

describe('basicAuthGuard', () => {
  it('deja pasar la peticion autenticada', async () => {
    const req = new Request('https://aria.example/api/health', {
      headers: { Authorization: basicHeader('aria', PASSWORD) },
    })
    await expect(basicAuthGuard(req, PASSWORD)).resolves.toBeNull()
  })

  it('devuelve 401 con desafio Basic, no-store y headers de seguridad sin autenticacion', async () => {
    for (const path of ['/', '/api/chat', '/icon.svg', '/desktop/ARIA-Windows-x64.zip']) {
      const res = await basicAuthGuard(new Request(`https://aria.example${path}`), PASSWORD)
      expect(res, path).not.toBeNull()
      expect(res!.status, path).toBe(401)
      expect(res!.headers.get('www-authenticate')).toBe('Basic realm="ARIA", charset="UTF-8"')
      expect(res!.headers.get('cache-control')).toBe('no-store')
      expect(res!.headers.get('x-content-type-options')).toBe('nosniff')
      expect(res!.headers.get('referrer-policy')).toBe('strict-origin-when-cross-origin')
      expect(res!.headers.get('x-frame-options')).toBe('DENY')
      expect(res!.headers.get('permissions-policy')).toBe(
        'camera=(), geolocation=(), microphone=(self)',
      )
      expect(res!.headers.get('content-security-policy')).toContain("default-src 'self'")
      expect(await res!.text()).not.toContain(PASSWORD)
    }
  })

  it('devuelve 401 con clave incorrecta', async () => {
    const req = new Request('https://aria.example/api/chat', {
      headers: { Authorization: basicHeader('aria', 'incorrecta') },
    })
    const res = await basicAuthGuard(req, PASSWORD)
    expect(res?.status).toBe(401)
  })

  it('devuelve 503 fail-closed si falta la clave en el Worker', async () => {
    const req = new Request('https://aria.example/')
    const res = await basicAuthGuard(req, undefined)
    expect(res?.status).toBe(503)
    expect(res?.headers.get('cache-control')).toBe('no-store')
    expect(res?.headers.get('www-authenticate')).toBeNull()
    expect(res?.headers.get('referrer-policy')).toBe('strict-origin-when-cross-origin')
    expect(res?.headers.get('permissions-policy')).toBe(
      'camera=(), geolocation=(), microphone=(self)',
    )
  })
})

function failedAttemptLimiter(success: boolean) {
  const limit = vi.fn(async (_options: { key: string }) => ({ success }))
  return { limiter: { limit }, limit }
}

describe('rateLimitFailedBasicAuth', () => {
  it('cuenta solo los 401 usando CF-Connecting-IP como clave', async () => {
    const { limiter, limit } = failedAttemptLimiter(true)
    const req = new Request('https://aria.example/api/chat', {
      headers: { 'CF-Connecting-IP': '203.0.113.7' },
    })
    const denied = await basicAuthGuard(req, PASSWORD)
    expect(denied?.status).toBe(401)

    const res = await rateLimitFailedBasicAuth(req, denied!, limiter)
    expect(res).toBe(denied)
    expect(limit).toHaveBeenCalledTimes(1)
    expect(limit).toHaveBeenCalledWith({ key: 'basic-auth-failure:203.0.113.7' })
  })

  it('devuelve 429 con Retry-After cuando el binding bloquea', async () => {
    const { limiter } = failedAttemptLimiter(false)
    const req = new Request('https://aria.example/', {
      headers: { 'CF-Connecting-IP': '203.0.113.7' },
    })
    const denied = await basicAuthGuard(req, PASSWORD)
    const res = await rateLimitFailedBasicAuth(req, denied!, limiter)

    expect(res.status).toBe(429)
    expect(res.headers.get('retry-after')).toBe(String(AUTH_RATE_LIMIT_PERIOD_SECONDS))
    expect(res.headers.get('cache-control')).toBe('no-store')
    expect(res.headers.get('www-authenticate')).toBeNull()
    expect(res.headers.get('content-security-policy')).toContain("object-src 'none'")
    expect(await res.text()).not.toContain(PASSWORD)
  })

  it('no consume cuota en 503 ni cuando falta el binding', async () => {
    const { limiter, limit } = failedAttemptLimiter(false)
    const req = new Request('https://aria.example/')
    const unconfigured = await basicAuthGuard(req, undefined)
    expect(await rateLimitFailedBasicAuth(req, unconfigured!, limiter)).toBe(unconfigured)
    expect(limit).not.toHaveBeenCalled()

    const unauthorized = await basicAuthGuard(req, PASSWORD)
    expect(await rateLimitFailedBasicAuth(req, unauthorized!, undefined)).toBe(unauthorized)
    expect(await rateLimitFailedBasicAuth(req, unauthorized!, null)).toBe(unauthorized)
  })

  it('si el binding falla deja pasar el 401 original (nunca autoriza)', async () => {
    const error = new Error('binding caido')
    const onError = vi.fn()
    const limiter = {
      limit: vi.fn(async () => {
        throw error
      }),
    }
    const req = new Request('https://aria.example/')
    const denied = await basicAuthGuard(req, PASSWORD)

    const res = await rateLimitFailedBasicAuth(req, denied!, limiter, onError)
    expect(res).toBe(denied)
    expect(res.status).toBe(401)
    expect(onError).toHaveBeenCalledWith(error)
  })

  it('agrupa en unknown si no hay CF-Connecting-IP', () => {
    expect(basicAuthFailureKey(new Request('https://aria.example/'))).toBe(
      'basic-auth-failure:unknown',
    )
    expect(
      basicAuthFailureKey(
        new Request('https://aria.example/', { headers: { 'CF-Connecting-IP': '   ' } }),
      ),
    ).toBe('basic-auth-failure:unknown')
  })
})
