# v0.4.0-rc.4 高难度全功能评测

2026 年 12 月 7 日在本机 Windows 运行。被测程序从 v0.4.0-rc.4 的 NSIS 安装包解出，按打包版启动，使用独立的临时数据目录。同一 Windows 账户已配置的凭据以加密形式载入临时目录。公开查询使用真实 DeepSeek Search、Fetch 和 Flash，OCR 只发送测试程序生成的合成扫描页和图片。本轮使用现有安装包，原来的 24 题留作回归基线。

## 题目与口径

| 编号 | 覆盖范围 |
| --- | --- |
| A01–A02 | 空工作区、未配置提示、密码输入框、API Key 校验和保存 |
| S01–S12 | 原词和上游顺序、中日英检索、精确词和站点日期操作符、128 个 Unicode 码点边界、空结果、鉴权错误、限流、超时、断网、取消和同类重复提交 |
| W01–W07 | 长标准原文、指定语言和章节、规范说明、公开 PDF 链接、失效和非法 URL、缓存、强制刷新、外部浏览器入口 |
| R01–R10 | HTTP 规范、数据库版本、日文和英文原文、Unicode、无障碍规则推导、地震科普、NASA 调查、虚构前提核实、停止研究 |
| D01–D06 | TXT、Markdown、混合 PDF、PNG、JPEG、WebP；UTF-16 中文长文、同内容去重、坏文件与正常文件混导、中文短词、全文定位、作用域、PDF 翻页、图像预览 |
| O01–O07 | 取消上传授权、选页真实 OCR、索引回写、截断版本、历史引用、上传中断 |
| Q01–Q07 | 修订版覆盖草稿、跨文档计算、跨 OCR 页问答、单文档范围、无证据零模型请求、文档内伪指令、引用高亮、取消 |
| H01–H03 | 运行中退出、重启显示已中断、离线打开四类历史及快照、窄窗口键盘操作 |

- 直搜分开计原词、上游排序和前 10 条指定来源命中。研究按预标注 URL 分开数查到、读到、引到，忽略锚点、查询参数、协议、`www.` 和结尾斜杠。直接读取可以取得证据，仍按实际 Search 结果判断搜索命中。
- 引用定位检查网页快照及文档版本的真实行段。人工另核预设要点是否回答正确、引用是否给出足以支持结论的原文。遗漏与错误分别记载。同一答案里的多个落点不按多个事实累计。
- 耗时为任务操作开始到结果核验结束的墙钟时间。p50、p95 用最近秩。请求计尝试和 HTTP 2xx，Flash Token 取应用记录，OCR 页数取真实回执。
- 401、429、504、空结果、主动取消、断线、OCR 截断与上传中断使用可复现的测试传输。离线重启在同一评测配置里拦截 DeepSeek 网络请求。浏览器入口检查应用交给系统的 URL。真实 API 结果与这些定向模拟分别记载。

固定题目见[网页题与预设要点](../tests/evals/extended-cases.ts)、[文档样本](../tests/fixtures/extended-documents.ts)和[执行脚本](../tests/evals/extended-live.ts)。网页事实核对以 RFC Editor、SQLite、PostgreSQL、Python、Unicode Consortium、W3C、USGS 和 NASA 的原始资料为准，对应 URL 已写入题目表。

## 实测结果

54 项均执行并记录。44 项有程序断言，通过 41 项，失分为 S03、S05 和 W04。9 条研究题及跨文件计算题 Q01 另做人工核对。Q01 答对北库 380 kg、南库 235 kg、合计 615 kg、核准阈值 620 kg 和暂不放行，并同时引到旧账本中的重量依据与修订表中的核准值。

| 指标 | v0.4.0-rc.4 |
| --- | ---: |
| 原词发送与上游顺序均一致 | 5/5 |
| 直搜 Recall@10 | 3/5 |
| 研究搜到、读到、最终引用预标注来源 | 12/17、17/17、15/17 |
| 研究预设要点答对且有原文支持 | 24/29 |
| 网页引用可定位 | 51/51 |
| 文档问答采样引用可定位 | 11/11 |
| 选页及图片真实 OCR | 4/4 页 |
| 离线重启后打开历史入口 | 4/4 类 |
| 直搜 p50 / p95 | 0.41 / 0.72 秒 |
| 研究 p50 / p95 | 40.19 / 75.12 秒 |
| 真实 OCR p50 / p95 | 2.26 / 2.62 秒 |

9 条研究均取得带引用的回答。应用将 6 条标为完成，3 条标为部分完成。6 条触发了缺口补搜。全部八份合成文件导入，另有三个文件分别被识别为重复、损坏及暂不支持。取消 OCR 授权时零上传。模拟识别截断后，新文本进入索引，旧引用仍指向识别时的版本。重启离线检查浏览了直搜、网页、研究和文档问答历史，另核对了「已停止」「上次运行中断」及 PDF 第 2 页的历史 OCR 引用。

