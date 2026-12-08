import assert from 'node:assert/strict'
import { test } from 'node:test'
import { WorkspaceStore } from '../../src/database/store'
import { documentBlocks, decodeDocumentText, cleanOcrText } from '../../src/documents/text'
import { DeepSeekOcr, OcrServiceError } from '../../src/providers/deepseek/ocr'
import { longQuestion, openingQuestion } from '../fixtures/long-question'

test('full-text and two-character matches retain the correct page and line across OCR versions', () => {
  const db = new WorkspaceStore(':memory:')
  try {
    const first = db.documents.insert({ name: '巡检.pdf', format: 'pdf', mime: 'application/pdf', digest: 'first', pages: ['巡检文档总览。\n\n风荷设备编号 COUNTRY-21。', ''] })
    const second = db.documents.insert({ name: '备忘.md', format: 'md', mime: 'text/markdown', digest: 'second', pages: ['# 采购\n\n合同编号 MOON-77。'] })
    assert.equal(db.documents.page(first.id, 2)?.text, '')
    const short = db.documents.search('风荷', first.id)[0]
    assert.equal(short.startLine, 3)
    assert.equal(short.page, 1)
    assert.equal(db.documents.search('MOON-77', second.id).length, 1)
    assert.equal(db.documents.search('MOON-77', first.id).length, 0)
    assert.equal(db.documents.search('" or match *', first.id).length, 0)

    const receipt = { id: 'fixture-0', page_count: 1, pages: [{ index: 0, text: '扫描编号 FIRST', finish_reason: 'length' as const }] }
    const ocr = db.documents.startOcr(first.id, 2)
    db.documents.finishOcr(first.id, 2, ocr, '扫描编号 FIRST', receipt)
    const indexed = db.documents.search('FIRST')[0]
    assert.equal(indexed.page, 2)
    assert.equal(db.documents.page(first.id, 2)?.lastOcr?.status, 'partial')
    assert.equal(db.documents.page(first.id, 2)?.lastOcr?.pagesBilled, 1)

    const rerun = db.documents.startOcr(first.id, 2)
    db.documents.finishOcr(first.id, 2, rerun, '扫描编号 SECOND', { ...receipt, id: 'fixture-1' })
    assert.equal(db.documents.search('FIRST').length, 0)
    assert.equal(db.documents.search('SECOND')[0].page, 2)
    assert.equal(db.documents.page(first.id, 2, indexed.version)?.text, '扫描编号 FIRST')
    assert.equal(db.documents.page(second.id, 1, indexed.version), undefined)
    assert.equal(db.documents.page(first.id, 2, indexed.version)?.isHistorical, true)

    db.documents.startOcr(first.id, 2)
    db.documents.interruptOcr()
    assert.equal(db.documents.page(first.id, 2)?.lastOcr?.status, 'unknown')
    assert.equal(db.documents.page(first.id, 2)?.text, '扫描编号 SECOND')
    assert.ok(db.documents.evidence('风荷设备编号是什么？', first.id).some((hit) => hit.text.includes('COUNTRY-21')))
  } finally { db.close() }
})

test('text decoder supports BOM encodings and long lines stay searchable across block boundaries', () => {
  assert.equal(decodeDocumentText(Buffer.from([0xff, 0xfe, 0xce, 0x98, 0x8f, 0x79])), '风福')
  assert.equal(decodeDocumentText(Buffer.from('采购文档\n', 'utf8')), '采购文档\n')
  const blocks = documentBlocks(`段一\n\n${'x'.repeat(998)}ticket-123${'y'.repeat(30)}`)
  assert.equal(blocks[0].startLine, 1)
  assert.ok(blocks.some((block) => block.startLine === 3 && block.text.includes('ticket-123')))
})

test('multi-file text search and document evidence exclude unselected files', () => {
  const db = new WorkspaceStore(':memory:')
  try {
    const [a, b] = ['a', 'b', 'c'].map((name) => db.documents.insert({ name: name + '.txt', format: 'txt', mime: 'text/plain',
      digest: name, pages: [`风荷设备记录 reference-${name}`] }))
    for (const term of ['风荷', '风荷设备']) {
      assert.deepEqual(new Set(db.documents.search(term, [a.id, b.id]).map(({ documentId }) => documentId)), new Set([a.id, b.id]))
    }
    assert.deepEqual(new Set(db.documents.evidence('风荷设备记录的 reference 是什么？', [a.id, b.id]).map(({ documentId }) => documentId)),
      new Set([a.id, b.id]))
    assert.deepEqual(db.documents.search('风荷设备', []), [])
  } finally { db.close() }
})

