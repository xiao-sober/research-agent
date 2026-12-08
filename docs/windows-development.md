# Windows 开发与打包

## 本机预研记录

记录日期为 2026 年 12 月 7 日，容量和版本为本次读数。

| 项目 | 实测 |
| --- | --- |
| 工作区 | `G:\Research Agent`，路径含空格。检查开始时为空，尚无 Git 仓库 |
| 操作系统 | Windows 11 家庭中文版，x64，版本 `10.0.22000`。Build 22000 对应 21H2 |
| CPU 与内存 | AMD Ryzen 7 6800H，8 核 16 线程，物理内存 16 GiB |
| GPU | AMD Radeon 核显与 NVIDIA GeForce RTX 3050 Laptop GPU |
| 磁盘可用空间 | `G:` 约 269 GiB，`C:` 约 46 GiB |
| 已有工具 | PowerShell 7.6.9、Node.js 22.23.2（`win32/x64`）、pnpm 9.15.9、npm 10.9.8、Corepack 0.34.6、Git 2.46.0.windows.1、ripgrep 15.2.0 |
| SQLite 探测 | 本机 Node 的 `node:sqlite` 报告 SQLite 3.51.3。内存库中，英文词项与中文三字查询命中，中文双字 trigram 未命中，参数化字面查询命中 |
| DeepSeek 公共网络 | 匿名 `GET https://api.deepseek.com/models` 返回 HTTP 401，验证了当前网络可达 |

该机器适合实现首版。Flash 与 OCR 使用云 API，本机负责解析、索引、任务编排与界面，显卡不作为运行依赖。先按低并发抓取和单 OCR 批次运行，在大 PDF 上测峰值内存及界面响应后再调整。工作区和构建产物可留在 `G:`，避免将测试文件散落在系统盘，安装版用户数据按 Electron 约定存放。

