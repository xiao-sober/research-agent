# 高难度评测问题修复 · v0.4.0-rc.5

本轮针对 v0.4.0-rc.4 的证据遗漏、例外规则答反、片段范围误读以及公开 PDF 网页读取缺口。沿用原来的 54 项判据，另加一项公开 PDF 从原站读取的专项检查。 [RC.4 原始评测](extended-evaluation.md)

## 实现

- 点名资料按标题和原站检索，优先带上用户所问版本、语言对应的路径。搜索候选与最终读到的指定原文分别计分。
- 汇总优先保留与各查证目标匹配的原段，同一 URL 的多次读取保留各自独有的证据，不同官方版本可分别引用。按实际片段去重，快照和行号仍按原版本定位。
- Flash 规划回合提高输出上限。最终回答使用原有一次汇总调用，打开低强度思考，逐项核对具体条款和例外。可按引用给出的规则与已知数值做推导；极值、总数等全局判断需要覆盖完整范围的证据。格式有误或输出截断时，可在剩余额度内重试一次。
- 用户直接打开公开 HTTPS PDF 时，若 Fetch 未取得正文，尝试从校验后的公网 IPv4 地址下载，再用内置 PDF.js 提取文字层并按页保存。单个文件至多 16 MiB。这个入口沿用网页缓存，扫描 PDF 可以导入文档库后按页 OCR。 [Search 与 Fetch 契约](https://api-docs.deepseek.com/guides/search/) · [Flash 思考模式](https://api-docs.deepseek.com/guides/thinking_mode/)

## 验证方式

在本机 Windows 从 `win-unpacked` 启动打包程序。真实 API 调用使用公开问题与评测生成的文件，故障项目继续使用可复现的测试传输。评测使用应用独立配置，包含研究第八题后的计划重启、运行中退出和离线重开。W08 在模拟 Fetch 404 后，通过真实 RFC Editor 网络连接读取 PDF 并复开保存的快照。

```powershell
$env:RESEARCH_AGENT_LIVE = '1'
$env:RESEARCH_AGENT_EVAL_VERSION = '0.4.0-rc.5'
$env:RESEARCH_AGENT_EVAL_PDF_PUBLIC_CHECK = '1'
pnpm exec tsx tests/evals/extended-live.ts '<打包后的 Research Agent.exe>' 'test-results/extended/rc5'
Remove-Item Env:RESEARCH_AGENT_LIVE, Env:RESEARCH_AGENT_EVAL_VERSION, Env:RESEARCH_AGENT_EVAL_PDF_PUBLIC_CHECK
```

## 本机实测

| 同一套 54 项中的指标 | RC.4 | RC.5 |
| --- | ---: | ---: |
| 直搜 Recall@10 | 3/5 | 3/5 |
| 搜到指定来源 | 12/17 | 13/17 |
| 读到指定来源 | 17/17 | 16/17 |
| 最终引用指定来源 | 15/17 | 16/17 |
| 人工核对要点正确且有证据 | 24/29 | 28/29 |
| 可定位网页引用 | 51/51 | 64/64 |
| 可定位的采样文档引用 | 11/11 | 10/10 |
| 应用标为完成的研究 | 6/9 | 8/9 |
| 研究耗时 p50 / p95 | 40.19 / 75.12 秒 | 42.19 / 57.65 秒 |
| Search / Fetch / Flash / OCR 尝试 | 46 / 35 / 68 / 4 | 43 / 31 / 65 / 4 |
| Flash 输入 / 输出 Token | 384,353 / 25,146 | 335,829 / 45,487 |

R02 正确应用 SQLite 的 RESTRICT 例外并引用外键正文。R03 找齐三个版本或库的证据，答出默认行为和 PostgreSQL 15 的可选规则。R04 搜到并引用指定日文版，R06 用准确规则完成 22 和 26 像素的计算并补齐 AA、AAA，采用 W3C 官方纯文本入口，严格 URL 分组未计入指定规范页。R09 给出 fold 的有效值并报告索引中未查到指定编号，省略了上一版错误的全局最高编号。R08 读到两份指定来源并答出原因、日期和调查范围，仍漏写磅力秒与牛顿秒的明确单位。R05 的规范化结果正确，文字中的“圈形加数字”应理解为兼容类别标记跟随数字 1，现代字符分解结果是数字 1。 [逐题原始记录](evidence/extended/rc5/observations.json)

44 项自动断言通过 41 项。S03、S05 仍是 NASA 的直搜索引缺口，智能研究用直读取到这两份资料。W04 的 NASA 原站 PDF 返回 403。专项中的 RFC 9110 PDF 到下载限时后未完成，RFC 9000 PDF 实际从原站取回并本机提取约 37.8 万字符，在 5.05 秒内验证了提取与缓存复用。4 页真实 OCR、跨文档修订计算及 4 类历史的离线复开通过。 [PDF 专项记录](evidence/extended/rc5-pdf/observations.json)

通过 lint、TypeScript 类型检查、28 项单元及集成测试和 3 项打包版端到端测试。

## Windows 安装包

Windows x64 NSIS 安装包使用通过评测的同一份 ASAR，打包前后哈希一致。安装包为预览版，签名状态为 `NotSigned`。评测验证打包程序在本机启动和复开，未执行覆盖安装。 [历史评测证据](evidence/README.md)
