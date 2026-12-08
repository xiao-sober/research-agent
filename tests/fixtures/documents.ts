import { createCanvas } from '@napi-rs/canvas'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

export const names = {
  txt: '01 班次纪要.txt', md: '02 采购备忘.md', pdf: '03 混合巡检报告.pdf', image: '04 灯塔标签.png',
}
export const scanCode = 'RIVER-7428'
export const imageCode = 'LAMP-5804'
export const pdfCode = 'ATLAS-4102'
export const txtCode = 'NOVA-9183'
export const mdCode = 'MOON-7754'

function card(title: string, code: string) {
  const canvas = createCanvas(1260, 700)
  const context = canvas.getContext('2d')
  context.fillStyle = '#ffffff'
  context.fillRect(0, 0, 1260, 700)
  context.fillStyle = '#111111'
  context.font = 'bold 62px Arial'
  context.fillText(title, 105, 190)
  context.font = '50px Arial'
  context.fillText(`Verification code: ${code}`, 105, 315)
  context.font = '34px Arial'
  context.fillText('Public demonstration document', 105, 478)
  return canvas
}

function pdf() {
  const jpeg = card('River inspection', scanCode).toBuffer('image/jpeg', 94)
  const stream = (body: Buffer, extra = '') => Buffer.concat([
    Buffer.from(`<< /Length ${body.length} ${extra} >>\nstream\n`), body, Buffer.from('\nendstream'),
  ])
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 720 440] /Resources << /Font << /F1 5 0 R >> >> /Contents 6 0 R >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 720 440] /Resources << /XObject << /Scan 7 0 R >> >> /Contents 8 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    stream(Buffer.from(`BT /F1 28 Tf 54 370 Td (Local inspection report) Tj 0 -58 Td (Manifest code: ${pdfCode}) Tj ET`)),
    stream(jpeg, '/Type /XObject /Subtype /Image /Width 1260 /Height 700 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode'),
    stream(Buffer.from('q 690 0 0 383 15 28 cm /Scan Do Q')),
  ]
  const output = [Buffer.from('%PDF-1.4\n%\xfe\xfe\xfe\xfe\n', 'latin1')]
  const offsets = [0]
  let size = output[0].length
  for (const [index, object] of objects.entries()) {
    offsets.push(size)
    const encoded = Buffer.concat([Buffer.from(`${index + 1} 0 obj\n`), Buffer.from(object), Buffer.from('\nendobj\n')])
    output.push(encoded)
    size += encoded.length
  }
  output.push(Buffer.from(`xref\n0 ${offsets.length}\n0000000000 65535 f \n${offsets.slice(1).map((offset) => `${String(offset).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Root 1 0 R /Size ${offsets.length} >>\nstartxref\n${size}\n%%EOF\n`))
  return Buffer.concat(output)
}

export function writeDocumentFixtures(directory: string) {
  mkdirSync(directory, { recursive: true })
  const paths = Object.fromEntries(Object.entries(names).map(([kind, name]) => [kind, join(directory, name)])) as Record<keyof typeof names, string>
  writeFileSync(paths.txt, `班次纪要\n\n夜巡批次的记录号是 ${txtCode}。\n复核人员已记录风荷设备的读数。\n`, 'utf8')
  writeFileSync(paths.md, `# 采购备忘\n\n采购流水编号为 **${mdCode}**。\n\n- 到货窗口为周四上午。\n`, 'utf8')
  writeFileSync(paths.pdf, pdf())
  writeFileSync(paths.image, card('Lighthouse label', imageCode).toBuffer('image/png'))
  return paths
}
