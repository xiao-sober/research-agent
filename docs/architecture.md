# 技术架构

## 本地文档

Windows 文件对话框和输入框拖放共用主进程的导入流程。拖入的 `File` 由 preload 用 `webUtils` 转成磁盘路径，路径留在 preload 与主进程。应用校验格式和大小、按内容哈希保存受管副本。TXT 和 Markdown 在本机解码，PDF 由独立工作线程用 PDF.js 按物理页提取文字和渲染预览。扫描页可按需 OCR，图片可直接查看本地原图。 [Electron webUtils](https://www.electronjs.org/docs/latest/api/web-utils)

SQLite 文档表记录文件、页码、文本版本和每次 OCR 状态。FTS5 trigram 索引只维护当前版本，短词以参数化子串查询补齐。OCR 更新页文本、索引、识别凭据和计费用量在一个事务内提交。问答通过本机检索选择片段，交给 Flash 的内容包含问题和有限文本片段。回答的引用绑定文本版本、页码及 1 起始行段，重新 OCR 后历史引用仍会打开原版本。

统一输入在 Renderer 用本地规则预判任务，提交后调用既有的 IPC。文档检索与问答可携带一组本机文档 ID，主进程核对每份文档，SQLite 在选取证据前限定文件范围。单文件 ID 沿用原字段，多文件问答在记录 JSON 保存选择，用于复开历史时恢复附件与引用。

历史读取以创建时间、记录类型和 ID 作为稳定游标，每次最多返回 30 项。已有快照、研究记录和文档问答仍由各自的 ID 打开。外观偏好使用现有 SQLite 设置表，系统外观变化由 Electron 主进程通知渲染器，窗口控件也同步换色。侧栏收拢状态保存在本机渲染器偏好中。

## 运行结构

应用由 Electron 主进程、隔离 preload 和 React 渲染器组成。Vite 构建工作台，esbuild 构建主进程、preload 和文档工作线程。主进程组织权限和任务，负责 SQLite 读写。PDF 解析和图像预览运行在文档工作线程。

```mermaid
flowchart LR
    UI[React 工作台] <-->|窄 IPC| Desktop[Electron 主进程]
    Desktop --> Direct[直接搜索与读取]
    Desktop --> Agent[Flash Agent 与工具调度]
    Desktop --> Docs[导入与本地解析]
    Direct --> Providers[DeepSeek 适配器]
    Agent --> Providers
    Docs -->|授权后的扫描页| Providers
    Docs -->|所选文件的必要文本片段| Providers
    Providers --> Cloud[DeepSeek Flash / Search / Fetch / OCR]
    Direct --> Store[证据与任务存储]
    Agent --> Store
    Docs --> Store
    Store --> Local[SQLite FTS5 与本机文件]
```

## 目录职责

```text
Research Agent/
├── README.md
├── AGENTS.md
├── docs/                     # 产品、架构、接口、评测与 Windows 验收
│   └── evidence/             # 保留的历史基线和真实 API 验收证据
├── scripts/                  # esbuild 与版本化 Windows 打包入口
├── src/
│   ├── main/                 # 进程装配、窗口、IPC、文件授权与密钥
│   ├── preload/              # contextBridge 的最小业务接口
│   ├── renderer/             # React 工作台、来源、文档和设置
│   ├── shared/               # 可序列化的 IPC、错误与事件类型
│   ├── agent/                # Flash 调用编排、上下文、预算与任务调度
│   ├── providers/deepseek/    # Flash、Search、Fetch、OCR 的 HTTP 适配
│   ├── evidence/             # 版本、出处、引用生成与校验
│   ├── documents/            # 解码、分段、PDF 和图像工作线程
│   └── database/             # SQLite、对话、文档索引与迁移
├── tests/
│   ├── unit/                 # 纯规则、预算、定位器与解析
│   ├── integration/          # 固定 HTTP fixture、SQLite 和任务执行
│   ├── e2e/                  # Electron 窗口、IPC 和重启验证
│   ├── fixtures/             # 可提交的合成、授权或脱敏样本
│   └── evals/                # 检索与引用评测任务和期望证据
├── packaging/windows/        # Windows 图标和构建资源
├── release/<版本>/            # 安装包、SHA-256 与 win-unpacked
└── test-results/             # 本次测试产生的临时记录
```

`main` 组装领域模块与外部实现。Renderer 通过 `preload` 调用业务方法。网页研究的规划、候选合并和工具调度都在 `agent` 内。文档问答从 `main/document-workspace.ts` 检索所选文件，再调用 Flash 写作。`providers/deepseek` 校验接口响应并统一处理网络错误、计时和取消。

## 任务执行与恢复

Flash 用完整响应规划工具调用，用 SSE 流式撰写结构化答案。主进程核验最终引用后写入 SQLite，正文预览通过 IPC 推送，Renderer 轮询持久化研究进度。研究快照由首读任务关联，引用使用快照 ID 和从 1 开始的 Markdown 行区间。

- 网页研究状态为 `running`、`completed`、`partial`、`failed`、`cancelled` 和 `interrupted`。任务阶段分别记录搜索、补搜、读原文、规划和写作。
- 网页研究工具为 `search_web`、`find_document`、`read_web` 和 `read_public_url`。程序校验工具参数、来源标识和预算。文档问答只从本轮选定的本机文件提取证据。
- 优先读取覆盖关键问题的独立来源。经过当前证据评估后，针对仍未解决的问题补搜。关键问题有证据即可收束；连续两轮没有新增支持或反驳关键问题的有效证据、总预算耗尽或用户停止时，记录原因并保留已有材料。
- 工具调用与模型请求使用 `AbortSignal`。重启时将遗留的网页研究登记为 `interrupted`，尚未返回结果的 OCR 标记为 `unknown`。打开历史可阅读已写入的结果，继续提问时启动新一轮并使用已保存的证据。
- Flash 中间工具回合按协议回传 `reasoning_content`。该字段只存在于运行期间的模型上下文，重启后重建会话。UI 和持久日志使用公开任务事件，不保存模型私有推理。

### 对话续聊

数据库迁移 004 在网页研究和文档问答记录上增加首轮关系。已有单条记录可作为新追问的首轮，原 ID 和引用保持有效。历史按首轮归组并可按任意轮次的提问查找。应用按页读取原始记录，Flash 使用本对话最近四轮的有界问答摘要与少量原文片段。网页引用可定位到本对话前几轮保存的快照，段落 ID 须属于当前轮记录。文档片段和前序问答仅在与当前文档范围一致时继承，引用继续定位到具体页和版本。两条链路沿用现有任务预算和流式输出。

研究和文档问答共享 10,000 字符校验，原始输入完整保存。网页研究首次规划和写作使用完整原问题。较长问题的后续规划使用首尾摘录、已登记的查证点和搜索操作符，实际 Search 查询仍受 128 字符约束。长文档问题优先为各个查证点选取原文，再合并到最多 24 个片段。续聊上下文保留首尾和有界查证点，令长问题末尾的要求可供后续追问使用。写作输出预算随问点数量调整，流式空闲和墙钟时限沿用现有设置。

## 任务、来源与证据

| 实体 | 保存内容 |
| --- | --- |
| 研究及轮次 | 独立记录 ID、首轮 ID、原始问题、状态、查证步骤、用量和时间 |
| 搜索执行与结果 | 实际查询、原始顺序、标题、链接、摘要、可选发布日期和上游评分 |
| 证据版本 | 网页快照保存 URL、标题、Markdown 和抓取时间。文档版本保存物理页、文本和来源（本机提取或 OCR） |
| 可引用片段 | 片段 ID、快照 ID 或文档版本、原文和行区间，文档另存物理页号 |
| 研究回答与引用 | 结论、待查项、对应片段 ID 和可选原句。旧回答保留生成时的证据版本 |
| 文档与页面 | 导入文件 ID、内容哈希、原名、受管副本位置、内部 1 起始页号、文本和 OCR 状态。OCR API 0 起始下标经批次页映射转换 |

运行数据位于 `app.getPath('userData')`。`workspace.sqlite` 保存任务、快照、索引、设置和关联关系，受管文档副本存放在 `documents/`。SQLite 使用外键、参数化查询和版本化迁移。网页和文档原文作为证据存储，接口错误向界面返回经过映射的状态。

## 文档处理

混合 PDF 按页提取文字层。对扫描页调用云 OCR 时，仅发送经确认的那一页。文档检索使用 SQLite FTS5 和短词匹配，问答只传输相关片段。 [Mozilla PDF.js](https://mozilla.github.io/pdf.js/)

## 边界

- 主窗口使用本地应用页面、`contextIsolation` 和 sandbox，关闭 Renderer 的 Node integration。主进程验证 IPC sender 与载荷。API Key 写入后只向界面返回配置状态，使用 `safeStorage` 的 Windows 加密能力。 [Electron 安全建议](https://www.electronjs.org/docs/latest/tutorial/security) · [Electron safeStorage](https://www.electronjs.org/docs/latest/api/safe-storage)
- Markdown 按受限内容渲染，外链由用户动作触发，只接受经过校验的 HTTP(S) 链接。直接读取公开 PDF 时，本机回退使用 HTTPS，核验 DNS 结果与重定向，限制下载大小。
- 导入操作登记任务或资料库范围内的文档 ID，模型通过 ID 使用已经授权的文档。根据文件内容和解析器支持范围验证输入。云 OCR 由应用的显式操作触发。
- 使用普通 Electron 进程边界和启动入口，应用运行时无需本机服务端或额外 Python 进程。安装版与 dev/test 分开使用数据目录，测试用合成样本与独立用户数据。
