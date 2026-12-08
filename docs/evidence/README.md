# 评测证据索引

这里保存公开或合成样本的最终逐题观测及关键验收记录。汇总数据见对应评测文档，运行中的日志和截图存放在 `test-results/`。不同版本按当时的验收口径记录。

| 验收 | 记录 |
| --- | --- |
| 第四阶段基线、RC.3、安装矩阵 | [基线](stage4/baseline/observations.json) · [RC.3](stage4/rc3/observations.json) · [本机安装](stage4/local-install/install-matrix.log) |
| 24 题召回复测 | [逐题](stage4/recall-accepted/observations.json) |
| 54 项扩展验证和专项修复 | [RC.4](extended/rc4/observations.json) · [RC.5](extended/rc5/observations.json) · [PDF 专项](extended/rc5-pdf/observations.json) |
| 超时恢复 | [RC.12 受控故障](timeout-recovery-rc12/live-results.json) |
| 同对话真实 API 验收 | [RC.13 用量和引用](conversation-rc13/live/live-results.json) |

构建与复测命令见 [Windows 开发与打包](../windows-development.md#构建和复测)。
