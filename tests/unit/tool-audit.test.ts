import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { executeToolCall } from '@/app/lib/tools'
import {
  auditToolCall,
  isAuditedTool,
  sanitizeConversationId,
  statusFromToolResult,
} from '@/app/lib/tool-audit'

const ENV_KEYS = [
  'ARIA_SAFE_MODE',
  'ARIA_CONFIRM_SECRET',
  'RESEND_API_KEY',
  'EMAIL_ALLOWED_TO',
  'EMAIL_FROM',
  'VAULT_PATH',
] as const
const originalEnv: Partial<Record<(typeof ENV_KEYS)[number], string | undefined>> = {}

let infoSpy: ReturnType<typeof vi.spyOn>
let warnSpy: ReturnType<typeof vi.spyOn>
let errorSpy: ReturnType<typeof vi.spyOn>
let fetchMock: ReturnType<typeof vi.fn>
let base: string
let vault: string

type ConsoleSpy = ReturnType<typeof vi.spyOn>

function logs(spy: ConsoleSpy): Record<string, unknown>[] {
  return spy.mock.calls.map(
    (call: unknown[]) => JSON.parse(String(call[0])) as Record<string, unknown>,
  )
}

function auditEvents(...spies: ConsoleSpy[]) {
  return spies.flatMap((spy) => logs(spy)).filter((entry) => entry.event === 'tools.audit')
}

const call = (
  name: string,
  args: Record<string, unknown>,
  options: { confirmed?: boolean; conversationId?: string | null } = {},
) =>
  executeToolCall(
    {
      id: 'call-1',
      type: 'function',
      function: { name, arguments: JSON.stringify(args) },
    },
    options,
  )

