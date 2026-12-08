import { lookup } from 'node:dns/promises'
import { addAbortListener } from 'node:events'
import { get } from 'node:https'
import type { IncomingMessage } from 'node:http'
import { BlockList, isIP } from 'node:net'
import { localFiles } from '../documents/file-loader'
import { AppError } from '../providers/deepseek/client'
import { webUrl } from '../shared/contracts'

const maxBytes = 16 * 1024 * 1024
const blocked = new BlockList()
const nonPublicIpv4 = [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16],
  ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15],
  ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4],
] as const
for (const [address, bits] of nonPublicIpv4) blocked.addSubnet(address, bits)

export function isPdfLink(value: string) {
  const url = webUrl(value)
  return url?.protocol === 'https:' && /\.pdf$/i.test(url.pathname)
}

function unavailable(message: string): never { throw new AppError({ code: 'unavailable', message }) }

export function pdfTarget(value: string, base?: string) {
  const url = webUrl(value, base)
  if (!url || url.protocol !== 'https:' || url.port || !url.hostname.includes('.') ||
    isIP(url.hostname.replace(/^\[|\]$/g, ''))) unavailable('仅支持公开 HTTPS PDF 链接。')
  return url
}

export function publicPdfAddress(addresses: { address: string; family: number }[]) {
  return addresses.find(({ address, family }) => family === 4 && !blocked.check(address))?.address
}

async function response(url: URL, signal: AbortSignal) {
  signal.throwIfAborted()
  const addresses = await new Promise<{ address: string; family: number }[]>((resolve, reject) => {
    const abort = addAbortListener(signal, () => reject(signal.reason))
    void lookup(url.hostname, { family: 4, all: true }).then(resolve, reject).finally(() => abort[Symbol.dispose]())
  })
  const address = publicPdfAddress(addresses)
  if (!address) unavailable('PDF 服务器未解析到可用的公网地址。')
  signal.throwIfAborted()
  return new Promise<IncomingMessage>((resolve, reject) => {
    // Pin the DNS result for this connection while keeping the real hostname for TLS verification.
    get(url, { signal, agent: false, family: 4, lookup: (_host, _options, callback) => callback(null, address, 4),
      headers: { Accept: 'application/pdf, application/octet-stream;q=0.8' } }, resolve).once('error', reject)
  })
}

async function download(url: URL, signal: AbortSignal) {
  for (let hops = 0; hops <= 3; hops += 1) {
    const incoming = await response(url, signal)
    const status = incoming.statusCode!
    if ([301, 302, 303, 307, 308].includes(status) && incoming.headers.location) {
      incoming.destroy()
      url = pdfTarget(incoming.headers.location, url.href)
      continue
    }
    const mime = incoming.headers['content-type']?.split(';')[0].trim().toLowerCase()
    if (status !== 200 || (mime !== 'application/pdf' && mime !== 'application/octet-stream')) {
      incoming.destroy()
      unavailable('未从原站取得公开 PDF 文件。')
    }
    const parts: Buffer[] = []
    let size = 0
    for await (const chunk of incoming as AsyncIterable<Buffer>) {
      size += chunk.length
      if (size > maxBytes) unavailable('公开 PDF 超过网页阅读的 16 MiB 上限，可下载后导入文档库。')
      parts.push(chunk)
    }
    const bytes = Buffer.concat(parts, size)
    if (!bytes.subarray(0, 1024).includes('%PDF-')) unavailable('原站响应的内容无法识别为 PDF。')
    return bytes
  }
  unavailable('原站重定向次数过多。')
}

export async function readPublicPdf(value: string, signal: AbortSignal) {
  const url = pdfTarget(value)
  const deadline = AbortSignal.timeout(60_000)
  const operation = AbortSignal.any([signal, deadline])
  let bytes: Buffer
  try {
    bytes = await download(url, operation)
  } catch (error) {
    if (signal.aborted) throw new AppError({ code: 'cancelled', message: '已停止读取 PDF。' })
    if (deadline.aborted) throw new AppError({ code: 'timeout', message: '从原站下载 PDF 超时，请重试。' })
    if (error instanceof AppError) throw error
    unavailable('连接 PDF 原站失败。可打开原网页查看。')
  }
  const pages = await localFiles.extractPdfBytes(bytes, signal)
  const content = pages.map((page, index) => page ? `## 第 ${index + 1} 页\n\n${page}` : '').filter(Boolean).join('\n\n')
  if (!content) unavailable('PDF 没有可提取文字。可下载后导入并对扫描页做 OCR。')
  return { title: url.pathname.split('/').at(-1) || url.hostname, content }
}
