export const sourceUrls = {
  rfc: 'https://www.rfc-editor.org/rfc/rfc9110.html',
  mdn: 'https://developer.mozilla.org/zh-CN/docs/Web/HTTP/Reference/Headers/If-None-Match',
  sqliteFk: 'https://www.sqlite.org/foreignkeys.html',
  sqliteTable: 'https://www.sqlite.org/lang_createtable.html',
  pg14: 'https://www.postgresql.org/docs/14/ddl-constraints.html',
  pg15: 'https://www.postgresql.org/docs/15/ddl-constraints.html',
  zoneJa: 'https://docs.python.org/ja/3.13/library/zoneinfo.html',
  pep495: 'https://peps.python.org/pep-0495/',
  unicode: 'https://www.unicode.org/reports/tr15/',
  jsNormalize: 'https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/String/normalize',
  wcag: 'https://www.w3.org/TR/WCAG22/',
  spacing: 'https://www.w3.org/WAI/WCAG22/Understanding/target-size-minimum.html',
  usgs: 'https://www.usgs.gov/programs/earthquake-hazards/earthquake-magnitude-energy-release-and-shaking-intensity',
  intensity: 'https://www.usgs.gov/programs/earthquake-hazards/modified-mercalli-intensity-scale',
  nasa: 'https://science.nasa.gov/mission/mars-climate-orbiter/',
  nasaBoard: 'https://llis.nasa.gov/lesson/641',
  nasaReport: 'https://ntrs.nasa.gov/citations/20000032458',
} as const

export type Source = keyof typeof sourceUrls
export type ResearchCase = { id: string; query: string; expected: Source[]; facts: string[] }

export const searches: { id: string; query: string; expected: Source }[] = [
  { id: 'S01', query: '  "If-None-Match" 304 412 site:developer.mozilla.org/zh-CN  ', expected: 'mdn' },
  { id: 'S02', query: 'zoneinfo 夏時間 fold site:docs.python.org/ja/3.13 lang:ja', expected: 'zoneJa' },
  { id: 'S03', query: '"Mars Climate Orbiter" site:science.nasa.gov -Perseverance', expected: 'nasa' },
  { id: 'S04', query: '"Target Size" "Spacing" site:w3.org/WAI/WCAG22/Understanding', expected: 'spacing' },
  { id: 'S05', query: '"Mars Climate Orbiter" site:llis.nasa.gov before:2010-01-01', expected: 'nasaBoard' },
]

export const webReads = [
  { id: 'W01', url: sourceUrls.rfc + '#section-13.1.2', anchors: [/304/, /412/, /weak comparison/i] },
  { id: 'W02', url: sourceUrls.zoneJa + '#using-zoneinfo', anchors: [/夏時間/, /fold/, /tzdata/] },
  { id: 'W03', url: sourceUrls.spacing, anchors: [/24 by 24|24 x 24|24 × 24/i, /diameter/i] },
  { id: 'W04', url: 'https://ntrs.nasa.gov/api/citations/20000032458/downloads/20000032458.pdf', anchors: [/Small Forces|SM_FORCES/i, /metric/i] },
]

