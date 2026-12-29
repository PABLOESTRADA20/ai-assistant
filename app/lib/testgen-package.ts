/**
 * Paquete de entrenamiento para Kaggle del dataset v2 del generador de tests.
 *
 * Toma `train.jsonl` y `valid.jsonl` ya generados, valida la compuerta y la
 * auditoría del manifest, calcula hashes SHA-256 y arma un
 * `dataset-manifest.json` con conteos, modelo base y early stopping.
 *
 * `test.jsonl` se hashea para dejar constancia, pero NUNCA se copia al paquete:
 * queda reservado para la evaluación ciega de la Fase 4. No lee red ni BD.
 */

import { createHash } from 'node:crypto'

import { parseJsonl } from './testgen-dataset'

export const KAGGLE_PACKAGE_KIND = 'testgen-v2-kaggle'
export const KAGGLE_PACKAGE_VERSION = 1
export const KAGGLE_NOTEBOOK = 'training/aria-testgen-kaggle.ipynb'

/** Base recomendada por el plan de Fase 3: Llama 3.2 3B Instruct + LoRA r=8. */
export const TESTGEN_BASE_MODEL = {
  name: 'llama-3.2-3b',
  train: 'unsloth/Llama-3.2-3B-Instruct-bnb-4bit',
  canonical: 'meta-llama/Llama-3.2-3B-Instruct',
  cloudflare: '@cf/meta/llama-3.2-3b-instruct',
  modelType: 'llama',
} as const

export const TESTGEN_EARLY_STOPPING = {
  monitor: 'valid_loss',
  patience: 2,
  minDelta: 0.001,
} as const

export const KAGGLE_PACKAGE_FILES = [
  'README.md',
  'train.jsonl',
  'valid.jsonl',
  'dataset-manifest.json',
] as const

export interface TestgenPackageManifest {
  report?: {
    examples?: number
    train?: number
    valid?: number
    test?: number
    groups?: number
    groupsBySplit?: Partial<Record<'train' | 'valid' | 'test', number>>
  }
  gate?: {
    ready?: boolean
    [key: string]: unknown
  }
  audit?: string[]
  baseline?: Record<string, unknown>
  earlyStopping?: {
    monitor?: string
    patience?: number
    minDelta?: number
    [key: string]: unknown
  }
  [key: string]: unknown
}

export interface TestgenPackageInput {
  train: string
  valid: string
  /** Contenido de test.jsonl: solo se hashea, jamás se incluye en el paquete. */
  test?: string
  manifest: TestgenPackageManifest
  generatedAt?: string
}

export interface TestgenPackageFile {
  name: (typeof KAGGLE_PACKAGE_FILES)[number]
  content: string
}

export interface TestgenPackageSummary {
  train: number
  valid: number
  test: number
  groups: number | null
  groupsBySplit: Partial<Record<'train' | 'valid' | 'test', number>> | null
  hashes: {
    train: string
    valid: string
    test: string | null
  }
  earlyStopping: {
    monitor: 'valid_loss'
    patience: number
    minDelta: number
  }
}

export interface TestgenKagglePackage {
  files: TestgenPackageFile[]
  manifest: Record<string, unknown>
  summary: TestgenPackageSummary
}

export function sha256(content: string): string {
  return createHash('sha256').update(content, 'utf8').digest('hex')
}

interface PackageExample {
  messages?: Array<{ role?: string; content?: string }>
}

/** Valida el formato de chat y devuelve la cantidad de ejemplos. */
export function countPackageExamples(content: string, source: string): number {
  const rows = parseJsonl<PackageExample>(content, source)
  if (rows.length === 0) {
    throw new Error(`${source}: no tiene ejemplos`)
  }
  rows.forEach((row, index) => {
    const messages = row.messages
    if (!Array.isArray(messages) || messages.length === 0) {
      throw new Error(`${source}:${index + 1} no tiene 'messages'`)
    }
    const roles = new Set<string>()
    for (const message of messages) {
      if (!message || typeof message.role !== 'string' || typeof message.content !== 'string') {
        throw new Error(`${source}:${index + 1} tiene un mensaje inválido`)
      }
      if (!['system', 'user', 'assistant'].includes(message.role)) {
        throw new Error(`${source}:${index + 1} usa un rol inválido: ${message.role}`)
      }
      roles.add(message.role)
    }
    if (!roles.has('assistant')) {
      throw new Error(`${source}:${index + 1} no tiene respuesta del asistente`)
    }
  })
  return rows.length
}

function earlyStoppingFrom(manifest: TestgenPackageManifest): TestgenPackageSummary['earlyStopping'] {
  const configured = manifest.earlyStopping
  if (configured?.monitor && configured.monitor !== 'valid_loss') {
    throw new Error(`earlyStopping.monitor debe ser 'valid_loss', no '${configured.monitor}'`)
  }
  const patience = configured?.patience ?? TESTGEN_EARLY_STOPPING.patience
  const minDelta = configured?.minDelta ?? TESTGEN_EARLY_STOPPING.minDelta
  if (!Number.isInteger(patience) || patience < 1) {
    throw new Error(`earlyStopping.patience inválido: ${patience}`)
  }
  if (!Number.isFinite(minDelta) || minDelta < 0) {
    throw new Error(`earlyStopping.minDelta inválido: ${minDelta}`)
  }
  return { monitor: 'valid_loss', patience, minDelta }
}

