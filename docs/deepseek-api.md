# DeepSeek 接入契约

核对日期为 2026 年 12 月 7 日。下列契约来自公开文档。Windows 安装版包含 Flash、多轮网页研究和本地文档 OCR。各版本的真实 API 验收另见 Windows 开发文档。 [Windows 实测记录](windows-development.md)

## 接口与鉴权

应用使用 `https://api.deepseek.com`，四个接口由 `src/providers/deepseek/` 通过同一受控 HTTP 客户端调用。`Authorization: Bearer <DeepSeek API Key>` 只由主进程侧网络适配器附加到 DeepSeek API 请求。根据接口设置 JSON 或 multipart 内容类型。应用通过独立请求持有真实查询、网页快照、OCR 页映射和失败状态。 [DeepSeek 应用 API 发布说明](https://api-docs.deepseek.com/zh-cn/news/news261113/)

| 能力 | 路径 | 当前调用方式 |
| --- | --- | --- |
| Flash | `POST /chat/completions` | `deepseek-flash` 自定义工具调用、结构化回答、取消和实际用量采集 |
| Search | `POST /v1/tools/search` | JSON 查询，获取排名、摘要和候选来源 |
| Fetch | `POST /v1/tools/fetch` | JSON 单 URL，获取标题和 Markdown 正文 |
| OCR | `POST /v1/tools/ocr` | multipart `file` 和 `purpose`，保存逐页识别结果 |

官方价格页目前将 `deepseek-flash` 映射到 DeepSeek-V4.1-Flash-1017。配置保存公开模型名，协议适配在联调时验证。首版以 Chat Completions 处理模型回合，由本机记录并调度独立工具请求。 [Chat Completions](https://api-docs.deepseek.com/zh-cn/api/create-chat-completion/) · [模型与价格](https://api-docs.deepseek.com/zh-cn/quick_start/pricing/) · [联网工具与独立 API](https://api-docs.deepseek.com/zh-cn/guides/web_tools/)

## Search 与 Fetch

- Search 文档给出的 `query` 和可选 `ori_question` 都是 1–128 个 Unicode 字符，`count` 为 1–50。适配器用 Unicode 字符语义验证，合约测试覆盖长中文、代理对和空白。`ori_question` 仅在智能研究中确有助益且长度合约内时发送，默认省略定位 IP 参数。
- Search 支持 `site:`、`-site:`、`lang:`、`after:`、`before:`、引号短语和排除词。直搜保留用户输入。研究模式先检索候选，默认 `need_content: false`，优先对关键结果调用 Fetch。`rerank_score`、`authority` 与可空日期用于排序线索，直搜保留上游顺序。独立 Search 当前返回网页结果，图像搜索留待评估。
- 研究扩展关键词时，原问题在 Search 长度限制内就随 `ori_question` 一并发送。已点名的文档用短标题、原站和已知版本或语言路径查询。获取索引正文时保留同一结果 URL 的快照，研究过程标注索引正文或 Fetch。 [Search 请求与响应](https://api-docs.deepseek.com/zh-cn/api/search/)
- Fetch 接收单个带 host 且无用户信息的 HTTP(S) URL，官方上限为 8192 字符。成功响应包含 `title` 和 Markdown `content`。证据保留本机提交的 URL 与抓取时间，服务端协议未提供最终跳转地址时按未知处理。`403` 保留为上游限制，`404` 记为未取得可用正文，原因可能来自网站策略或内容提取。
- Search 的 HTTP 200 加空 `results` 是有效的空结果。Fetch 正文缺失时以来源线索保留。对两接口的 `408`、`429` 及暂时性 `5xx` 按预算退避重试，尊重提供的 `Retry-After`。无效 Key、余额不足、访问限制分别可见，原请求保持失败状态。官方账户级上限目前为 Search 100 QPS、Fetch 25 QPS，Fetch 同时有站点限速。应用默认采用远低于该上限的并发。 [Search 和 Fetch 指南](https://api-docs.deepseek.com/zh-cn/guides/search/) · [Fetch 定义](https://api-docs.deepseek.com/zh-cn/api/fetch/)
- 直搜与普通网页直读单次最多等 40 秒，在 65 秒总预算内对暂时性错误重试一次。两次共用一份预算。
- 直接打开公开 HTTPS PDF 时，先给 Fetch 25 秒。暂时性失败或未取得正文时，最多用 60 秒连接原站并下载，随后由 PDF.js 在本机提取文字层，按页写入网页快照。原站请求使用校验后的公网地址和 TLS，最多读取 16 MiB。本机 PDF 提取每完成一页刷新 120 秒空闲窗口，总时限为 300 秒。无可提取文字时可通过文档库导入扫描页。 [Mozilla PDF.js](https://mozilla.github.io/pdf.js/)

## Flash 工具调用与流式响应

- 工具参数按项目的运行时 schema 验证。工具回复关联原始 `tool_call_id`。思考模式下携带 `tools` 时，按 DeepSeek 协议从既有 assistant 回合完整回传 `reasoning_content`，即使某轮未实际调用工具。流式回合按 tool call 索引合并增量，参数齐全后才执行工具。
- 规划使用完整响应，单轮限时 45 秒并受剩余检索预算约束。研究过程逐步保存已执行的查询、补搜、阅读和写作阶段。已经读到可引用段落时，后续规划超时会留下该步骤的状态并进入写作。
- 网页研究和文档问答均用 SSE 接收结构化回答。写作有独立的 45 秒空闲窗口和 120 秒总时限。正文、推理增量及终止事件代表有效进展，SSE 保活只保持连接。私有推理增量仅用于计时，引用 ID 与可选引语仍在成稿后核验。 [思考模式与工具调用](https://api-docs.deepseek.com/zh-cn/guides/thinking_mode/) · [Chat Completions](https://api-docs.deepseek.com/zh-cn/api/create-chat-completion/)

## OCR 上传与页码

v0.3.0 将 PDF 的选中物理页在本机渲染为 PNG，独立图片使用其导入的原图。用户确认后，发起一次 `rich_layout_recognition`。返回的第 0 页绑定到该次请求的本地页码，界面和索引用清理位置标记后的文本，原始 OCR 回执保存在本机。识别中断且上游结果未知时保留「远端结果未知」状态，用户可决定是否再次识别。

- `purpose` 使用 `text_recognition` 或 `rich_layout_recognition`。支持范围由官方按文件内容判定。服务文档上限为每请求 100 MiB、1000 页，上传窗口 120 秒、总时长 180 秒。本机对单页或单图请求最多等待 210 秒，为网络往返和响应接收留余量。
- 前导换行符属于保活和 JSON 空白。HTTP 200 时同时检查结果结构和顶层 `error`。保存返回的 `id`、`page_count` 与页面状态。`pages[].index` 从 0 开始，须经批次清单映射回文档的 1 起始页码。`finish_reason: length` 保留可用文本并标为截断。富布局图框来自文本中的位置标记，归一化到 0–1000，应映射到所用页面尺寸，只有真实存在时才展示区域定位。
- 用户取消会停止本机等待，完整接收后的云端 OCR 仍会继续，成功页仍可计费。中断时远端结果未知，就将费用标为待核对。对可能已接收的上传避免静默自动重发。超时需要调整切页时由用户或明确的执行动作发起重试。 [OCR 指南](https://api-docs.deepseek.com/zh-cn/guides/ocr/) · [OCR API 定义](https://api-docs.deepseek.com/zh-cn/api/ocr/)

## 计量与费用

按中文官方文档的公开人民币价格，独立 Search 和 Fetch 各为 ¥5／千次成功且有内容的请求，OCR 为 ¥1.5／千个成功识别页。12 次成功 Search、25 次成功 Fetch、100 个成功 OCR 页的工具费用示例是 ¥0.335。Flash Token 单独计量，适用时考虑缓存命中和峰谷价。价格、账单区和实际账号以服务侧为准，界面把估算、已知用量和结果未知的请求分开显示。 [Search 和 Fetch 计费](https://api-docs.deepseek.com/zh-cn/guides/search/#billing) · [OCR 计费](https://api-docs.deepseek.com/zh-cn/guides/ocr/#%E8%AE%A1%E8%B4%B9) · [Flash 价格](https://api-docs.deepseek.com/zh-cn/quick_start/pricing/)