| 研究题 | 要点 | 核对结论 |
| --- | ---: | --- |
| R01 RFC 条件请求 | 3/3 | 弱比较命中，GET 304、PUT 412，忽略时间条件 |
| R02 SQLite 外键 | 2/3 | 事务内开关和延迟插入答对，RESTRICT 时机答反 |
| R03 PostgreSQL 与 SQLite 唯一约束 | 0/3 | 两个 PostgreSQL 默认值答对，未答完包含 SQLite 的三个默认值，遗漏指定写法的实际插入结果与 SQLite 原文 |
| R04 日文时区文档与 PEP | 3/3 | 两个偏移、gap 和 tzdata 均有依据，规划阶段触发输出上限 |
| R05 Unicode 规范化 | 4/4 | 区分规范等价与兼容等价，正确给出默认值和展示用文本的影响 |
| R06 WCAG 目标尺寸 | 3/4 | 22 和 26 像素案例及行内例外答对，尺寸对照缺 AA 与 AAA 级别，规划阶段触发输出上限 |
| R07 USGS 震级与烈度 | 3/3 | 区分 32 倍能量、10 倍振幅及随地点变化的烈度 |
| R08 NASA 调查 | 4/4 | 两页均通过直读取到，准确区分简报和调查对最终去向的措辞 |
| R09 虚构 PEP 核实 | 2/2 | 查对了虚构前提和 fold 的有效值，另添一条错误的全局最高编号 |

真实计分请求按 Search、Fetch、Flash、OCR 排列为 46、35、68、4 次，HTTP 2xx 为 46、25、68、4 次。Flash 回执合计 384,353 输入 Token、25,146 输出 Token。初始化和补跑的额外真实请求另记 33 次。延迟和用量按新题单独记分。

首次窗口在 R09 执行期间关闭，原因未确定。前 29 项使用首次观测，剩余部分使用同一打包程序从新评测配置补跑。另一次离线重启检查误把最后一行当成 OCR 编号行。真实引用覆盖三行，编号在第二行。更正断言后复查了历史版本提示和编号高亮。 [逐题观测](evidence/extended/rc4/observations.json)

独立回归同时通过 lint、TypeScript 类型检查、27 项单元及集成测试、3 项打包版端到端测试。

## 已复现的重点缺口

- **R02 的异常规则答反。** SQLite 文档已搜到并选出含有 RESTRICT 条款的段落 E5、E6，最终却只引用 PRAGMA 页面，回答为等到 COMMIT 才检查。本机内存库复现了三步，事务内切换外键开关仍为关闭，延迟外键先子后父能提交，而删除仍被引用的父记录在执行 DELETE 时立即报错。 [SQLite Foreign Key Support §4.3](https://www.sqlite.org/foreignkeys.html#fk_actions) · [快照与段落检查](evidence/extended/rc4/source-diagnostic.json)
- **R03 的版本和 SQLite 证据未用全。** 搜索结果未命中 PostgreSQL 14、15 指定页，直读取到两页并引用。SQLite 的 Search 快照含 NULL 比较段落，后续 Fetch 只返回 601 字符且缺该段，最后遗漏了 SQLite 的默认结果。PostgreSQL 15 的引用已包含默认规则及变更写法，答案仍未得出两条 NULL 的插入结果。用本机 SQLite 实际插入两条 NULL，最终两条均在表中。 [PostgreSQL 14 Constraints](https://www.postgresql.org/docs/14/ddl-constraints.html#DDL-CONSTRAINTS-UNIQUE-CONSTRAINTS) · [PostgreSQL 15 Constraints](https://www.postgresql.org/docs/15/ddl-constraints.html#DDL-CONSTRAINTS-UNIQUE-CONSTRAINTS) · [SQLite CREATE TABLE](https://www.sqlite.org/lang_createtable.html#unique_constraints)
- **NASA 资料发现与读取。** S03 返回了 NASA 的其他 PDF，指定任务简介未命中。S05 带日期过滤的原词搜索返回零条。W04 的公开报告 PDF 由真实 Fetch 返回 HTTP 404，应用准确显示正文未取得。
- **R09 把当前片段的结尾当成整个索引的结尾。** PEP 999999 无依据，fold 只支持 0 和 1，这两个要点均回答正确。引用片段停在 755，官方数值索引还列有 756 等更高编号。 [PEP 数值索引](https://peps.python.org/numerical/) · [PEP 495](https://peps.python.org/pep-0495/)

## 本机复现

```powershell
$env:RESEARCH_AGENT_LIVE = '1'
pnpm exec tsx tests/evals/extended-live.ts '<打包版 Research Agent.exe 路径>' 'test-results/extended/本次运行'
Remove-Item Env:RESEARCH_AGENT_LIVE
```

执行脚本核对版本和打包状态，逐题写入观测，包含端点、时间、状态及公开来源。日志省略授权头、密钥、模型私有推理和上传内容。执行完成后清理临时工作区。
