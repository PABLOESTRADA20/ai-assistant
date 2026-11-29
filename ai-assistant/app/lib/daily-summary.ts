import { prisma } from '@/app/lib/prisma'
import { getRepos } from '@/app/lib/github'
import { listOpenChanges, type OpenChange } from '@/app/lib/git'
import { getContext, setContext } from '@/app/lib/memory'
import { sendWhatsAppTemplate, sendWhatsAppText } from '@/app/lib/whatsapp'
import { logError, logInfo } from '@/app/lib/observability'

/**
 * Resumen diario proactivo (FASE 9).
 *
 * No es un chat libre: el cron recoge datos duros (PRs abiertos y su CI,
 * pendientes de conversaciones, compromisos) y solo usa texto fijo para
 * redactarlos. Así no inventa estados de CI ni tareas.
 */

export interface DailySummaryData {
  repos: Array<{ repo: string; changes: OpenChange[] }>
  pending: Array<{ title: string; question: string; updatedAt: Date }>
  commitments: Array<{ content: string; due?: string }>
}

export interface RenderedDailySummary {
  /** Parámetros del template de WhatsApp (body). */
  templateParams: string[]
  /** Texto completo para enviar después del botón "Ver detalle". */
  fullText: string
}

export interface DailySummaryResult {
  ok: boolean
  skipped: boolean
  sent: boolean
  summary: string
  error?: string
}

function todayInLima(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Lima' }).format(new Date())
}

function dailyRecipient(): string | null {
  const explicit = process.env.WHATSAPP_DAILY_TO?.trim()
  if (explicit) return explicit
  const raw = process.env.WHATSAPP_ALLOWED_NUMBERS?.trim()
  if (!raw) return null
  const first = raw
    .split(',')
    .map((s) => s.replace(/[^\d]/g, ''))
    .filter(Boolean)[0]
  return first ?? null
}

function ciCounts(changes: OpenChange[]): { success: number; failure: number; pending: number } {
  let success = 0
  let failure = 0
  let pending = 0
  for (const c of changes) {
    if (c.ci === 'success') success++
    else if (c.ci === 'failure') failure++
    else if (c.ci === 'pending') pending++
  }
  return { success, failure, pending }
}

export async function collectDailySummaryData(): Promise<DailySummaryData> {
  const repos = await getRepos().catch(() => [])
  const changesByRepo = await Promise.all(
    repos.map(async (r) => ({
      repo: r.repo,
      changes: await listOpenChanges(r.repo, 5).catch(() => []),
    })),
  )

  const since = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000)
  const conversations = await prisma.conversation.findMany({
    where: { updatedAt: { gte: since } },
    orderBy: { updatedAt: 'desc' },
    take: 10,
    include: { messages: { orderBy: { createdAt: 'desc' }, take: 6 } },
  })

  const pending: DailySummaryData['pending'] = []
  for (const c of conversations) {
    const last = c.messages[0]
    if (last?.role === 'assistant' && /\?/.test(last.content)) {
      pending.push({
        title: c.title,
        question: last.content.replace(/\s+/g, ' ').slice(0, 180),
        updatedAt: c.updatedAt,
      })
    }
  }

  const rows = await prisma.memory
    .findMany({ where: { type: 'task' }, orderBy: { updatedAt: 'desc' }, take: 50 })
    .catch(() => [])
  const commitments = rows
    .filter(
      (m) =>
        Array.isArray(m.tags) &&
        m.tags.includes('commitment') &&
        m.tags.includes('open'),
    )
    .map((m) => ({
      content: m.content,
      due: (m.tags as string[]).find((t: string) => t.startsWith('due:'))?.slice(4),
    }))
    .slice(0, 8)

  return { repos: changesByRepo, pending: pending.slice(0, 5), commitments }
}

