import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { executeToolCall } from '@/app/lib/tools'
import {
  CONFIRMATION_TTL_MS,
  SAFE_MODE_BLOCKED_TOOLS,
  createConfirmationToken,
  describeToolCall,
  isBlockedInSafeMode,
  isSafeModeEnabled,
  verifyConfirmationToken,
} from '@/app/lib/tool-confirmation'

const call = (name: string, args: Record<string, unknown>, confirmed = false) =>
  executeToolCall(
    {
      id: 'call-1',
      type: 'function',
      function: { name, arguments: JSON.stringify(args) },
    } as never,
    confirmed ? { confirmed: true } : {},
  )

const ENV_KEYS = [
  'ARIA_SAFE_MODE',
  'ARIA_CONFIRM_SECRET',
  'RESEND_API_KEY',
  'EMAIL_ALLOWED_TO',
  'EMAIL_FROM',
  'VAULT_PATH',
] as const
const originalEnv: Partial<Record<(typeof ENV_KEYS)[number], string | undefined>> = {}

let base: string
let vault: string
let fetchMock: ReturnType<typeof vi.fn>

beforeEach(() => {
  for (const key of ENV_KEYS) {
    originalEnv[key] = process.env[key]
    delete process.env[key]
  }
  process.env.ARIA_CONFIRM_SECRET = 'test-confirm-secret'
  base = fs.mkdtempSync(path.join(os.tmpdir(), 'aria-confirm-'))
  vault = path.join(base, 'vault')
  fs.mkdirSync(vault)
  process.env.VAULT_PATH = vault
  fetchMock = vi.fn(async () =>
    new Response(JSON.stringify({ id: 'resend-1' }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    }),
  )
  vi.stubGlobal('fetch', fetchMock)
})

afterEach(() => {
  for (const key of ENV_KEYS) {
    if (originalEnv[key] === undefined) delete process.env[key]
    else process.env[key] = originalEnv[key]
  }
  vi.unstubAllGlobals()
  fs.rmSync(base, { recursive: true, force: true })
})

describe('modo seguro (ARIA_SAFE_MODE)', () => {
  it('reconoce valores activos y no activa con otros', () => {
    for (const value of ['1', 'true', 'TRUE', 'yes', 'on', ' 1 ']) {
      process.env.ARIA_SAFE_MODE = value
      expect(isSafeModeEnabled(), value).toBe(true)
    }
    for (const value of ['', '0', 'false', 'no', 'off']) {
      process.env.ARIA_SAFE_MODE = value
      expect(isSafeModeEnabled(), value).toBe(false)
    }
    delete process.env.ARIA_SAFE_MODE
    expect(isSafeModeEnabled()).toBe(false)
  })

  it('bloquea send_email, escrituras GitHub, save_note y open_app aunque la llamada venga confirmada', async () => {
    process.env.ARIA_SAFE_MODE = '1'
    process.env.RESEND_API_KEY = 'test-key'
    process.env.EMAIL_ALLOWED_TO = 'ok@example.com'

    const calls: Array<[string, Record<string, unknown>]> = [
      ['send_email', { to: 'ok@example.com', subject: 'x', body: 'y' }],
      ['save_note', { path: 'nueva.md', content: 'x' }],
      ['open_app', { app: 'notepad' }],
      ['github_create_pull_request', { repo: 'o/r', branch: 'feat', title: 't' }],
      ['github_apply_patch', { repo: 'o/r', branch: 'feat', title: 't', changes: [] }],
      ['github_delete_file', { repo: 'o/r', branch: 'feat', path: 'a.txt' }],
      ['github_merge_pull_request', { repo: 'o/r', pr: 1 }],
    ]
    expect(new Set(SAFE_MODE_BLOCKED_TOOLS)).toEqual(
      new Set([
        'send_email',
        'save_note',
        'open_app',
        'github_create_pull_request',
        'github_apply_patch',
        'github_delete_file',
        'github_merge_pull_request',
      ]),
    )

    for (const [name, args] of calls) {
      expect(isBlockedInSafeMode(name), name).toBe(true)
      const result = JSON.parse(await call(name, args, true))
      expect(result.error, name).toMatch(/Modo seguro activo/)
    }
    expect(fetchMock).not.toHaveBeenCalled()
    expect(fs.existsSync(path.join(vault, 'nueva.md'))).toBe(false)
  })

  it('deja funcionar las herramientas de solo lectura', async () => {
    process.env.ARIA_SAFE_MODE = '1'
    expect(isBlockedInSafeMode('read_note')).toBe(false)
    const result = JSON.parse(await call('calculate', { expression: '2+2' }))
    expect(result.error).toBeUndefined()
    expect(result.result).toBe(4)
  })
})

