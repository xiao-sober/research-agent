# Research Agent

Research Agent 是一个面向个人使用的 Windows 桌面研究工具。可原词搜索、阅读网页、用 DeepSeek Flash 研究问题，也支持导入本地文档、全文检索和带引用的问答。

**当前发布候选 v0.4.0-rc.16** 支持一万字符的智能研究和文档问答、展开编辑、长问题逐项取证，以及多文件导入进度。 [产品说明](docs/product.md) · [验证记录](docs/windows-development.md#v040-rc16-长问题和附件进度)

## 安装与使用

1. 双击 Windows x64 安装程序 `Research Agent Setup 0.4.0-rc.16.exe`。安装向导默认安装到当前用户，并创建桌面和开始菜单快捷方式。本地执行 `pnpm dist:win` 后，安装包和 SHA-256 校验文件会生成在 `release/0.4.0-rc.16/`。 [构建与复测](docs/windows-development.md#构建和复测)
2. 左侧栏底部打开「设置」，可以切换外观或配置 DeepSeek API Key。
3. 在同一个输入框输入关键词、粘贴网页链接或提出研究问题，按 Enter 提交。左下角显示识别的类型，点击可改。显示结果后输入框留在底部。Ctrl+L 聚焦输入，Shift+Enter 换行。
4. 研究结果可展开「研究过程」查看实际查询与补搜缺口。回答逐段出现，生成结束后点击引用跳到快照中的原文。搜索结果按上游顺序展示。
5. 把 TXT、Markdown、PDF、PNG、JPEG 或 WebP 拖到输入框，或用「添加文件」选择。文件导入后可以提问，也可以输入「在文档里搜 关键词」做本地全文检索。问答引用可回到文件、页码和高亮行段。
6. 在文档库按页查看 PDF 或图片。需要 OCR 时点击「识别本页」并确认发送。
7. 网页研究和文档问答完成后，可以在底部直接追问。重开应用后从「历史记录」选择原对话继续。Ctrl+K 可按问题或快照地址查找，展开问题可查看此前的回答和引用。点击「新建任务」开始独立对话。

## 产品范围

| 入口 | 行为 | 可核对的结果 |
| --- | --- | --- |
| 直接搜索 · 已实现 | 将符合接口长度的原始查询发送给 DeepSeek Search，由程序展示上游结果 | 实际查询、上游顺序、标题、链接、摘要、空结果和具体错误 |
| 网页阅读 · 已实现 | 点击结果或粘贴网页 URL，调用 DeepSeek Fetch | Markdown 正文、网页链接、抓取时间和本地快照 |
| 智能研究 · 已实现 | Flash 拆解问题、挑选网页抓取并按原文缺口补搜 | 搜索与读取记录、带出处的回答、原文片段和待核实问题 |
| 文档阅读 · 已实现 | 导入 TXT、Markdown、PDF、PNG、JPEG 与 WebP，按需使用云 OCR | 本地全文检索、文档页码与原文行段、识别失败或截断状态、带引用的问答 |

深度研究沿用智能研究入口，首版交付前根据质量评测决定是否开放更高预算。其他搜索引擎、动态网页读取、Office 文件和图片语义理解按真实样本缺口推进。

## 产品原则

- **搜索覆盖**保留原始查询，按问题扩展语言、别名、时间和来源类型。原文抓取失败时保留对应结果和失败状态。
- **答案准确**重要结论关联到已读取的证据版本，点引用可到网页快照原段或对应文档页。区分原文、搜索摘要、观点与推断。
- **搜索直接**直接搜索流程绕过模型。保留上游实际返回的内容和顺序，智能研究避免主题层面的应用内二次筛选、说教和重复确认。遇到服务拒绝、站点限制或索引缺口时显示具体状态，用户仍可查看已取得的资料。
- **运行透明**应用、历史、证据及文档索引保存在本机。Search、Fetch、Flash 和云 OCR 需要联网。导入和本地解析在本机执行，提交文档问答会将选取的文本发送给 Flash，使用云 OCR 会上传所选图片或页面。

## 开发入口

当前采用 Electron、React、TypeScript、Vite、SQLite FTS5 和 electron-builder NSIS。PDF.js 及 Windows x64 Canvas 运行时随应用一起打包。本机程序调用 DeepSeek Flash 与独立 Search、Fetch、OCR 接口。首次开发安装使用 Node `22.23.2`、pnpm `9.15.9`。

```powershell
pnpm install --frozen-lockfile
pnpm dev
pnpm lint
pnpm typecheck
pnpm test
pnpm test:e2e
pnpm dist:win
```

`pnpm dev` 构建并打开 Electron。`pnpm test:e2e` 使用已构建的应用与固定响应。`pnpm dist:win` 在 `release/<版本>/` 生成 Windows x64 NSIS 安装包、SHA-256 和可直接测试的 `win-unpacked/`。安装版和开发版的工作区分别位于 `%APPDATA%\Research Agent` 和 `%APPDATA%\Research Agent Dev`。 [本机验证命令](docs/windows-development.md#构建和复测)

| 路径 | 内容 |
| --- | --- |
| [AGENTS.md](AGENTS.md) | 仓库约定、模块边界、开发和验证规则 |
| [产品定义](docs/product.md) | 首版范围、交互、运行模式和可验收行为 |
| [技术架构](docs/architecture.md) | 进程、数据流、证据存储、任务状态和权限边界 |
| [DeepSeek 接入](docs/deepseek-api.md) | 已核对的接口契约、错误、OCR 生命周期及费用 |
| [检索与质量评测](docs/retrieval-quality.md) | 查询策略、召回、引用、验收集和演进条件 |
| [第四阶段评测](docs/stage4-evaluation.md) | 固定评测、真实 API 对照结果和发布验收 |
| [高难度全功能评测](docs/extended-evaluation.md) | 54 项本机实测、证据与答案核对、文档与离线恢复 |
| [高难度问题修复](docs/quality-optimization.md) | RC.5 修复、固定集对照和安装包 |
| [Windows 开发与打包](docs/windows-development.md) | 本机实测、工具选择和安装验收 |
| [开发路线](docs/roadmap.md) | 开工顺序、里程碑和退出条件 |
| [评测证据索引](docs/evidence/README.md) | 历史基线、逐题结果和安装记录 |

`src/` 存放源码，`tests/` 存放可重复运行的测试与样本，`scripts/` 存放构建和打包入口。具体目录职责见 [技术架构](docs/architecture.md#目录职责)。
