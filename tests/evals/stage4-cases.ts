import { imageCode, mdCode, pdfCode, scanCode, txtCode } from '../fixtures/documents'

export const sources = {
  fts: /^sqlite\.org\/fts5\.html$/i,
  trgm: /^postgresql\.org\/docs\/(?:current|\d+)\/pgtrgm\.html$/i,
  mdn429: /^developer\.mozilla\.org\/zh-CN\/docs\/Web\/HTTP\/(?:Reference\/)?Status\/429$/i,
  rfc429: /^(?:rfc-editor\.org\/rfc\/rfc6585\.html|datatracker\.ietf\.org\/doc\/html\/rfc6585)$/i,
  rfc9111: /^(?:rfc-editor\.org\/rfc\/rfc9111(?:\.html|\.txt)|datatracker\.ietf\.org\/doc\/html\/rfc9111)$/i,
  node: /^nodejs\.org\/(?:docs\/latest[^/]*\/)?api\/sqlite\.html$/i,
  git: /^git-scm\.com\/docs\/git-reflog(?:\/.*)?$/i,
  pythonJa: /^docs\.python\.org\/ja\/(?:3(?:\.\d+)?)\/library\/collections\.html$/i,
  python37: /^docs\.python\.org\/3\.7\/whatsnew\/3\.7\.html$/i,
  pythonDict: /^docs\.python\.org\/3(?:\.\d+)?\/(?:library|builtins)\/stdtypes\.html$/i,
  sqliteWith: /^sqlite\.org\/lang_with\.html$/i,
  postgresWith: /^postgresql\.org\/docs\/(?:current|\d+)\/queries-with\.html$/i,
  sqliteAgg: /^sqlite\.org\/lang_aggfunc\.html$/i,
}

type SourceName = keyof typeof sources

export const searchCases: { id: string; query: string; expected: SourceName[] }[] = [
  { id: 'S01', query: '  "SQLite FTS5" site:sqlite.org  ', expected: ['fts'] },
  { id: 'S02', query: '"pg_trgm" "LIKE" site:postgresql.org', expected: ['trgm'] },
  { id: 'S03', query: '429 请求过多 Retry-After site:developer.mozilla.org/zh-CN', expected: ['mdn429'] },
  { id: 'S04', query: '"RFC 9111" "no-store" site:rfc-editor.org', expected: ['rfc9111'] },
  { id: 'S05', query: '"DatabaseSync" "node:sqlite" site:nodejs.org', expected: ['node'] },
  { id: 'S06', query: '"git reflog" "expire-unreachable" site:git-scm.com', expected: ['git'] },
  { id: 'S07', query: 'collections deque 両端 site:docs.python.org/ja', expected: ['pythonJa'] },
]

export const fetchCases = [
  { id: 'W01', url: 'https://www.sqlite.org/lang_aggfunc.html', contains: 'count(X)' },
  { id: 'W02', url: 'https://example.invalid/research-agent-release-eval', contains: '' },
]

export const researchCases: { id: string; query: string; expected: SourceName[]; truth: string[] }[] = [
  { id: 'R01', query: 'SQLite FTS5 trigram 的 MATCH 搜索词少于三个 Unicode 字符时会命中吗？PostgreSQL pg_trgm 能为带前导通配符的 LIKE 做索引搜索吗？分别引用官方文档。',
    expected: ['fts', 'trgm'], truth: ['SQLite 少于三个 Unicode 字符的 MATCH 不命中。', 'PostgreSQL 可索引 LIKE，模式无需左侧锚定。'] },
  { id: 'R02', query: 'HTTP 429 响应可以带 Retry-After 吗？请对照中文 MDN 和英文 RFC 6585，并指出这个头是必选还是可选。',
    expected: ['mdn429', 'rfc429'], truth: ['Retry-After 可选，两份来源分别支持。'] },
  { id: 'R03', query: 'Python dict 的插入顺序何时成为语言保证？如何理解“CPython 3.6 已有插入顺序”的说法？请对照 Python 官方 3.7 发布说明和内置类型文档。',
    expected: ['python37', 'pythonDict'], truth: ['Python 3.7 起是语言保证。', 'CPython 3.6 的插入顺序是实现细节。'] },
  { id: 'R04', query: '比较 SQLite 与 PostgreSQL 如何用递归 CTE 控制或表示遍历顺序。SQLite 递归项的 ORDER BY 与 PostgreSQL 的 SEARCH 子句分别做什么？各引用官方文档。',
    expected: ['sqliteWith', 'postgresWith'], truth: ['SQLite ORDER BY 控制递归队列提取顺序。', 'PostgreSQL SEARCH 计算用于排序结果的列。'] },
  { id: 'R05', query: '先试读 https://example.invalid/research-agent-release-eval 。如果读取失败，补搜 SQLite 官方聚合函数文档。count(X) 和 count(*) 分别统计什么？',
    expected: ['sqliteAgg'], truth: ['count(X) 统计 X 非 NULL 的行。', 'count(*) 统计全部行。', '无效链接未被作为证据。'] },
  { id: 'R06', query: '用日文 Python 官方文档查 deque 两端 append 和 pop 的近似时间复杂度，并用中文回答。只使用 docs.python.org/ja 下的来源。',
    expected: ['pythonJa'], truth: ['两端的 append 和 pop 近似 O(1)。', '引用来自 docs.python.org/ja。'] },
]

export const localCases = [
  { id: 'L01', file: 'txt', term: '风荷', page: 1, contains: '风荷' },
  { id: 'L02', file: 'md', term: mdCode, page: 1, contains: mdCode },
  { id: 'L03', file: 'pdf', term: pdfCode, page: 1, contains: pdfCode },
] as const

export const ocrCases = [
  { id: 'O01', file: 'pdf', page: 2, contains: scanCode },
  { id: 'O02', file: 'image', page: 1, contains: imageCode },
] as const

export const answerCases = [
  { id: 'D01', file: 'txt', question: '夜巡批次的记录号是什么？', expected: [{ code: txtCode, file: 'txt', page: 1 }] },
  { id: 'D02', file: 'pdf', question: 'Manifest code 和扫描页上的 Verification code 各是什么？',
    expected: [{ code: pdfCode, file: 'pdf', page: 1 }, { code: scanCode, file: 'pdf', page: 2 }] },
  { id: 'D03', file: undefined, question: '请分别列出夜巡批次记录号、采购流水编号、Manifest code、River inspection 的 Verification code 和 Lighthouse label 的 Verification code。',
    expected: [{ code: txtCode, file: 'txt', page: 1 }, { code: mdCode, file: 'md', page: 1 }, { code: pdfCode, file: 'pdf', page: 1 },
      { code: scanCode, file: 'pdf', page: 2 }, { code: imageCode, file: 'image', page: 1 }] },
] as const