export function renderDailySummary(data: DailySummaryData): RenderedDailySummary {
  const name = process.env.ARIA_OWNER_NAME?.trim() || 'Pablo'
  const allChanges = data.repos.flatMap((r) => r.changes)
  const total = allChanges.length
  const counts = ciCounts(allChanges)
  const pendingCount = data.pending.length
  const commitmentCount = data.commitments.length

  const templateParams = [
    name,
    String(total),
    String(counts.success),
    String(counts.failure),
    String(counts.pending),
    String(pendingCount),
    String(commitmentCount),
  ]

  const lines: string[] = []
  lines.push(`☀️ Buenos días, ${name}.`)
  lines.push('')

  if (total === 0) {
    lines.push('📌 No tenés PRs/MRs abiertos.')
  } else {
    lines.push(`📌 PRs/MRs abiertos: ${total} (${counts.success} en verde, ${counts.failure} con fallos, ${counts.pending} pendientes)`)
    for (const repo of data.repos) {
      if (repo.changes.length === 0) continue
      lines.push('')
      lines.push(`*${repo.repo}*`)
      for (const c of repo.changes) {
        const emoji = c.ci === 'success' ? '✅' : c.ci === 'failure' ? '❌' : c.ci === 'pending' ? '⏳' : '•'
        lines.push(`${emoji} #${c.number} ${c.title}`)
      }
    }
  }

  if (pendingCount > 0) {
    lines.push('')
    lines.push(`🧠 Pendientes de conversaciones: ${pendingCount}`)
    for (const p of data.pending) {
      lines.push(`• ${p.question}`)
    }
  }

  if (commitmentCount > 0) {
    lines.push('')
    lines.push(`✅ Compromisos: ${commitmentCount}`)
    for (const c of data.commitments) {
      lines.push(`• ${c.content}${c.due ? ` (para ${c.due})` : ''}`)
    }
  }

  if (total === 0 && pendingCount === 0 && commitmentCount === 0) {
    lines.push('')
    lines.push('Todo al día. Buen día.')
  }

  lines.push('')
  lines.push('Respondé "detalle" para ver el resumen completo.')

  let fullText = lines.join('\n')
  if (fullText.length > 3800) fullText = fullText.slice(0, 3790) + '\n…'

  return { templateParams, fullText }
}

async function sendDailySummary(
  data: DailySummaryData,
  rendered: RenderedDailySummary,
): Promise<boolean> {
  const recipient = dailyRecipient()
  if (!recipient) {
    logError('daily.summary', { detail: 'Sin destinatario de WhatsApp configurado' })
    return false
  }

  const templateName = process.env.WHATSAPP_DAILY_TEMPLATE_NAME?.trim() || 'aria_resumen_diario'
  const language = process.env.WHATSAPP_DAILY_TEMPLATE_LANG?.trim() || 'es'

  const result = await sendWhatsAppTemplate(recipient, templateName, language, rendered.templateParams)
  if (!result.ok) {
    logError('daily.summary', { detail: result.error })
    // Fallback de texto: solo sirve si el destinatario escribió en las últimas 24 h.
    const fallback = await sendWhatsAppText(recipient, rendered.fullText)
    return fallback.ok
  }

  await setContext(`daily:summary:${todayInLima()}`, { summary: rendered.fullText }, 48 * 60).catch(
    () => {},
  )
  return true
}

export async function runDailySummary(options: { force?: boolean } = {}): Promise<DailySummaryResult> {
  const dateKey = todayInLima()
  const contextKey = `cron:daily-summary:${dateKey}`

  const existing = await getContext<{ status?: string }>(contextKey).catch(() => null)
  if (existing?.status === 'sent' && !options.force) {
    return { ok: true, skipped: true, sent: false, summary: '' }
  }

  try {
    const data = await collectDailySummaryData()
    const rendered = renderDailySummary(data)
    const sent = await sendDailySummary(data, rendered)
    await setContext(contextKey, { status: 'sent', sentAt: new Date().toISOString() }, 48 * 60)
    logInfo('daily.summary.sent', { date: dateKey, sent, recipient: dailyRecipient() })
    return { ok: true, skipped: false, sent, summary: rendered.fullText }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    await setContext(contextKey, { status: 'failed', error: message }, 60).catch(() => {})
    logError('daily.summary.failed', { date: dateKey, error: message })
    return { ok: false, skipped: false, sent: false, summary: '', error: message }
  }
}
