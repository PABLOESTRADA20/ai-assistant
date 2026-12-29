/**
 * Lote reanudable del piloto sobre commits históricos.
 *
 *   npm run pilot:batch -- --dry
 *   npm run pilot:batch -- --live --limit=10
 *   npm run pilot:batch -- --live --from=8d16a42 --to=HEAD --limit=5
 *   npm run pilot:batch -- --live --refs=8d16a42,f922590
 *   npm run pilot:batch -- --dry --per-file --limit=10
 *
 * Solo corre `test-generation`. El modo real exige `--live` y `GROQ_API_KEY`;
 * guarda trazas con `meta.commit` y `meta.baseCommit` para evaluarlas después en
 * el árbol correcto. `--per-file` añade una variante enfocada por cada archivo
 * de producción de commits multiarchivo (mismo grupo y mismo commit base).
 * No evalúa, no despliega y no toca la BD.
 */

import dotenv from 'dotenv'
dotenv.config({ path: '.env.local' })

import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'

import { SYSTEM_PROMPT } from '../../app/lib/aria-core'
import {
  batchMeta,
  parseBatchOptions,
  selectBatchCandidates,
  selectBatchVariantQueue,
} from '../../app/lib/pilot-batch'
import { completeWithGroq } from '../../app/lib/pilot-llm'
import { runPilot } from '../../app/lib/pilot-run'
import {
  GIT_LOG_FORMAT,
  isUnitTestFile,
  parseGitLog,
  parseNameStatus,
  stripPrefix,
  type GitCommitFiles,
  type GitCommitInfo,
} from '../../app/lib/git-history'
import { parseJsonl } from '../../app/lib/testgen-dataset'
import type { PilotTrace } from '../../app/lib/pilot-traces'
import { git, projectPrefix } from './lib/worktree'

const options = parseBatchOptions(process.argv.slice(2))
const prefix = projectPrefix()

function rangeArgs(): string[] {
  if (options.from && options.to) return [`${options.from}..${options.to}`]
  if (options.from) return [`${options.from}..HEAD`]
  if (options.to) return [options.to]
  return ['HEAD']
}

function commitFiles(info: GitCommitInfo): GitCommitFiles {
  if (info.parents.length !== 1) return { ...info, entries: [] }
  const output = git(['diff', '--name-status', '-M', info.parents[0], info.commit])
  const entries = parseNameStatus(output).map((entry) => ({
    ...entry,
    path: stripPrefix(entry.path, prefix),
    ...(entry.oldPath ? { oldPath: stripPrefix(entry.oldPath, prefix) } : {}),
  }))
  return { ...info, entries }
}

function readTraces(): PilotTrace[] {
  const path = resolve(options.outPath)
  if (!existsSync(path)) return []
  return parseJsonl<PilotTrace>(readFileSync(path, 'utf8'), options.outPath)
}

function existingTestsAt(commit: string): string[] {
  return git(['ls-tree', '-r', '--name-only', commit, '--', `${prefix}tests/unit`])
    .split(/\r?\n/)
    .map((line) => stripPrefix(line.trim(), prefix))
    .filter((line) => Boolean(line) && isUnitTestFile(line))
}

function discover(): { infos: GitCommitInfo[]; candidates: ReturnType<typeof selectBatchCandidates> } {
  const infos = options.refs.length
    ? options.refs.flatMap((ref) =>
        parseGitLog(git(['show', '-s', `--format=${GIT_LOG_FORMAT}`, ref])),
      )
    : parseGitLog(
        git(['log', '--no-merges', `--format=${GIT_LOG_FORMAT}`, ...rangeArgs()]),
      )
  return { infos, candidates: selectBatchCandidates(infos.map(commitFiles)) }
}

function variantLabel(item: { variant: string; focusFile: string | null }): string {
  return item.variant === 'file' && item.focusFile ? `[${item.focusFile}]` : '[completo]'
}

function dryRun(): void {
  const { candidates } = discover()
  const queue = selectBatchVariantQueue(candidates, readTraces(), options.limit, options.perFile)

  console.log(`Commits con cambios de producción: ${candidates.length}`)
  console.log(`Ya procesados por el piloto: ${queue.processedCommits}`)
  console.log(
    options.perFile
      ? `Pendientes: ${queue.pending.length} variante(s) en ${queue.pendingCommits} commit(s)`
      : `Pendientes: ${queue.pending.length}`,
  )
  console.log(`En esta corrida: ${queue.selected.length} (límite ${options.limit})`)

  for (const item of queue.selected) {
    const candidate = item.candidate
    const label = options.perFile ? ` ${variantLabel(item)}` : ''
    console.log(
      `${candidate.short} ${candidate.date.slice(0, 10)}${label} ` +
        `${item.files.length} archivo(s): ${candidate.subject}`,
    )
  }

  console.log('Modo --dry: no se llamó a Groq, no se evaluó y no se escribió nada.')
}

async function liveRun(): Promise<void> {
  const apiKey = (process.env.GROQ_API_KEY ?? '').trim()
  if (!apiKey) throw new Error('Falta GROQ_API_KEY en .env.local o en el entorno.')

  const traces = readTraces()
  const { candidates } = discover()
  const queue = selectBatchVariantQueue(candidates, traces, options.limit, options.perFile)
  if (!queue.selected.length) {
    console.log('No hay candidatos nuevos para el lote.')
    return
  }

  const outPath = resolve(options.outPath)
  mkdirSync(dirname(outPath), { recursive: true })
  let generated = 0

  for (const item of queue.selected) {
    const candidate = item.candidate
    const paths = item.files.map((path) => `${prefix}${path}`)
    const diff = git(['diff', candidate.parent, candidate.commit, '--', ...paths])
    if (!diff.trim()) {
      console.log(`${candidate.short}: diff de producción vacío; se salta.`)
      continue
    }

    try {
      const result = await runPilot({
        diff,
        changedFiles: item.files,
        commits: [`${candidate.short} ${candidate.subject}`],
        systemPrompt: SYSTEM_PROMPT,
        repo: 'PABLOESTRADA20/ai-assistant',
        existingTests: existingTestsAt(candidate.parent),
        complete: (prompt) =>
          completeWithGroq(prompt, {
            apiKey,
            model: options.model,
            maxTokens: options.maxTokens,
            retries: options.retries,
          }),
        sink: { append: (line) => appendFileSync(outPath, line, 'utf8') },
        tasks: ['test-generation'],
        meta: batchMeta(candidate, options.model, item),
      })
      generated += result.traces
      const label = options.perFile ? `${variantLabel(item)} ` : ''
      console.log(
        `${candidate.short}: ${label}${item.files.length} archivo(s), ` +
          `${result.testPath}, ${result.traces} traza(s).`,
      )
    } catch (err: unknown) {
      console.error(
        `${candidate.short}: falló la generación: ` +
          (err instanceof Error ? err.message : String(err)),
      )
    }
  }

  console.log(
    `Lote terminado: ${generated} traza(s) nuevas en ${options.outPath}. ` +
      'Ahora corre `npm run pilot:eval` para evaluarlas en su commit base.',
  )
}

async function main(): Promise<void> {
  if (options.dryRun) {
    dryRun()
    return
  }
  if (!options.live) {
    throw new Error('pilot:batch requiere --dry para listar o --live para llamar a Groq.')
  }
  await liveRun()
}

main().catch((err: unknown) => {
  console.error('El lote falló:', err instanceof Error ? err.message : String(err))
  process.exitCode = 1
})
