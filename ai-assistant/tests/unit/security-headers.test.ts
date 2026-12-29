import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

interface SecurityHeadersModule {
  BASE_SECURITY_HEADERS: Readonly<Record<string, string>>
  LOCAL_AGENT_CONNECT_SOURCES: readonly string[]
  buildContentSecurityPolicy: (options?: {
    dev?: boolean
    extraScriptSources?: string[]
    extraConnectSources?: string[]
  }) => string
  buildSecurityHeaders: (options?: {
    dev?: boolean
    extraScriptSources?: string[]
    extraConnectSources?: string[]
  }) => Array<{ key: string; value: string }>
}

const here = path.dirname(fileURLToPath(import.meta.url))
const appRoot = path.resolve(here, '../..')
const require = createRequire(import.meta.url)
const securityHeaders = require(
  path.join(appRoot, 'security-headers.cjs'),
) as SecurityHeadersModule
const nextConfigSource = readFileSync(path.join(appRoot, 'next.config.js'), 'utf8')

describe('cabeceras de seguridad de la app', () => {
  it('define las cabeceras base esperadas', () => {
    expect(securityHeaders.BASE_SECURITY_HEADERS).toEqual({
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'strict-origin-when-cross-origin',
      'X-Frame-Options': 'DENY',
      'Permissions-Policy': 'camera=(), geolocation=(), microphone=(self)',
    })
  })

  it('buildSecurityHeaders incluye la CSP ademas de las cabeceras base', () => {
    const entries = securityHeaders.buildSecurityHeaders()
    const keys = entries.map((entry) => entry.key)
    expect(keys).toEqual([
      'X-Content-Type-Options',
      'Referrer-Policy',
      'X-Frame-Options',
      'Permissions-Policy',
      'Content-Security-Policy',
    ])
    expect(entries.at(-1)?.value).toBe(securityHeaders.buildContentSecurityPolicy())
  })

  it('la CSP de produccion es razonable, permite el agente local y no habilita eval', () => {
    const csp = securityHeaders.buildContentSecurityPolicy()
    expect(csp).toContain("default-src 'self'")
    expect(csp).toContain("object-src 'none'")
    expect(csp).toContain("base-uri 'self'")
    expect(csp).toContain("frame-ancestors 'none'")
    expect(csp).toContain("form-action 'self'")
    expect(csp).toContain("script-src 'self' 'unsafe-inline'")
    expect(csp).toContain("style-src 'self' 'unsafe-inline' https://fonts.googleapis.com")
    expect(csp).toContain('font-src')
    expect(csp).toContain('https://fonts.gstatic.com')
    expect(csp).toContain('connect-src')
    expect(csp).toContain('http://127.0.0.1:*')
    expect(csp).toContain('http://localhost:*')
    expect(csp).not.toContain("'unsafe-eval'")
    expect(csp).not.toContain('ws://')
    expect(csp).not.toContain('upgrade-insecure-requests')
  })

  it('en desarrollo anade unsafe-eval y WebSocket para HMR sin tocar produccion', () => {
    const devCsp = securityHeaders.buildContentSecurityPolicy({ dev: true })
    expect(devCsp).toContain("'unsafe-eval'")
    expect(devCsp).toContain('ws://localhost:*')
    expect(devCsp).toContain('ws://127.0.0.1:*')

    const prodCsp = securityHeaders.buildContentSecurityPolicy({ dev: false })
    expect(prodCsp).not.toContain("'unsafe-eval'")
    expect(prodCsp).not.toContain('ws://')
  })

  it('solo las paginas heredadas reciben origenes CDN adicionales', () => {
    const extraScripts = ['https://cdn.tailwindcss.com', 'https://unpkg.com/three@0.125.0/']
    const csp = securityHeaders.buildContentSecurityPolicy({ extraScriptSources: extraScripts })
    expect(csp).toContain('https://cdn.tailwindcss.com')
    expect(csp).toContain('https://unpkg.com/three@0.125.0/')

    const base = securityHeaders.buildContentSecurityPolicy()
    expect(base).not.toContain('cdn.tailwindcss.com')
    expect(base).not.toContain('unpkg.com')
    expect(base).not.toContain('ajax.googleapis.com')
  })

  it('next.config.js aplica las cabeceras a todas las rutas y CSP propia a las paginas 3D', () => {
    expect(nextConfigSource).toContain("require('./security-headers.cjs')")
    expect(nextConfigSource).toContain('headers: buildSecurityHeaders({ dev })')
    expect(nextConfigSource).toContain("source: '/aria-countach.html'")
    expect(nextConfigSource).toContain("'/cyberpunk-bg'")
    expect(nextConfigSource).toContain("'/cyberpunk-bg.html'")
  })
})
