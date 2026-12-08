import { Worker } from 'node:worker_threads'
import { join } from 'node:path'
import { AppError } from '../providers/deepseek/client'

type WorkerMessage<T> = { progress: number } | { ok: true; data: T } | { ok: false; message: string }

function work<T>(source: string | Uint8Array, kind: 'extract' | 'image' | 'raster', page?: number, signal?: AbortSignal) {
  return new Promise<T>((resolve, reject) => {
    if (signal?.aborted) {
      reject(new AppError({ code: 'cancelled', message: '已停止处理页面。' }))
      return
    }
    const worker = new Worker(join(__dirname, 'document-worker.cjs'), { workerData: { source, kind, page } })
    const idle = setTimeout(() => {
      cleanup()
      reject(new AppError({ code: 'timeout', message: '本机解析长时间没有进展。可尝试拆分后再处理。' }))
    }, 120_000)
    const total = kind === 'extract' ? setTimeout(() => {
      cleanup()
      reject(new AppError({ code: 'timeout', message: 'PDF 解析达到总时限。可拆分文件后再处理。' }))
    }, 300_000) : undefined
    function cleanup() {
      clearTimeout(idle)
      clearTimeout(total)
      signal?.removeEventListener('abort', abort)
      worker.off('message', onMessage)
      void worker.terminate()
    }
    function abort() {
      cleanup()
      reject(new AppError({ code: 'cancelled', message: '已停止处理页面。' }))
    }
    function onMessage(message: WorkerMessage<T>) {
      if ('progress' in message) { idle.refresh(); return }
      cleanup()
      if (message.ok) resolve(message.data)
      else reject(new AppError({ code: 'input', message: message.message }))
    }
    signal?.addEventListener('abort', abort, { once: true })
    worker.on('message', onMessage)
    worker.once('error', () => {
      cleanup()
      reject(new AppError({ code: 'local', message: 'PDF 或图片解析进程未能启动。' }))
    })
    worker.once('exit', () => {
      cleanup()
      reject(new AppError({ code: 'local', message: '文件解析进程在返回结果前退出。' }))
    })
  })
}

export const localFiles = {
  extract: (path: string) => work<string[]>(path, 'extract'),
  extractPdfBytes: (data: Uint8Array, signal: AbortSignal) => work<string[]>(data, 'extract', undefined, signal),
  verifyImage: (path: string) => work<boolean>(path, 'image'),
  raster: (path: string, page: number, signal?: AbortSignal) => work<Uint8Array>(path, 'raster', page, signal),
}