beforeEach(() => {
  for (const key of ENV_KEYS) {
    originalEnv[key] = process.env[key]
    delete process.env[key]
  }
  process.env.ARIA_CONFIRM_SECRET = 'audit-test-secret'
  base = fs.mkdtempSync(path.join(os.tmpdir(), 'aria-audit-'))
  vault = path.join(base, 'vault')
  fs.mkdirSync(vault)
  process.env.VAULT_PATH = vault
  infoSpy = vi.spyOn(console, 'info').mockImplementation(() => {})
  warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
  errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
  fetchMock = vi.fn(async () =>
    new Response(JSON.stringify({ id: 'email-1' }), {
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
  vi.restoreAllMocks()
  fs.rmSync(base, { recursive: true, force: true })
})

describe('tool-audit (FASE 8)', () => {
  it('marca como auditadas solo las herramientas sensibles', () => {
    for (const name of [
      'send_email',
      'save_note',
      'open_app',
      'github_create_pull_request',
      'github_apply_patch',
      'github_delete_file',
      'github_merge_pull_request',
    ]) {
      expect(isAuditedTool(name), name).toBe(true)
    }
    for (const name of ['read_note', 'calculate', 'web_search', 'recall_memory']) {
      expect(isAuditedTool(name), name).toBe(false)
    }
  })

  it('normaliza el id de conversacion', () => {
    expect(sanitizeConversationId('  conv-123  ')).toBe('conv-123')
    expect(sanitizeConversationId('')).toBeNull()
    expect(sanitizeConversationId(undefined)).toBeNull()
    expect(sanitizeConversationId(42)).toBeNull()
    expect(sanitizeConversationId('x'.repeat(300))).toHaveLength(128)
  })

  it('clasifica el resultado JSON sin exponer el contenido', () => {
    expect(statusFromToolResult(JSON.stringify({ error: 'boom' }))).toBe('error')
    expect(statusFromToolResult(JSON.stringify({ success: true }))).toBe('ok')
    expect(statusFromToolResult('texto plano')).toBe('ok')
  })

  it('escribe un log estructurado con los campos minimos y sin argumentos', () => {
    auditToolCall('send_email', 'ok', {
      conversationId: 'conv-1',
      requestId: 'req-1',
    })

    const entries = logs(infoSpy)
    expect(entries).toHaveLength(1)
    const payload = entries[0]
    expect(payload).toMatchObject({
      event: 'tools.audit',
      level: 'info',
      tool_name: 'send_email',
      conversation_id: 'conv-1',
      status: 'ok',
      request_id: 'req-1',
    })
    expect(typeof payload.created_at).toBe('string')
    expect(Number.isNaN(Date.parse(String(payload.created_at)))).toBe(false)
    expect(Object.keys(payload).sort()).toEqual(
      [
        'conversation_id',
        'created_at',
        'event',
        'level',
        'request_id',
        'status',
        'time',
        'tool_name',
      ].sort(),
    )
  })

  it('ignora herramientas no sensibles', () => {
    auditToolCall('read_note', 'ok', { conversationId: 'conv-1' })
    expect(auditEvents(infoSpy, warnSpy)).toEqual([])
  })

  it('audita pending_confirmation con conversation_id', async () => {
    process.env.RESEND_API_KEY = 'test-key'
    const result = JSON.parse(
      await call(
        'send_email',
        { to: 'ok@example.com', subject: 'Asunto', body: 'Cuerpo secreto' },
        { conversationId: 'conv-42' },
      ),
    )
    expect(result.status).toBe('pending_confirmation')
    expect(fetchMock).not.toHaveBeenCalled()

    const [entry] = auditEvents(infoSpy, warnSpy)
    expect(entry).toMatchObject({
      tool_name: 'send_email',
      conversation_id: 'conv-42',
      status: 'pending_confirmation',
    })
    expect(JSON.stringify(entry)).not.toContain('Cuerpo secreto')
    expect(JSON.stringify(entry)).not.toContain('confirmation_token')
  })

  it('audita error cuando send_email se rechaza por falta de allowlist', async () => {
    process.env.RESEND_API_KEY = 'test-key'
    const result = JSON.parse(
      await call(
        'send_email',
        { to: 'ok@example.com', subject: 'Asunto', body: 'Cuerpo secreto' },
        { confirmed: true, conversationId: 'conv-7' },
      ),
    )
    expect(result.error).toMatch(/EMAIL_ALLOWED_TO/)
    expect(fetchMock).not.toHaveBeenCalled()

    const [entry] = auditEvents(infoSpy, warnSpy)
    expect(entry).toMatchObject({
      tool_name: 'send_email',
      conversation_id: 'conv-7',
      status: 'error',
      level: 'warn',
    })
    expect(JSON.stringify(entry)).not.toContain('Cuerpo secreto')
  })

  it('audita exito sin guardar el cuerpo del correo', async () => {
    process.env.RESEND_API_KEY = 'test-key'
    process.env.EMAIL_ALLOWED_TO = 'ok@example.com'
    const result = JSON.parse(
      await call(
        'send_email',
        { to: 'ok@example.com', subject: 'Asunto', body: 'Cuerpo secreto' },
        { confirmed: true, conversationId: 'conv-9' },
      ),
    )
    expect(result.success).toBe(true)
    expect(fetchMock).toHaveBeenCalledTimes(1)

    const [entry] = auditEvents(infoSpy, warnSpy)
    expect(entry).toMatchObject({
      tool_name: 'send_email',
      conversation_id: 'conv-9',
      status: 'ok',
    })
    expect(JSON.stringify(entry)).not.toContain('Cuerpo secreto')
  })

  it('audita bloqueo en modo seguro', async () => {
    process.env.ARIA_SAFE_MODE = '1'
    const result = JSON.parse(
      await call(
        'send_email',
        { to: 'ok@example.com', subject: 'Asunto', body: 'Cuerpo secreto' },
        { confirmed: true, conversationId: 'conv-5' },
      ),
    )
    expect(result.error).toMatch(/Modo seguro activo/)

    const [entry] = auditEvents(infoSpy, warnSpy)
    expect(entry).toMatchObject({
      tool_name: 'send_email',
      conversation_id: 'conv-5',
      status: 'blocked_safe_mode',
      level: 'warn',
    })
  })

  it('audita save_note y no audita calculate', async () => {
    const saved = JSON.parse(await call('save_note', { path: 'nota.md', content: 'hola' }))
    expect(saved.success).toBe(true)
    const calc = JSON.parse(await call('calculate', { expression: '2+2' }))
    expect(calc.result).toBe(4)

    const entries = auditEvents(infoSpy, warnSpy)
    expect(entries).toHaveLength(1)
    expect(entries[0]).toMatchObject({ tool_name: 'save_note', status: 'ok' })
  })
})
