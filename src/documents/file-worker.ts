import { parentPort, workerData } from 'node:worker_threads'
import { readFile } from 'node:fs/promises'
import { dirname, join, sep } from 'node:path'
import { createCanvas, loadImage } from '@napi-rs/canvas'
import { getDocument, type PDFDocumentProxy, type PDFPageProxy } from 'pdfjs-dist/legacy/build/pdf.mjs'

type TextItem = Extract<Awaited<ReturnType<PDFPageProxy['getTextContent']>>['items'][number], { str: string }>

const pdfAssets = dirname(require.resolve('pdfjs-dist/package.json'))
const assetDirectory = (name: string) => join(pdfAssets, name).replaceAll(sep, '/') + '/'
const maxPdfPages = 1000
const maxExtractedCharacters = 8_000_000
const maxImagePixels = 40_000_000

type Job = { source: string | Uint8Array; kind: 'extract' } |
  { source: string; kind: 'image' } | { source: string; kind: 'raster'; page: number }

function lines(items: TextItem[]) {
  const values: string[] = []
  let line = ''
  let last: TextItem | undefined
  for (const item of items) {
    if (last && (last.hasEOL || Math.abs(item.transform[5] - last.transform[5]) > 2)) {
      values.push(line.trimEnd())
      line = ''
    }
    if (line && last && !/\s$/.test(line) && !/^\s/.test(item.str) && item.transform[4] > last.transform[4] + last.width + 1.2) {
      line += ' '
    }
    line += item.str
    last = item
  }
  if (line.trim()) values.push(line.trimEnd())
  return values.join('\n').trim()
}

async function extract(pdf: PDFDocumentProxy) {
  if (pdf.numPages > maxPdfPages) throw new Error('page-limit')
  let characters = 0
  const pages: string[] = []
  for (let number = 1; number <= pdf.numPages; number += 1) {
    const page = await pdf.getPage(number)
    const content = await page.getTextContent()
    const text = lines(content.items.filter((item): item is TextItem => 'str' in item))
    characters += text.length
    if (characters > maxExtractedCharacters) throw new Error('text-limit')
    pages.push(text)
    page.cleanup()
    parentPort?.postMessage({ progress: number })
  }
  return pages
}

async function run(job: Job) {
  const data = typeof job.source === 'string' ? new Uint8Array(await readFile(job.source)) : job.source
  if (job.kind === 'image') {
    const image = await loadImage(Buffer.from(data))
    if (image.width * image.height > maxImagePixels) throw new Error('image-limit')
    return true
  }
  const loader = getDocument({ data, useWorkerFetch: false,
    cMapUrl: assetDirectory('cmaps'), cMapPacked: true,
    standardFontDataUrl: assetDirectory('standard_fonts'),
    iccUrl: assetDirectory('iccs'), wasmUrl: assetDirectory('wasm'), verbosity: 0 })
  try {
    const pdf = await loader.promise
    if (job.kind === 'extract') return await extract(pdf)
    if (!('page' in job)) throw new Error('missing page')
    const page = await pdf.getPage(job.page)
    const original = page.getViewport({ scale: 1 })
    const viewport = page.getViewport({ scale: Math.min(3, 2000 / Math.max(original.width, original.height)) })
    const canvas = createCanvas(Math.max(1, Math.ceil(viewport.width)), Math.max(1, Math.ceil(viewport.height)))
    await page.render({ canvas: canvas as unknown as HTMLCanvasElement,
      canvasContext: canvas.getContext('2d') as unknown as CanvasRenderingContext2D, viewport, annotationMode: 0 }).promise
    return canvas.toBuffer('image/png')
  } finally {
    await loader.destroy()
  }
}

void run(workerData as Job).then(
  (data) => parentPort?.postMessage({ ok: true, data }),
  (error: unknown) => {
    const code = error instanceof Error && error.name === 'PasswordException' ? 'password' : error instanceof Error ? error.message : 'unknown'
    const message = code === 'password' ? '此 PDF 需要打开密码，请导入已解锁的副本。'
      : code === 'page-limit' ? '此 PDF 超过 1,000 页，请拆分后导入。'
      : code === 'text-limit' ? '此 PDF 提取的文字过多，请拆分后导入。'
      : code === 'image-limit' ? '图像尺寸过大，请缩小后导入。'
      : '无法解析该文件或页面，请检查文件格式与内容。'
    parentPort?.postMessage({ ok: false, message })
  },
)