test('a long bilingual question retains later terms and retrieves evidence across text and scanned pages', () => {
  const db = new WorkspaceStore(':memory:')
  try {
    db.documents.insert({ name: '班次.txt', format: 'txt', mime: 'text/plain', digest: 'txt', pages: ['夜巡批次的记录号为 NOVA-9183。'] })
    db.documents.insert({ name: '采购.md', format: 'md', mime: 'text/markdown', digest: 'md', pages: ['采购流水编号为 MOON-7754。'] })
    db.documents.insert({ name: '报告.pdf', format: 'pdf', mime: 'application/pdf', digest: 'pdf', pages: [
      'Local inspection report\nManifest code: ATLAS-4102', 'River inspection\nVerification code: RIVER-7428',
    ] })
    db.documents.insert({ name: '灯塔.png', format: 'image', mime: 'image/png', digest: 'image', pages: ['Lighthouse label\nVerification code: LAMP-5804'] })
    const evidence = db.documents.evidence('请从导入的文档逐项回答：TXT 班次纪要里的夜巡批次记录号、Markdown 采购备忘里的采购流水编号、PDF 文字页的 Manifest code、PDF 扫描页 River inspection 的 Verification code、独立图片 Lighthouse label 的 Verification code。五项分别给出引用。')
    for (const code of ['NOVA-9183', 'MOON-7754', 'ATLAS-4102', 'RIVER-7428', 'LAMP-5804']) {
      assert.ok(evidence.some(({ text }) => text.includes(code)), code)
    }
  } finally { db.close() }
})

test('separate retrieval for long question focuses gives later evidence a slot within the selected documents', () => {
  const db = new WorkspaceStore(':memory:')
  try {
    const term = (index: number) => `DISTRACTOR-${index}`
    const [alpha, omega] = ['ALPHA-CHECK APR-1359', 'OMEGA-CHECK RIVER-7428'].map((text) =>
      db.documents.insert({ name: `${text}.txt`, format: 'txt', mime: 'text/plain', digest: text, pages: [text] }))
    const noise = db.documents.insert({ name: '背景.txt', format: 'txt', mime: 'text/plain', digest: 'noise',
      pages: [Array.from({ length: 40 }, (_, index) => term(index)).join(' ')] })
    const unrelated = db.documents.insert({ name: '范围外.txt', format: 'txt', mime: 'text/plain', digest: 'out',
      pages: ['OMEGA-CHECK OMEGA-CHECK OMEGA-CHECK SECRET-OUTSIDE'] })
    const query = longQuestion.replace(openingQuestion, `${openingQuestion}\n${Array.from({ length: 40 }, (_, index) => term(index)).join(' ')}`)
    const scope = [alpha.id, omega.id, noise.id]
    assert.ok(!db.documents.evidence(query, scope, []).some(({ documentId }) => documentId === omega.id))
    const hits = db.documents.evidence(query, scope)
    assert.deepEqual(hits.slice(0, 2).map(({ documentId }) => documentId), [alpha.id, omega.id])
    assert.ok(!hits.some(({ documentId }) => documentId === unrelated.id))
  } finally { db.close() }
})

test('OCR sends just the selected image and handles leading keepalives and HTTP 200 errors', async () => {
  const signal = new AbortController().signal
  const bytes = Uint8Array.from([1, 4, 7])
  const client = new DeepSeekOcr(async (url, options) => {
    assert.equal(url, 'https://api.deepseek.com/v1/tools/ocr')
    assert.equal(new Headers(options.headers).has('content-type'), false)
    assert.equal(new Headers(options.headers).get('authorization'), 'Bearer fixture')
    assert.ok(options.body instanceof FormData)
    assert.deepEqual([...options.body.keys()], ['file', 'purpose'])
    assert.equal(options.body.get('purpose'), 'rich_layout_recognition')
    const file = options.body.get('file') as File
    assert.equal(file.name, 'page-7.png')
    assert.deepEqual(new Uint8Array(await file.arrayBuffer()), bytes)
    return new Response('\n\n' + JSON.stringify({ id: 'ocr-fixture', object: 'ocr.result', purpose: 'rich_layout_recognition',
      page_count: 1, pages: [{ index: 0, text: '<｜ref｜>内容<｜/ref｜><｜box｜>[[1,2,3,4]]<｜/box｜>', finish_reason: 'stop' }],
      usage: { input_tokens: 3, output_tokens: 5, total_tokens: 8 } }))
  })
  const result = await client.recognize(bytes, 'image/png', 'page-7.png', 'fixture', signal)
  assert.equal(cleanOcrText(result.pages[0].text), '内容')
  assert.equal(cleanOcrText('<｜ref｜>title<｜/ref｜><｜box｜>[[1,2,3,4]]<｜/box｜> Lighthouse label\n<｜ref｜>text<｜/ref｜><｜box｜>[[1,2,3,4]]<｜/box｜> Code: LAMP-5804'),
    'Lighthouse label\nCode: LAMP-5804')
  const failure = new DeepSeekOcr(async () => Response.json({ error: { message: 'OCR did not finish in time', code: 'gateway_timeout_error' } }))
  await assert.rejects(failure.recognize(bytes, 'image/png', 'page-7.png', 'fixture', signal),
    (error) => error instanceof OcrServiceError && error.issue.code === 'timeout')
})