本机 Windows 11 Home 21H2 已于 2023 年 10 月 10 日结束维护。当前环境用于第一轮本机兼容性验证，发布基线使用仍受 Microsoft 支持的 Windows 11 x64，并在实际目标版本上测试。 [Microsoft Windows 11 Home 21H2 生命周期](https://learn.microsoft.com/en-us/lifecycle/announcements/windows-11-21h2-end-of-servicing)

## 开发约定

- 单一 Electron 工程，前端用 React、TypeScript、Vite，开发依赖采用现有 pnpm。版本以 `.node-version`、`package.json` 和 pnpm 锁文件为准。Electron 自带的 Node 与操作系统安装的 Node 是两个运行时。
- 开发版和打包版均使用 `node:sqlite`，端到端测试验证 `DatabaseSync`、FTS5、`trigram`、文件数据库读写及历史复开。 [Node.js SQLite 文档](https://nodejs.org/api/sqlite.html) · [Electron 原生模块](https://www.electronjs.org/docs/latest/tutorial/using-native-node-modules)
- 安装版使用 `app.getPath('userData')` 派生项目目录，单独保存数据、缓存与加密凭据。开发及测试各用独立目录。读写使用明确编码和系统路径 API，实测工作区带空格、导入文件名带中文及 Windows 长路径处理。
- 开发使用 `pnpm dev`、`pnpm lint`、`pnpm typecheck`、`pnpm test`、`pnpm test:e2e` 与 `pnpm dist:win`。桌面端构建使用 Electron 45.6.1，安装包使用 electron-builder 26.18.0。 [Electron app 路径](https://www.electronjs.org/docs/latest/api/app)

## 安装包设计

electron-builder 构建 Windows x64 NSIS 安装包，路径为 `release/<版本>/Research Agent Setup <版本>.exe`。安装包内带 Electron、Node 运行时和应用依赖，用户机器可以直接安装和启动。`packaging/windows/` 随实现存放图标和实际需要的构建资源。

安装向导默认安装到当前用户，并允许选择安装位置。创建桌面和开始菜单快捷方式。可用 `oneClick: false`、`perMachine: false`、`selectPerMachineByDefault: false`、`allowToChangeInstallationDirectory: true` 表达该选择，实际行为由安装实测确认。直接搜网页需配置用户自己的 Key，并检查联网和账号状态。 [electron-builder NSIS 配置](https://www.electron.build/docs/nsis/) · [NSIS 安装范围选项](https://www.electron.build/docs/api/app-builder-lib.interface.nsisoptions/)

进程及数据库初始化失败要显示具体原因。版本迭代保持 `appId` 和用户数据路径稳定，安装目录与运行数据分开，升级与重新安装应能读取之前的历史。个人预览包记录实际签名状态，有外部分发需求时再确定代码签名和发布流程。 [electron-builder Windows 代码签名](https://www.electron.build/v26/docs/features/code-signing/code-signing-win/)

## 构建和复测

下列命令从项目根目录运行。普通测试使用合成数据和固定服务响应，打包端到端测试通过隔离的工作区启动 `win-unpacked`。

```powershell
pnpm install --frozen-lockfile
pnpm lint
pnpm typecheck
pnpm test
pnpm dist:win
$version = (Get-Content -Raw -LiteralPath 'package.json' | ConvertFrom-Json).version
$exe = (Resolve-Path -LiteralPath "release/$version/win-unpacked/Research Agent.exe").Path
$env:RESEARCH_AGENT_E2E_EXE = $exe
pnpm test:e2e --output test-results/packaged
Remove-Item Env:RESEARCH_AGENT_E2E_EXE
pnpm eval:conversation $exe $version test-results/launch --check-launch
```

需要明示运行真实 API 时，使用已经配置 DeepSeek Key 的本机安装版作为加密凭据来源。评测启动隔离配置，使用公开网页和合成 PDF，验收后清理临时配置。

```powershell
$env:RESEARCH_AGENT_LIVE = '1'
pnpm eval:conversation $exe $version test-results/conversation-live
Remove-Item Env:RESEARCH_AGENT_LIVE
```

日常运行结果留在 `test-results/`，纳入对照报告的材料留在 [评测证据索引](evidence/README.md)。发布目录按 `package.json` 版本命名，同目录存放可执行程序、安装包和校验值。

## 安装验收单

| 检查 | 通过条件 |
| --- | --- |
| 干净环境 | 以普通用户在隔离 Windows 环境安装。该环境无需预装 Node、pnpm 或 Python |
| 快捷方式 | 从桌面、开始菜单分别双击启动，同一用户数据目录中的历史一致 |
| 脱离源码 | 安装后移动或移除测试机上的源码副本，仍可正常启动及运行本地功能 |
| 路径与文件 | 从实机含空格路径构建，安装路径含空格。拖入中文文件名的 PDF，重开后能读引用页 |
| Key 与离线 | 首次录入 Key，重开后保留加密配置。无效 Key、断网有分明的状态，历史与已解析资料仍可查看 |
| 打包运行时 | 安装版数据库创建、FTS5 索引、迁移、文件预览及卸载回装通过。升级保留数据，卸载行为如实记录 |
| 状态与可用性 | 检查正常／窄窗口、Windows DPI 缩放、键盘焦点、大文档处理及任务取消，实际截图留存供审阅 |

### v0.1.0 本机实测记录

2026 年 12 月 7 日在 Windows 11 Home x64 Build 22000 实测。当时的安装程序为 `Research Agent Setup 0.1.0.exe`，大小 121,934,649 字节，签名状态 `NotSigned`。SHA-256 为 `6EB250F6C47012E7429699AF6B3B9E50D2AE9F349A1EAE45F39F1FC7A3DAE4E5`。

- 当前用户以普通权限安装、卸载及回装通过。桌面与开始菜单快捷方式均指向 `%LOCALAPPDATA%\Programs\Research Agent\Research Agent.exe`，从桌面快捷方式启动了安装版窗口。
- 在安装版设置内录入实际 Key 后，从界面提交 `"SQLite FTS5" lang:en`，DeepSeek Search 返回 20 条结果。点击第一条后，真实 Fetch 保存了 SQLite FTS5 页面正文，SQLite 快照记录 156,471 字符。关闭应用后从开始菜单启动新的进程，分别从历史恢复原词、20 条结果与标有「本地快照」的原文。测试执行一次成功 Search 和一次成功 Fetch。 [SQLite FTS5 页面](https://www.sqlite.org/fts5.html)
- 禁用在线请求的安装版 E2E 使用独立临时配置目录。验证 API Key 加密保存、原词和上游顺序、读取正文、关闭进程后回看搜索和快照，并在 Electron 内创建 FTS5 trigram 测试表。
- `pnpm lint`、`pnpm typecheck`、`pnpm test`（14 个用例）和 `pnpm dist:win` 均通过。查看了正常桌面和紧凑窗口实测截图。独立 Windows 环境与高 DPI 安装矩阵待发布验收。

### v0.2.0 本机实测记录

2026 年 12 月 7 日在同一台 Windows 11 Home x64 Build 22000 上完成覆盖安装和验收。当时的安装程序为 `Research Agent Setup 0.2.0.exe`，121,945,059 字节，签名状态 `NotSigned`。SHA-256 为 `AD2B67902F04DF0082B5EF540CEA2CCE6C4D666A1A897D23626699477BD47556`。首次打开后数据库迁移到版本 2，原有加密 Key、搜索历史与正文快照均保留。

- 最终安装版用真实 API 对照两份官方文档。Flash 先读取 SQLite FTS5 原文，再为 PostgreSQL `pg_trgm` 的 LIKE 模式发起缺口补搜。本次执行 2 次 Search、2 次 Fetch、5 次 Flash，获得两个可定位引用，状态为「研究完成」。Flash 返回用量为 16,609 输入和 864 输出 Token。 [SQLite FTS5](https://www.sqlite.org/fts5.html) · [PostgreSQL pg_trgm](https://www.postgresql.org/docs/current/pgtrgm.html)
- 点击 PostgreSQL 引用，应用滚动到该次保存的原文快照第 162 行并高亮。关闭安装版、启动新进程后，从研究历史再次打开回答与同一引用，显示「本地快照」。
- 另一条较宽泛的真实任务保留了未被官方原文直接证实的短模式情形，状态为「部分完成」。实测发现整理回合曾把问题之外的细节写入待核实事项；修订后，同一道范围明确的问题在最终安装版完成。
- 最终执行 lint、类型检查、19 项单元与集成测试、2 项安装版端到端测试和 NSIS 构建。独立 Windows 环境和高 DPI 安装矩阵沿用发布阶段验收。

### v0.3.0 本机实测记录

2026 年 12 月 7 日在 Windows 11 Home x64 Build 22000 上覆盖安装。当时的安装程序为 `Research Agent Setup 0.3.0.exe`，138,902,958 字节，签名状态 `NotSigned`。SHA-256 为 `F1A13FB861C45C9FCCAB942A985FF0BD40EE56A065EE6312934C3CF68CF4E91E`。

- 验收文件包含带中文文件名的真实 TXT、Markdown、两页混合 PDF 和 PNG。自动化将验收文件路径提供给导入入口，安装版读取和索引实际文件。PDF 第 1 页直接提取文字，第 2 页在本机渲染为扫描页原图。
- 普通识别模式对该扫描页返回空文本。切换为富布局识别后，用真实 DeepSeek OCR 识别 PDF 第 2 页和独立 PNG，各返回 1 页，正确复现预设编号。PDF 文字页没有 OCR 请求。服务回执和识别文本保存在本机。
- 本机真实验收通过中文双字词「风荷」查到 TXT 原文，并检索已识别的 PDF 第 2 页。Flash 以四份文档为范围，回答了五个中英混排的编号问题，五个引用均绑定到实际文件、页码和原文行段。最终版复测使用保存的 OCR 文本，没有重复发送页面。Flash 返回 459 输入和 166 输出 Token。
- 关闭应用并启动新进程，关闭该测试实例的网络访问后，从历史回看文档问答并打开 PDF 第 2 页的高亮引用。离线检索仍能命中 OCR 文本。升级后前两阶段的搜索、网页快照和研究记录保留。
- lint、类型检查、23 项单元与集成测试、3 项安装版端到端测试及 NSIS 构建均通过。窗口截图包含完整宽度、紧凑窗口和实际断网回看。独立 Windows 环境和高 DPI 继续按发布安装矩阵验收。

### v0.4.0-rc.3 本机安装验收

2026 年 12 月 7 日按本轮要求改用本机 Windows 11 家庭中文版 x64 Build 22000。退出 QEMU 后，卸载本机旧版、暂存原工作区，执行全新安装、覆盖升级和卸载回装。桌面与开始菜单启动通过，原工作区已恢复并在候选版重新打开。安装包为未签名的候选版，完整校验值、用量和实测结果见报告。 [第四阶段评测与发布验收](stage4-evaluation.md#本机安装结果)

### v0.4.0-rc.8 工作台升级

2026 年 12 月 7 日在同一台 Windows 11 x64 Build 22000 上从 RC.7 覆盖安装。NSIS 安装退出码为 0，桌面快捷方式打开了新版窗口，开始菜单快捷方式指向同一安装目录。核对了安装后可执行文件、ASAR、新图标，以及安装前后的历史、文档记录和加密密钥配置。安装包未签名，SHA-256 为 `31116E01676783EA589E3398F24D17C7D79FE680B8880BBB0D461F85FDB12E5C`。

lint、类型检查、32 项单元与集成测试和 4 项打包端到端测试通过。端到端使用固定 API 响应和实际验收文件，覆盖原词搜索、网页与文档引用、OCR、75 条历史的搜索与滚动加载、主题及重启恢复。检查了桌面浅色、暗色设置和窄窗口引用截图。

### v0.4.0-rc.9 流式回答和窗口控件

2026 年 12 月 7 日在同一台 Windows 11 x64 Build 22000 上从 RC.8 覆盖安装。桌面快捷方式启动新版，保留历史、文档和加密密钥配置。独立配置的安装版窗口通过最小化、最大化、恢复和关闭检查，三个标题栏目标的 Windows 命中结果分别为最小化、最大化和关闭。未签名安装包的 SHA-256 为 `D3E367B7EB9AA56A4B9D8A9170D9F9364D70DCCF6B48534A6FDB964884EE2D82`。

35 项单元与集成测试、4 项打包端到端测试、lint 和类型检查通过。端到端在冻结后续流数据时看到了两条链路的部分正文，验证停止后未把临时回答写入历史，以及完成后引用能定位和在重启后回看。任务下拉菜单实测键盘选择和外侧退出，设置、历史搜索、OCR 确认实测外侧关闭。

真实 Flash 验收中，合成文档问答用 213 输入、70 输出 Token，首段约 0.52 秒出现，观察到 3 次正文更新，1 个引用通过定位检查。网页研究实测首段约 11.64 秒出现，观察到 12 次正文更新，3 个引用通过定位检查，任务使用 4 次搜索、1 次正文读取和 5 次 Flash，其中写作使用流式响应。另一个指定链接的样例未取得原文，应用保留任务记录并显示证据不足。

### v0.4.0-rc.10 带链接的研究和组件复用

2026 年 12 月 7 日从 RC.9 覆盖安装，桌面快捷方式打开新版窗口。核对了安装版可执行文件、ASAR、原有历史、文档和加密密钥配置。未签名安装包的 SHA-256 为 `13A298E0BFEDD8D1FD49FC27E3237BD59E7F2955FACC9F5DC270159D9039C3CF`。

lint、类型检查、37 项单元与集成测试及 4 项打包端到端测试通过。公开文档固定响应覆盖规划提前结束、给定链接读取失败、后续搜索、候选查重和引用定位。额外用旧版结构的历史记录验证了零工具原因的显示。检查了研究过程键盘展开和文档标签键盘切换，以及快照、流式回答、OCR 和重启回看。

### v0.4.0-rc.11 慢网页与任务选择

2026 年 12 月 8 日从 RC.10 覆盖安装，桌面快捷方式打开新版窗口。核对了安装版 ASAR、原有历史、文档和加密密钥配置。未签名安装包的 SHA-256 为 `7C8A2004F9C92B83F20F30C819AF89B80911D48C8DA029D340ACF1F13752BF02`。

lint、类型检查、40 项单元与集成测试和 4 项打包端到端测试通过。固定响应测试覆盖 HTTP 504 后重试、同页索引正文回退、保留汇总时间和成功引用。额外延迟 16.5 秒返回的网页正文在一次抓取内完成，并通过引用定位检查。自动研究状态下，任务类型按钮从 155 缩到 111 CSS 像素，展开菜单从 172 缩到 144 CSS 像素。

### v0.4.0-rc.12 超时恢复

2026 年 12 月 8 日在本机 Windows 11 x64 Build 22000 从 RC.11 覆盖安装。安装程序退出码为 0，桌面快捷方式打开了响应正常的新版窗口，开始菜单快捷方式指向新版程序。安装后的 EXE 和 ASAR 与实测版本一致，原工作区记录和加密 Key 配置通过升级前后核对。当时未签名的安装包 SHA-256 为 `04C73605613D00E0CD3950CF47CB2843DAF106BBA6D64FD77EB01F36F7A9B9A8`。

- 用隔离配置注入直搜与直读的首次 HTTP 504，随后真实 Search 返回 20 条原词结果，真实 Fetch 取得 SQLite FTS5 原文。含重试耗时分别为 1.11 秒和 12.45 秒。为公开测试 PDF 注入 Fetch 504 后，从原站下载并在本机提取第 1 页，耗时 5.62 秒。
- 真实 OCR 识别合成混合 PDF 的扫描页，匹配预设文本，计费 1 页。真实 Flash 依据 OCR 快照及 Markdown 生成文档回答，2 个引用均能定位，返回 297 输入和 64 输出 Token。
- 注入第二轮规划 HTTP 504，使用真实 Fetch 已读原文进入 Flash 写作。将真实 SSE 分三批、间隔 23.5 秒交付，48.59 秒后完成并通过 1 个引用定位检查。写作请求返回 1,007 输入和 217 输出 Token。
- 另以全程真实请求执行同一 SQLite 文档查证，完成「规划、读原文、再规划、写作」，重启后恢复了同一答案与引用。用时 5.69 秒（含测试实例启动），真实调用 1 次 Fetch、3 次 Flash，返回 4,138 输入和 439 输出 Token。
- lint、类型检查、构建、45 项单元与集成测试、4 项打包端到端测试均通过。超时回归覆盖保活注释、持续生成为空闲计时续期、达到总时限、手动取消及规划超时后的证据回退。 [受控超时验收](evidence/timeout-recovery-rc12/live-results.json)

### v0.4.0-rc.13 同一对话续聊

在本机 Windows x64 Build 22000 用独立配置验收打包程序。网页研究通过首问、省略主语的追问、重启后再次追问三步，三轮共读取原文一次，引用可回到同一个快照。文档端验证同范围续问、移除文件后限制上下文、重启恢复最新一轮的文件范围，以及旧引用定位。服务调用使用固定响应，导入使用实际本地文本文件。

lint、类型检查、构建、47 项单元与集成测试和 6 项打包端到端测试通过。隔离的 v3 数据库样本通过迁移、对话分组、分页和快照作用域检查。当时未签名 NSIS 安装包的 SHA-256 为 `E5BADA5F802B2D341EB5A2E9873DE4A3CB7C42F0F5E29940FC3843624A0E842F`。

2026 年 12 月 8 日用同一发布候选、独立配置和真实 DeepSeek API 复测。网页研究和文档问答各完成首问、代词追问和重启后续问。网页以 SQLite FTS5 文档验证子串匹配、两个字符的全文查询和默认大小写行为，三轮复用同一个原文快照，耗时 5.74、7.75、5.74 秒。合成 PDF 含两个相似部署，文档问答在追问时继续指向 CEDAR，顺利返回复核组和交接点，三个引用均跳到第 2 页，耗时 0.88、0.38、0.90 秒。 [SQLite FTS5 官方文档](https://www.sqlite.org/fts5.html#the_trigram_tokenizer)

六轮结果中 7 个引用通过定位核对，每轮均从界面点击并查看对应原文。验收脚本首次将多行网页高亮当成单个元素，修正测试断言后单独重跑了网页链路。验收通过的六轮共计 1 次真实 Fetch、12 次 Flash，返回 16,790 输入和 2,551 输出 Token。当时本机安装版为 RC.12。 [真实复测记录](evidence/conversation-rc13/live/live-results.json)

### v0.4.0-rc.14 项目整理和拖拽导入

Windows x64 NSIS 安装包按版本输出，SHA-256 为 `031574D58494D8CF1E0FEE0906409435E5B566ACEEBBCB4CCB4647E9AB47790E`。本机用隔离配置验证启动、实际文件拖放和全文检索，lint、类型检查、47 项单元与集成测试、7 项打包端到端测试通过。真实 API 验收记录对应 RC.13，RC.14 的接口验收使用固定响应。本机安装版为 RC.12。

### v0.4.0-rc.15 带链接的补搜

本机用隔离配置验收打包程序。输入以「搜索」开头，含参考链接和寻找同类网站的要求，自动进入智能研究。固定服务响应模拟 Flash 在读完给定链接后结束规划。应用发出 1 次补查，取得另一份可引用的原文，界面显示 1 次搜索和 2 次正文请求，点击引用定位到原段。

lint、类型检查、54 项单元与集成测试和 8 项打包端到端测试通过。新增回归覆盖仅搜过参考站、已有候选待读、已搜索并读过其他来源，以及明确限制来源的输入。Windows x64 NSIS 安装包 SHA-256 为 `6A5A6DDFCFBB3FC7CF558090CDFE0E28241C3AA8A2596D0672C0BE6E3A539167`，签名状态为 `NotSigned`。

2026 年 12 月 8 日在本机从 RC.12 覆盖安装到 RC.15。安装后从桌面快捷方式启动，窗口正常响应，开始菜单快捷方式指向新版。升级前备份了工作区，升级后核对数据库从版本 3 迁移到版本 4，已有历史、网页快照、文档、OCR 结果和加密 Key 配置均保留。

### v0.4.0-rc.16 长问题和附件进度

本机以独立配置和固定服务响应验收打包程序。10,001 字符的文档问题显示长度错误，10,000 字符的多文件问题正常生成两项带引用的结论。重启后从历史展开完整输入，再追问末尾事项，引用可定位到对应文档原段。另以集成用例验证网页研究首轮及写作使用完整问题，后续规划保留首尾与查证点，并发送符合长度要求的 Search 查询。

批量导入回归覆盖两份成功文件和一个格式失败，四个进度事件按顺序送达，失败文件单独显示。检查了 690 像素宽的展开编辑界面。lint、类型检查、57 项单元与集成测试及 9 项打包端到端测试通过。Windows x64 NSIS 安装包 SHA-256 为 `C0E0AACEBF3BB7F8AAB5B7AA14CBB6CBAB324DD9AB7A90A17C8A2DB7BD1B12DD`，签名状态为 `NotSigned`。

2026 年 12 月 8 日在本机 Windows 11 x64 Build 22000 从 RC.15 覆盖安装到 RC.16。桌面快捷方式成功启动新版，开始菜单快捷方式指向同一程序。安装后的 EXE 和 ASAR 与已测构建一致。升级前已备份工作区。升级前后 SQLite 均为版本 4，历史、网页快照、文档、OCR 结果及加密 API Key 配置通过一致性核对。