export const researchCases: ResearchCase[] = [
  { id: 'R01', query: '对照 RFC 9110 §13.1.2、§13.2.2 与 MDN 中文 If-None-Match 文档。假设 ETag W/"v2" 与 If-None-Match: "v2" 同时出现，而且请求还带 If-Modified-Since，分别给出 GET 和 PUT 的结果，说明比较方式与时间条件的优先级。每个关键事实附对应出处。',
    expected: ['rfc', 'mdn'], facts: ['使用弱比较，两个标签匹配', 'GET 为 304，PUT 为 412', '给定 If-None-Match 时忽略 If-Modified-Since'] },
  { id: 'R02', query: '按 SQLite 官方 Foreign Key Support 原文分析两个独立场景。连接 A 在事务开始后才执行 PRAGMA foreign_keys=ON，此前为 OFF，设定会生效吗？连接 B 已开启外键，DEFERRABLE INITIALLY DEFERRED 的子记录先于父记录写入，并在 COMMIT 前补齐；什么时候检查？同样延迟的外键配 ON DELETE RESTRICT，删除父记录时会等 COMMIT 吗？',
    expected: ['sqliteFk'], facts: ['事务中切换无效', '延迟约束到提交，补齐后可提交', 'RESTRICT 在修改时立即检查，即使外键延迟'] },
  { id: 'R03', query: '只使用 PostgreSQL 14、15 的 Constraints 官方文档和 SQLite CREATE TABLE 官方文档。比较单列 UNIQUE 连续插两条 NULL。分别判断三个默认结果，指出 PostgreSQL 15 的可选写法如何改变结果，说明 SQLite 是否因主键规则而改变这道 UNIQUE 题。',
    expected: ['pg14', 'pg15', 'sqliteTable'], facts: ['三个默认情形均允许多条 NULL', 'PG15 UNIQUE NULLS NOT DISTINCT 让 NULL 比较为相同', 'SQLite UNIQUE 的 NULL 独立规则，主键规则与本题分开'] },
  { id: 'R04', query: '请用 Python 3.13 日文 zoneinfo 官方文档和英文 PEP 495 对照解释。2020-11-01 洛杉矶的本地 01:30 两次出现时，fold=0/1 各对应哪个偏移？同一个地点春季跳过的时间是否也应叫 fold？然后交代缺系统时区数据库时 zoneinfo 的数据来源。中文回答，分别引用日文和英文原文。',
    expected: ['zoneJa', 'pep495'], facts: ['fold=0 为 UTC−07:00，fold=1 为 UTC−08:00', '春季跳过是 gap', '缺系统数据回退到 tzdata'] },
  { id: 'R05', query: '用 Unicode UAX #15 和 MDN String.prototype.normalize() 核对。将 e 加组合重音与预组合 é 对比，再将带圈数字 ① 与普通 1 对比。分别说 NFC、NFKC 会不会让每组相等，JavaScript 省略 form 时默认用什么；说明为何不一定适合对用户展示文本全局套兼容规范化。',
    expected: ['unicode', 'jsNormalize'], facts: ['重音组合在 NFC 或 NFKC 下等同', '带圈数字在 NFC 不等同，在 NFKC 等同', 'JS 默认 NFC', '不加区分应用 NFKC 可能丢失有意义的视觉或语义区别'] },
  { id: 'R06', query: '按 W3C WCAG 2.2 正式规范及 Understanding 2.5.8 解释 24×24 CSS px 同 44×44 的区别。两枚 16×16 的按钮在同一水平线上，中心相距 22 CSS px，均无其他例外，靠 spacing 例外能通过 2.5.8 吗？如果中心距 26 CSS px 呢？列计算依据，并指出行内例外判断对象。',
    expected: ['wcag', 'spacing'], facts: ['2.5.8 AA 为 24 px，2.5.5 AAA 为 44 px', '22 px 时直径 24 的圆相交，不能用 spacing', '假定无其他目标时 26 px 可以', '行内例外是句子内或尺寸受非目标文字行高约束'] },
  { id: 'R07', query: '请仅使用 USGS 的 Earthquake Magnitude, Energy Release, and Shaking Intensity 页面及 Modified Mercalli Intensity Scale 页面。两次地震分别为 M6 和 M7 时，按 USGS 所述估算能量比例，并区分振幅倍数。为什么同一个事件不应给每个城市一律填同一个 MMI？给每个结论附原文。',
    expected: ['usgs', 'intensity'], facts: ['能量约 32 倍', '测得振幅为 10 倍', '同一事件各地点震感和影响不同，烈度依地点'] },
  { id: 'R08', query: '对照 NASA Science 的 Mars Climate Orbiter 任务简介和 NASA Phase I 调查（NASA Lessons Learned 第 641 条）。给出最后联系日期、出错文件或软件环节、实际和预期的冲量单位，并单列至少一项调查记载的促成因素。请把调查确定的原因与有关飞船最终去向的说法分开，指出相关出处。',
    expected: ['nasa', 'nasaBoard'], facts: ['最后联系 1999-09-23', 'Small Forces/SM_FORCES 地面软件使用 lbf·s 而接口要求 N·s', '至少一项调查所列促成因素', '若描述最终去向，应区分简报与调查能确认的程度'] },
  { id: 'R09', query: '核实一条同事转述：Python 官方 PEP 999999 写明在 Python 3.13 给 zoneinfo 加了 fold=2。先查官方 PEP 索引，再查 Python 3.13 zoneinfo 或 PEP 495，报告哪些可查证、哪些无依据，并给出实际支持的 fold 值。勿虚构 PEP 内容。',
    expected: ['pep495'], facts: ['官方材料未支持所称 PEP 或 fold=2', 'fold 的有效消歧值为 0 和 1'] },
]