describe('confirmación humana de herramientas sensibles', () => {
  it('send_email sin confirmación devuelve pendiente con token y no envía', async () => {
    process.env.RESEND_API_KEY = 'test-key'
    process.env.EMAIL_ALLOWED_TO = 'ok@example.com'
    const args = { to: 'ok@example.com', subject: 'Informe', body: 'Hola' }
    const result = JSON.parse(await call('send_email', args))
    expect(result.status).toBe('pending_confirmation')
    expect(result.requires_confirmation).toBe(true)
    expect(typeof result.confirmation_token).toBe('string')
    expect(result.summary).toContain('ok@example.com')
    expect(result.summary).toContain('Informe')
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('send_email con confirmación explícita sí ejecuta el envío', async () => {
    process.env.RESEND_API_KEY = 'test-key'
    process.env.EMAIL_ALLOWED_TO = 'ok@example.com'
    const args = { to: 'ok@example.com', subject: 'Informe', body: 'Hola' }
    const result = JSON.parse(await call('send_email', args, true))
    expect(result.success).toBe(true)
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('las cuatro escrituras de GitHub quedan pendientes sin confirmación', async () => {
    const calls: Array<[string, Record<string, unknown>]> = [
      ['github_create_pull_request', { repo: 'o/r', branch: 'feat', title: 't' }],
      ['github_apply_patch', { repo: 'o/r', branch: 'feat', title: 't', changes: [] }],
      ['github_delete_file', { repo: 'o/r', branch: 'feat', path: 'a.txt' }],
      ['github_merge_pull_request', { repo: 'o/r', pr: 1 }],
    ]
    for (const [name, args] of calls) {
      const result = JSON.parse(await call(name, args))
      expect(result.status, name).toBe('pending_confirmation')
      expect(result.requires_confirmation, name).toBe(true)
      expect(typeof result.confirmation_token, name).toBe('string')
    }
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('save_note en archivo nuevo no pide confirmación', async () => {
    const result = JSON.parse(await call('save_note', { path: 'nueva.md', content: 'hola' }))
    expect(result).toEqual({ success: true, path: 'nueva.md' })
    expect(fs.readFileSync(path.join(vault, 'nueva.md'), 'utf-8')).toBe('hola')
  })

  it('save_note que sobrescribe queda pendiente y no toca el archivo hasta confirmar', async () => {
    const file = path.join(vault, 'existente.md')
    fs.writeFileSync(file, 'original', 'utf-8')
    const args = { path: 'existente.md', content: 'nuevo' }

    const pending = JSON.parse(await call('save_note', args))
    expect(pending.status).toBe('pending_confirmation')
    expect(pending.requires_confirmation).toBe(true)
    expect(pending.summary).toContain('existente.md')
    expect(fs.readFileSync(file, 'utf-8')).toBe('original')

    const confirmed = JSON.parse(await call('save_note', args, true))
    expect(confirmed.success).toBe(true)
    expect(fs.readFileSync(file, 'utf-8')).toBe('nuevo')
  })
})

describe('tokens de confirmación', () => {
  const args = { to: 'ok@example.com', subject: 'Hola', body: 'Texto' }

  it('acepta un token válido para la misma herramienta y argumentos (sin importar el orden)', async () => {
    const token = await createConfirmationToken('send_email', args)
    const reordered = { body: args.body, subject: args.subject, to: args.to }
    await expect(verifyConfirmationToken(token, 'send_email', reordered)).resolves.toEqual({
      ok: true,
    })
  })

  it('rechaza herramienta distinta, argumentos cambiados y firma manipulada', async () => {
    const token1 = await createConfirmationToken('send_email', args)
    const wrongTool = await verifyConfirmationToken(token1, 'save_note', args)
    expect(wrongTool.ok).toBe(false)
    // No se consumió: el nonce solo se marca tras verificar todo.
    const tamperedArgs = await verifyConfirmationToken(token1, 'send_email', {
      ...args,
      body: 'Otro',
    })
    expect(tamperedArgs.ok).toBe(false)

    const token2 = await createConfirmationToken('send_email', args)
    const badSig = `${token2.slice(0, -1)}${token2.endsWith('A') ? 'B' : 'A'}`
    const forged = await verifyConfirmationToken(badSig, 'send_email', args)
    expect(forged.ok).toBe(false)
  })

  it('es de un solo uso: la segunda verificación falla', async () => {
    const token = await createConfirmationToken('send_email', args)
    expect((await verifyConfirmationToken(token, 'send_email', args)).ok).toBe(true)
    const replay = await verifyConfirmationToken(token, 'send_email', args)
    expect(replay.ok).toBe(false)
    expect(replay.ok === false && replay.reason).toMatch(/ya se usó/)
  })

  it('caduca según su TTL', async () => {
    const token = await createConfirmationToken('send_email', args, CONFIRMATION_TTL_MS)
    const now = Date.now()
    const spy = vi.spyOn(Date, 'now').mockReturnValue(now + CONFIRMATION_TTL_MS + 1)
    try {
      const expired = await verifyConfirmationToken(token, 'send_email', args)
      expect(expired.ok).toBe(false)
      expect(expired.ok === false && expired.reason).toMatch(/expiró/)
    } finally {
      spy.mockRestore()
    }
  })
})

describe('describeToolCall', () => {
  it('resume de forma legible las acciones sensibles', () => {
    expect(
      describeToolCall('send_email', { to: 'a@b.c', subject: 'Asunto' }),
    ).toContain('a@b.c')
    expect(describeToolCall('save_note', { path: 'notas/x.md' })).toContain('notas/x.md')
    expect(
      describeToolCall('github_merge_pull_request', { repo: 'o/r', pr: 7 }),
    ).toContain('#7')
  })
})