function readmeFor(
  summary: TestgenPackageSummary,
  generatedAt: string,
): string {
  const { train, valid, test } = summary
  return [
    '# testgen-v2 — dataset privado de Kaggle',
    '',
    'Paquete para entrenar el LoRA del **generador de tests** de ARIA (Fase 3).',
    '',
    '## Archivos',
    '',
    `- \`train.jsonl\`: ${train} ejemplos de entrenamiento.`,
    `- \`valid.jsonl\`: ${valid} ejemplos para early stopping.`,
    `- \`dataset-manifest.json\`: conteos, hashes SHA-256, compuerta y configuración.`,
    `- \`test.jsonl\` **no está incluido**: los ${test} ejemplos de test quedan reservados`,
    '  para la evaluación ciega de la Fase 4. El cuaderno nunca los lee.',
    '',
    '## Cómo subirlo',
    '',
    '1. En el repo: `npm run pilot:package`.',
    '2. Kaggle → **Datasets** → **New Dataset**.',
    '3. Subí esta carpeta como dataset **privado** (nombre sugerido: `testgen-v2`).',
    '4. Abrí `training/aria-testgen-kaggle.ipynb` en Kaggle y adjuntá el dataset en',
    '   **Add Input**.',
    '5. Internet activado y Accelerator `GPU T4 x2` (o P100).',
    '',
    '## Privacidad',
    '',
    '- El dataset ya pasó por `scrubText`; aun así, mantenelo **privado**.',
    '- No lo subas a Hugging Face ni a ningún repositorio público.',
    '- El adaptador resultante tampoco se publica: se evalúa antes de integrarlo.',
    '',
    `Generado: ${generatedAt}`,
    '',
    `Hashes: train \`${summary.hashes.train.slice(0, 12)}…\`, valid \`${summary.hashes.valid.slice(0, 12)}…\`.`,
    '',
  ].join('\n')
}

/**
 * Arma el paquete sin escribir archivos. Falla si la compuerta no está lista,
 * si la auditoría tiene incidencias o si los conteos no coinciden con el manifest.
 */
export function buildTestgenKagglePackage(input: TestgenPackageInput): TestgenKagglePackage {
  const manifest = input.manifest
  if (manifest.gate?.ready !== true) {
    throw new Error('Gate B no está listo: no se empaqueta el dataset para entrenar')
  }
  if (!Array.isArray(manifest.audit) || manifest.audit.length > 0) {
    throw new Error(`La auditoría tiene incidencias: ${(manifest.audit ?? []).join(', ') || 'sin datos'}`)
  }

  const train = countPackageExamples(input.train, 'train.jsonl')
  const valid = countPackageExamples(input.valid, 'valid.jsonl')
  const test = input.test === undefined ? (manifest.report?.test ?? 0) : countPackageExamples(input.test, 'test.jsonl')

  const report = manifest.report ?? {}
  if (report.train !== undefined && report.train !== train) {
    throw new Error(`train.jsonl tiene ${train} ejemplos y el manifest declara ${report.train}`)
  }
  if (report.valid !== undefined && report.valid !== valid) {
    throw new Error(`valid.jsonl tiene ${valid} ejemplos y el manifest declara ${report.valid}`)
  }
  if (input.test !== undefined && report.test !== undefined && report.test !== test) {
    throw new Error(`test.jsonl tiene ${test} ejemplos y el manifest declara ${report.test}`)
  }
  const declaredExamples = report.examples
  if (declaredExamples !== undefined && declaredExamples !== train + valid + test) {
    throw new Error(
      `El manifest declara ${declaredExamples} ejemplos y los splits suman ${train + valid + test}`,
    )
  }

  const earlyStopping = earlyStoppingFrom(manifest)
  const generatedAt = input.generatedAt ?? new Date().toISOString()
  const hashes = {
    train: sha256(input.train),
    valid: sha256(input.valid),
    test: input.test === undefined ? null : sha256(input.test),
  }
  const summary: TestgenPackageSummary = {
    train,
    valid,
    test,
    groups: report.groups ?? null,
    groupsBySplit: report.groupsBySplit ?? null,
    hashes,
    earlyStopping,
  }

  const datasetManifest: Record<string, unknown> = {
    kind: KAGGLE_PACKAGE_KIND,
    version: KAGGLE_PACKAGE_VERSION,
    generatedAt,
    task: 'test-generation',
    format: 'chat',
    baseModel: TESTGEN_BASE_MODEL,
    notebook: KAGGLE_NOTEBOOK,
    splits: {
      train,
      valid,
      test,
      groups: summary.groups,
      groupsBySplit: summary.groupsBySplit,
    },
    hashes: {
      algorithm: 'sha256',
      train: hashes.train,
      valid: hashes.valid,
      test: hashes.test,
    },
    gate: manifest.gate,
    baseline: manifest.baseline ?? null,
    earlyStopping,
    privacy: {
      private: true,
      scrubbed: true,
      publicUploadForbidden: true,
      containsTestSplit: false,
      testReserved: true,
    },
    note: 'test.jsonl no se incluye: queda reservado para la evaluación de la Fase 4.',
  }

  return {
    files: [
      { name: 'README.md', content: readmeFor(summary, generatedAt) },
      { name: 'train.jsonl', content: input.train },
      { name: 'valid.jsonl', content: input.valid },
      {
        name: 'dataset-manifest.json',
        content: `${JSON.stringify(datasetManifest, null, 2)}\n`,
      },
    ],
    manifest: datasetManifest,
    summary,
  }
}
