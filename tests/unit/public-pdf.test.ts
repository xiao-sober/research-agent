import assert from 'node:assert/strict'
import { test } from 'node:test'
import { isPdfLink, pdfTarget, publicPdfAddress } from '../../src/main/public-pdf'

test('public PDF access rejects local addresses and non-HTTPS redirect destinations', () => {
  const origin = 'https://publisher.org/reports/a.pdf'
  assert.equal(isPdfLink(origin + '?edition=2#page=4'), true)
  assert.equal(isPdfLink('http://publisher.org/a.pdf'), false)
  assert.equal(isPdfLink('https://publisher.org/a.pdf/info'), false)
  assert.equal(pdfTarget('../files/a.pdf', origin).href, 'https://publisher.org/files/a.pdf')
  for (const value of ['http://publisher.org/a.pdf', 'https://127.0.0.1/a.pdf', 'https://[::1]/a.pdf',
    'https://publisher.org:444/a.pdf', 'https://user@publisher.org/a.pdf', 'https://localhost/a.pdf']) {
    assert.throws(() => pdfTarget(value))
  }
  const denied = ['0.0.0.0', '10.31.2.3', '100.64.2.3', '127.0.0.1', '169.254.169.254',
    '172.16.0.2', '192.168.0.4', '198.18.0.1', '224.0.0.1'].map((address) => ({ address, family: 4 }))
  assert.equal(publicPdfAddress(denied), undefined)
  assert.equal(publicPdfAddress([...denied, { address: '93.184.216.34', family: 4 }]), '93.184.216.34')
})
