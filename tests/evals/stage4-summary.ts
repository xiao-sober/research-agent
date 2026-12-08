import { readFileSync } from 'node:fs'

type Request = { endpoint: string; status?: number; url?: string }
type Case = {
  id: string
  ms: number
  requests: Request[]
  pass?: boolean
  verbatim?: boolean
  results?: unknown[]
  ranks?: Record<string, number | null>
  recall?: Record<'pooled' | 'evidence' | 'cited', Record<string, number | null>>
  usage?: { inputTokens: number; outputTokens: number; cachedInputTokens?: number }
  ocr?: { pagesBilled?: number }
  answer?: { findings: { citations: { id: string }[] }[] }
  evidence?: { id: string; valid: boolean }[]
  verified?: { supported: boolean }[]
}

function ratio(values: boolean[]) { return `${values.filter(Boolean).length}/${values.length}` }

function percentile(cases: Case[], quantile: number) {
  const times = cases.map(({ ms }) => ms).sort((a, b) => a - b)
  return times.length ? times[Math.ceil(times.length * quantile) - 1] : null
}

function ranked(groups: (Record<string, number | null> | undefined)[], top = Infinity) {
  return ratio(groups.flatMap((group) => Object.values(group ?? {}).map((rank) => rank !== null && rank <= top)))
}

function summarize(path: string) {
  const { version, cases } = JSON.parse(readFileSync(path, 'utf8')) as { version: string; cases: Case[] }
  const group = (prefix: string) => cases.filter(({ id }) => id.startsWith(prefix))
  const search = group('S')
  const research = group('R')
  const document = group('D')
  const requests = cases.flatMap((entry) => entry.requests)
  const endpoints = ['/v1/tools/search', '/v1/tools/fetch', '/chat/completions', '/v1/tools/ocr']
  const tokenTotals = { input: 0, output: 0, cachedResearchInput: 0 }
  for (const { usage } of cases) {
    if (!usage) continue
    tokenTotals.input += usage.inputTokens
    tokenTotals.output += usage.outputTokens
    tokenTotals.cachedResearchInput += usage.cachedInputTokens ?? 0
  }
  const anchors = cases.flatMap(({ answer, evidence }) => (answer?.findings ?? []).flatMap(({ citations }) =>
    citations.map(({ id }) => evidence?.find((item) => item.id === id)?.valid === true)))
  const duplicateFetches = research.map(({ id, requests }) => {
    const urls = requests.filter(({ endpoint, url }) => endpoint === '/v1/tools/fetch' && url).map(({ url }) => url)
    return [id, urls.length - new Set(urls).size] as const
  })

  return { version, cases: cases.length, search: { originalInput: ratio(search.map(({ verbatim }) => !!verbatim)),
    recallAt10: ranked(search.map(({ ranks }) => ranks), 10), recallReturned: ranked(search.map(({ ranks }) => ranks)) },
  research: { firstSearchRecall: ranked(research.map(({ ranks }) => ranks)), pooledRecall: ranked(research.map(({ recall }) => recall?.pooled)),
    fetchedRecall: ranked(research.map(({ recall }) => recall?.evidence)), citedRecall: ranked(research.map(({ recall }) => recall?.cited)),
    duplicateFetches: Object.fromEntries(duplicateFetches) },
  anchors: ratio(anchors), documentFacts: ratio(document.flatMap(({ verified }) => (verified ?? []).map(({ supported }) => supported))),
  milliseconds: Object.fromEntries(['S', 'W', 'R', 'L', 'O', 'D', 'H'].map((prefix) => [prefix, {
    p50: percentile(group(prefix), 0.5), p95: percentile(group(prefix), 0.95),
  }])),
  endpointAttempts: Object.fromEntries(endpoints.map((endpoint) => {
    const subset = requests.filter(({ endpoint: name }) => name === endpoint)
    return [endpoint, { attempts: subset.length, http2xx: subset.filter(({ status }) => status && status >= 200 && status < 300).length }]
  })), tokenTotals, ocrPages: group('O').reduce((sum, { ocr }) => sum + (ocr?.pagesBilled ?? 0), 0),
  rows: cases.map(({ id, ms, requests, pass, answer }) => ({ id, ms, calls: requests.length, pass, findings: answer?.findings.length })) }
}

console.log(JSON.stringify(process.argv.slice(2).map(summarize), null, 2))
