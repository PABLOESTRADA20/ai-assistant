import { describe, expect, it } from 'vitest'
import {
  BASIC_AUTH_USER,
  basicAuthGuard,
  parseBasicAuthorization,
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

  it('devuelve 401 con desafio Basic y no-store sin autenticacion', async () => {
    for (const path of ['/', '/api/chat', '/icon.svg', '/desktop/ARIA-Windows-x64.zip']) {
      const res = await basicAuthGuard(new Request(`https://aria.example${path}`), PASSWORD)
      expect(res, path).not.toBeNull()
      expect(res!.status, path).toBe(401)
      expect(res!.headers.get('www-authenticate')).toBe('Basic realm="ARIA", charset="UTF-8"')
      expect(res!.headers.get('cache-control')).toBe('no-store')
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
  })
})
