import { copyFileSync, existsSync, mkdirSync, statSync } from 'node:fs'
import { dirname, resolve } from 'node:path'

const candidates = [
  resolve('node_modules/pdfjs-dist/legacy/build/pdf.worker.min.mjs'),
  resolve('node_modules/pdfjs-dist/build/pdf.worker.min.mjs'),
]

const source = candidates.find((file) => existsSync(file))
const target = resolve('public/pdf.worker.min.mjs')

if (!source) {
  console.warn('[copy-pdf-worker] pdf.worker.min.mjs not found in node_modules/pdfjs-dist')
  process.exit(0)
}

if (existsSync(target) && statSync(target).size === statSync(source).size) {
  process.exit(0)
}

mkdirSync(dirname(target), { recursive: true })
copyFileSync(source, target)
console.log(`[copy-pdf-worker] Copied ${source} -> ${target}`)
