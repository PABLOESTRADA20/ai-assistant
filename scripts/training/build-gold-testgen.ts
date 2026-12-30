/**
 * Recolector de tests reales del historial (`gold`).
 *
 *   npm run pilot:gold -- --dry
 *   npm run pilot:gold -- --limit=40
 *   npm run pilot:gold -- --limit=0 --append
 *
 * Solo lee git y ejecuta Vitest en un worktree temporal del commit que agregó
 * el test. No llama a Groq, no toca la BD y no despliega. La salida vive en
 * `data/lora/testgen-v2/` (ignorado por git).
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'

import {
  buildGoldExample,
  buildGoldManifest,
  classifyGoldFailure,
  goldStaticIssue,
  parseGoldOptions,
  selectGoldCandidates,
  type GoldCandidate,
  type GoldFailure,
} from '../../app/lib/testgen-gold'
import {
  GIT_LOG_FORMAT,
  isUnitTestFile,
  parseGitLog,
  parseNameStatus,
  stripPrefix,
  type GitCommitFiles,
  type GitCommitInfo,
} from '../../app/lib/git-history'
import { cleanLog } from '../../app/lib/pilot-eval'
import { scrubText, type ScrubKind } from '../../app/lib/scrub'
import {
  parseJsonl,
  serializeTestgenRecords,
  type TestgenExample,
} from '../../app/lib/testgen-dataset'
import { runVitest } from './lib/vitest'
import { addWorktree, git, projectPrefix, projectRoot, removeWorktree } from './lib/worktree'

const options = parseGoldOptions(process.argv.slice(2))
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

function showFile(commit: string, path: string): string {
  return git(['show', `${commit}:${prefix}${path}`])
}

function existingTestsAt(commit: string): string[] {
  return git(['ls-tree', '-r', '--name-only', commit, '--', `${prefix}tests/unit`])
    .split(/\r?\n/)
    .map((line) => stripPrefix(line.trim(), prefix))
    .filter((line) => Boolean(line) && isUnitTestFile(line))
}

function productionDiff(candidate: GoldCandidate): string {
  const paths = candidate.productionFiles.map((path) => `${prefix}${path}`)
  return git(['diff', candidate.parent, candidate.commit, '--', ...paths])
}

function mergeCounts(
  into: Partial<Record<ScrubKind, number>>,
  from: Partial<Record<ScrubKind, number>>,
): void {
  for (const [key, count] of Object.entries(from)) {
    const kind = key as ScrubKind
    into[kind] = (into[kind] ?? 0) + (count ?? 0)
  }
}

function readExisting(path: string): TestgenExample[] {
  if (!existsSync(path)) return []
  return parseJsonl<TestgenExample>(readFileSync(path, 'utf8'), path)
}

function dryRun(commits: number, candidates: GoldCandidate[]): void {
  let tests = 0
  let staticOk = 0

  for (const candidate of candidates) {
    for (const testPath of candidate.testFiles) {
      tests++
      try {
        const code = showFile(candidate.commit, testPath)
        if (!goldStaticIssue(code, testPath, options.maxTestChars)) staticOk++
      } catch {
        // Un archivo que git no puede leer queda fuera del conteo verificable.
      }
    }
  }

  for (const candidate of candidates.slice(0, 20)) {
    console.log(
      `${candidate.short} ${candidate.date.slice(0, 10)} ` +
        `${candidate.testFiles.length} test(s), ${candidate.productionFiles.length} archivo(s): ` +
        candidate.subject,
    )
  }
  if (candidates.length > 20) console.log(`... y ${candidates.length - 20} candidatos más`)

  console.log(`Commits con tests unitarios agregados: ${commits}`)
  console.log(`Candidatos con código de producción: ${candidates.length}`)
  console.log(`Tests agregados en el lote: ${tests}`)
  console.log(`Verificables estáticamente: ${staticOk}`)
  console.log('Modo --dry: no se creó ningún worktree ni se escribió nada.')
}

function runLive(commits: number, candidates: GoldCandidate[]): void {
  const examples = options.append ? readExisting(options.outPath) : []
  const seen = new Set(examples.map((example) => example.id))
  const failures: GoldFailure[] = []
  const byKind: Partial<Record<ScrubKind, number>> = {}
  let redactions = 0
  let tests = 0

  for (const [index, candidate] of candidates.entries()) {
    const worktree = resolve('.tmp/pilot-gold', `${candidate.short}-${index}`)
    let project: string
    try {
      addWorktree(worktree, candidate.commit)
      project = projectRoot(worktree, prefix)
    } catch (err: unknown) {
      const detail = scrubText(err instanceof Error ? err.message : String(err)).text.slice(0, 500)
      for (const testPath of candidate.testFiles) {
        failures.push({
          commit: candidate.commit,
          short: candidate.short,
          testPath,
          reason: 'error',
          detail,
        })
      }
      continue
    }

    try {
      const existing = existingTestsAt(candidate.parent)
      const diff = productionDiff(candidate)

      for (const testPath of candidate.testFiles) {
        tests++
        let code: string
        try {
          code = showFile(candidate.commit, testPath)
        } catch (err: unknown) {
          failures.push({
            commit: candidate.commit,
            short: candidate.short,
            testPath,
            reason: 'error',
            detail: scrubText(err instanceof Error ? err.message : String(err)).text.slice(0, 500),
          })
          continue
        }

        const issue = goldStaticIssue(code, testPath, options.maxTestChars)
        if (issue) {
          failures.push({
            commit: candidate.commit,
            short: candidate.short,
            testPath,
            reason: 'static',
            detail: issue,
          })
          continue
        }

        let result
        try {
          result = runVitest(testPath, project)
        } catch (err: unknown) {
          failures.push({
            commit: candidate.commit,
            short: candidate.short,
            testPath,
            reason: 'error',
            detail: scrubText(err instanceof Error ? err.message : String(err)).text.slice(0, 500),
          })
          continue
        }

        if (result.exitCode !== 0) {
          failures.push({
            commit: candidate.commit,
            short: candidate.short,
            testPath,
            reason: classifyGoldFailure(result),
            detail: scrubText(cleanLog(`${result.stdout}\n${result.stderr}`)).text.slice(0, 500),
          })
          continue
        }

        const built = buildGoldExample({
          candidate,
          testPath,
          code,
          productionDiff: diff,
          existingTests: existing,
        })
        if (seen.has(built.example.id)) continue
        seen.add(built.example.id)
        examples.push(built.example)
        redactions += built.redactions
        mergeCounts(byKind, built.byKind)
      }
    } finally {
      removeWorktree(worktree)
    }

    console.log(
      `${candidate.short}: ${candidate.testFiles.length} test(s) revisados; ` +
        `${examples.length} ejemplo(s) acumulados.`,
    )
  }

  const outPath = resolve(options.outPath)
  mkdirSync(dirname(outPath), { recursive: true })
  writeFileSync(outPath, serializeTestgenRecords(examples), 'utf8')

  const manifest = buildGoldManifest({
    generatedAt: new Date().toISOString(),
    outPath: options.outPath,
    commits,
    candidates: candidates.length,
    tests,
    examples,
    failures,
    redactions,
    byKind,
  })
  writeFileSync(
    join(dirname(outPath), 'gold-manifest.json'),
    `${JSON.stringify(manifest, null, 2)}\n`,
    'utf8',
  )

  const byReason = manifest.failures as { byReason: Record<string, number> }
  console.log(
    `Gold: ${examples.length} ejemplo(s) verificados de ${tests} test(s); ` +
      `${new Set(examples.map((example) => example.group)).size} grupo(s).`,
  )
  console.log(
    `Fallos: ${byReason.byReason.environment ?? 0} entorno, ` +
      `${byReason.byReason['test-failed'] ?? 0} test, ` +
      `${byReason.byReason.static ?? 0} estáticos, ` +
      `${byReason.byReason.error ?? 0} error.`,
  )
  console.log(`Redacciones: ${redactions}. Escrito en ${options.outPath}.`)
}

function main(): void {
  const log = git([
    'log',
    '--no-merges',
    '--diff-filter=A',
    `--format=${GIT_LOG_FORMAT}`,
    ...rangeArgs(),
    '--',
    `${prefix}tests/unit`,
  ])
  const infos = parseGitLog(log)
  const allCandidates = selectGoldCandidates(infos.map(commitFiles))
  const candidates = options.limit > 0 ? allCandidates.slice(0, options.limit) : allCandidates

  if (!candidates.length) {
    console.log('No hay commits con tests unitarios nuevos y código de producción.')
    return
  }

  if (options.dryRun) dryRun(infos.length, candidates)
  else runLive(infos.length, candidates)
}

main()
