/**
 * Empaqueta el dataset v2 del generador de tests para Kaggle.
 *
 *   npm run pilot:package
 *   npm run pilot:package -- --dry
 *   npm run pilot:package -- --out=data/lora/testgen-v2/kaggle/testgen-v2
 *
 * Solo lee archivos locales de `data/lora/testgen-v2/` y escribe el paquete en
 * `data/lora/testgen-v2/kaggle/` (ignorado por Git). No usa red ni BD. El
 * `test.jsonl` se hashea pero no se copia: queda reservado para la Fase 4.
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'

import {
  buildTestgenKagglePackage,
  type TestgenPackageManifest,
} from '../../app/lib/testgen-package'

const ROOT = 'data/lora/testgen-v2'
const args = process.argv.slice(2)
const dryRun = args.includes('--dry')
const outArg = args.find((arg) => arg.startsWith('--out='))
const outDir = outArg ? outArg.slice('--out='.length) : `${ROOT}/kaggle/testgen-v2`

function read(relative: string): string {
  const absolute = resolve(relative)
  if (!existsSync(absolute)) {
    throw new Error(`No existe ${relative}. Generá el dataset v2 con npm run pilot:dataset:v2.`)
  }
  return readFileSync(absolute, 'utf8')
}

function optional(relative: string): string | undefined {
  const absolute = resolve(relative)
  return existsSync(absolute) ? readFileSync(absolute, 'utf8') : undefined
}

const train = read(`${ROOT}/train.jsonl`)
const valid = read(`${ROOT}/valid.jsonl`)
const test = optional(`${ROOT}/test.jsonl`)
const manifest = JSON.parse(read(`${ROOT}/manifest.json`)) as TestgenPackageManifest

if (test === undefined) {
  console.warn('Aviso: no existe test.jsonl; se empaqueta sin hash del set reservado.')
}

const pkg = buildTestgenKagglePackage({ train, valid, test, manifest })
const { summary } = pkg

console.log(`Paquete Kaggle del generador de tests (${pkg.manifest.kind})`)
console.log(`Ejemplos: ${summary.train} train / ${summary.valid} valid / ${summary.test} test reservado`)
console.log(
  `Grupos: ${summary.groups ?? 'sin dato'} ` +
    `(${summary.groupsBySplit?.train ?? '?'} train / ${summary.groupsBySplit?.valid ?? '?'} valid / ` +
    `${summary.groupsBySplit?.test ?? '?'} test)`,
)
console.log(
  `Early stopping: ${summary.earlyStopping.monitor}, patience=${summary.earlyStopping.patience}, ` +
    `minDelta=${summary.earlyStopping.minDelta}`,
)
console.log(`Hashes: train ${summary.hashes.train.slice(0, 16)}… | valid ${summary.hashes.valid.slice(0, 16)}…`)
console.log(`test.jsonl no se incluye (hash: ${summary.hashes.test ? `${summary.hashes.test.slice(0, 16)}…` : 'no disponible'}).`)
console.log(`Archivos: ${pkg.files.map((file) => file.name).join(', ')}`)

if (dryRun) {
  console.log(`Modo --dry: no se escribió nada. Destino previsto: ${outDir}`)
  process.exit(0)
}

mkdirSync(outDir, { recursive: true })
for (const file of pkg.files) {
  writeFileSync(resolve(outDir, file.name), file.content, 'utf8')
}
console.log(`Escrito en ${outDir}`)
console.log('Subilo a Kaggle como dataset privado y adjuntalo a training/aria-testgen-kaggle.ipynb.')
