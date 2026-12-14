# 里程碑进度

| 里程碑 | 状态 | 交付范围 |
| --- | --- | --- |
| M1 | 待 Antigravity 终审 | 工程基础、治理文档、数据契约、JSON Schema 与防泄密门禁 |
| M2 | 未开始 | 本地零依赖故障注入靶场、Playwright 自动化、ReplayJudge、JSON 存储和基础静态 HTML 看板，完成离线 `demo` 闭环，形成首个安全回退点 `v0.2.0` |
| M3 | 未开始 | 百炼 `qwen3-vl-plus`、Midscene 视觉定位、QwenJudge 五维裁判、合规登录态复用和美图 `MT-01` 至 `MT-03` 接入，里程碑版本为 `v0.3.0` |
| M4 | 未开始 | HTML 看板增加 SVG 五维雷达图、原图与生成图对比、一键复制标准 Bug 单及可选 Midscene 回放链接，完成中文、空格和括号路径的报告迁移验收并开源发布 `v1.0.0` |

## D03 美图「AI 商品图」用例

| 用例 | 用例内容 | 检查点 |
| --- | --- | --- |
| `MT-01` | 纯色背景（浅蓝） | 背景准确度、商品轮廓与边缘残留 |
| `MT-02` | 文字生场景（木质桌面、暖色晨光、绿植） | 提示遵循、光影及商品主体是否被篡改 |
| `MT-03` | 参考图生场景（自有参考场景图） | 场景风格一致性及商品主体保真度 |

## D04 本地靶场故障注入

| 注入参数 | 行为与验收预期 |
| --- | --- |
| `?fault=layout_shift` | 按钮换文案并移位，验证视觉定位自愈 |
| `?fault=bad_anatomy` | 返回预置结构异常坏图，验证五维裁判识别为 `BAD` |
| `?fault=timeout` | 3 秒模拟生成超时，记录 `TIMEOUT`，裁判 `SKIPPED`，不计入画质坏例 |
| `?fault=prompt_block` | 模拟内容合规拦截，记录 `BLOCKED`，裁判 `SKIPPED`，不计入画质坏例 |

M2 验收四类注入可重复触发及离线裁判回放。M3 验收 Midscene 视觉定位自愈和实时五维裁判。

## M1 交付摘要

- 用 Zod 4 定义批次、单次尝试、裁判评分和跨字段状态约束，并生成 JSON Schema。
- 输入记录可选商品原图路径和参考场景图路径。执行记录可选生成耗时、定位方式及回退标记。
- 提供无密钥 demo 配置、在线模式的密钥检查、仓库外路径默认值和脱敏。
- 通过统一门禁执行类型检查、Schema 漂移检查、单元测试及 Git 防泄密检查。

## M1 验收记录

2026-12-14 在 `D:\AA_Mine\Project_Open\PixelGuard-AI` 的 `feat/m1-foundation` 分支验收，环境为 Windows PowerShell、Node.js 24.15.0 和 npm 11.12.1。

| 检查 | 结果 |
| --- | --- |
| `npm.cmd run schema:generate` | 已生成 `schemas/runs.schema.json` |
| 全部 M1 文件暂存后运行 `npm.cmd run secrets:check` | 通过，退出码 0，扫描命中 0 项 |
| `npm.cmd run gate` | `typecheck`、`schema:check`、`test`、`secrets:check` 全部通过，14 项单测通过，其中 4 项为防泄密测试 |

防泄密 CLI 回归测试在含中文、空格和全角括号的临时仓库中运行，覆盖门禁源码和测试文件同时暂存时的自检，以及索引与工作树内容不同时的独立扫描。
