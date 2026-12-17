# PixelGuard AI 工程规格

## D01 技术栈

V1 使用 Node.js 24、TypeScript、Playwright、`@midscene/web`、阿里云百炼 OpenAI 兼容接口的 `qwen3-vl-plus`、Zod 4 和静态 HTML。Midscene 的模型族为 `qwen3-vl`。Zod 4 维护运行记录契约并生成 `schemas/runs.schema.json`。[Midscene 模型配置](https://www.midscenejs.com/model-config) · [Zod JSON Schema](https://zod.dev/json-schema)

## D02 运行模式

| 模式 | 目标与数据 | 裁判来源 |
| --- | --- | --- |
| `demo` | 通过本地靶场和 Playwright 执行内置样本，回放裁判结果并生成静态报告 | `replay` |
| `lab` | 在本地靶场 `lab` 执行可控流程 | `live` |
| `real` | 使用获授权的本地登录态操作美图 `meitu` | `live` |

`demo` 无需 API Key。`lab` 和 `real` 需要本地配置模型密钥。按用例执行并记录每次尝试，图像和报告通过路径引用。默认使用仓库外的目录保管认证状态与 Midscene 运行产物。

## D03 美图真实用例

真实目标为美图「AI 商品图」。M3 使用自有商品原图执行以下三个用例。

| 用例 | 生成方式 | 检查点 |
| --- | --- | --- |
| `MT-01` | 纯色背景（浅蓝） | 背景准确度、商品轮廓与边缘残留 |
| `MT-02` | 文字生场景（木质桌面、暖色晨光、绿植） | 提示遵循、光影及商品主体是否被篡改 |
| `MT-03` | 参考图生场景（自有参考场景图） | 场景风格一致性及商品主体保真度 |

## D04 本地靶场

M2 提供可重复触发的正常流程和以下四类故障注入。M2 使用内置样本回放验证裁判记录，M3 接入视觉定位和实时五维裁判后验证相应能力。

| 注入参数 | 靶场行为 | 验收预期 |
| --- | --- | --- |
| `?fault=layout_shift` | 按钮换文案并移位 | 验证视觉定位自愈，恢复操作后继续执行 |
| `?fault=bad_anatomy` | 返回预置的结构异常坏图 | 执行为 `SUCCESS`，五维裁判识别为 `BAD` |
| `?fault=timeout` | 3 秒后触发生成超时 | 执行为 `TIMEOUT`，裁判为 `SKIPPED`，不计入画质坏例 |
| `?fault=prompt_block` | 触发内容合规拦截 | 执行为 `BLOCKED`，裁判为 `SKIPPED`，不计入画质坏例 |

## D05 五维裁判

| 字段 | 核查项 |
| --- | --- |
| `adherence` | 提示要求及必要元素是否满足 |
| `fidelity` | 商品身份、外观和关键细节是否保留 |
| `structure` | 形态、比例与布局是否合理 |
| `visual` | 画面清晰度、伪影和视觉质量 |
| `coherence` | 场景、光照及各元素是否协调 |

各维度只能取 1 至 5 的整数。任一维 ≤ 2 判为 `BAD`。最低分等于 3 判为 `REVIEW`。所有维度 ≥ 4 判为 `PASS`。缺陷记录包含类别和可核查的证据描述。

## D06 执行、裁判与批次契约

- `execution.status` 描述自动化执行结果。`judge.status` 描述评分过程。`judge.verdict` 描述成图质量。
- 执行未成功时，输出图像为 `null`，裁判状态为 `SKIPPED`，分数为 `null`，结论为 `UNJUDGED`。
- 执行成功时允许裁判独立成功、失败或跳过。裁判成功必须提供五维分数且结论与最低分规则一致。裁判失败或跳过时分数为 `null`，结论为 `UNJUDGED`。
- `runs.json` 是包含模式、目标及逐次执行记录的版本化批次。输入包含提示词 `prompt`、可选商品原图路径 `imagePath` 和可选参考场景图路径 `referenceImagePath`。商品原图用于美图输入及原图与生成图对比。输出图像包含路径及捕获方式。
- 时间戳为 ISO 8601 格式，`durationMs` 记录单次尝试的总耗时，`attempt` 从 1 起算。执行可记录生成耗时 `generationMs`、定位方式 `locator`（`playwright` 或 `midscene`）及是否使用回退 `fallbackUsed`。耗时字段单位为毫秒，取非负整数。
- JSON Schema 描述字段形状与基础约束。D06 的跨字段判定由运行时 `RunRecordSchema` 校验。

## D07 V1 与 V2 边界

V1 面向单目标巡检、可复现样例、逐次图像质量判定以及静态 HTML 查看。`TargetAdapter`、`ImageJudge`、`RunStore`、`Reporter` 划定 V2 扩展点。多平台、多模型策略、定时调度、持久历史和看板由后续独立需求确定。

## 里程碑与完成条件

| 里程碑 | 交付 | 完成条件 |
| --- | --- | --- |
| M1 | 工程基础、治理文档、数据契约、JSON Schema、防泄密门禁 | `PixelGuard-AI` 路径通过完整门禁，特性分支完成两次本地提交并交 Antigravity 终审 |
| M2 | 本地零依赖故障注入靶场、Playwright 自动化、ReplayJudge、JSON 存储、基础静态 HTML 看板 | `demo` 的本地样本回归覆盖本地执行、裁判回放、结果持久化和报告生成，形成首个安全回退点 `v0.2.0` |
| M3 | 百炼 `qwen3-vl-plus`、Midscene 视觉定位、QwenJudge 五维裁判、合规登录态复用、美图 `MT-01` 至 `MT-03` | 验证视觉定位自愈和五维裁判，三个真实用例有可核查结果，里程碑版本为 `v0.3.0` |
| M4 | HTML 看板打磨，包含 SVG 五维雷达图、原图与生成图对比、一键复制标准 Bug 单和可选 Midscene 回放链接，完成中文目录迁移验收与开源发布 | 迁移至含中文、空格和括号的路径验收报告，发布 `v1.0.0` |

## V2 工作台与发布契约

- V2-M1 提供样本互动工作台和共享 Web DTO。V2-M2 接入本机 Fastify、SSE 巡检事件、历史索引和人工复核。V2-M3 补齐扩展靶场、可选营销评估和双平台发布验证。
- `demo` 和 `lab` 默认执行 `LAB-01` 至 `LAB-05`。显式 `--case` 或 Web 选择可执行 `LAB-06` 至 `LAB-15`。适配器携带 `scenario`，靶场使用 `extendedReplay` 生成的固定路由白名单并显式拒绝未知场景。前两条扩展用例继续支持旧 `fault` 入口。每次执行复制对应商品原图，ReplayJudge 按捕获 PNG 字节匹配固定样本，支持 `PASS`、`REVIEW` 和 `BAD`。
- 靶场共提供 24 张 PNG。新增商品图对共享 512×512 画布和商品锚点，适合卷帘对比。工作台的 `PG-DEMO-142` 演示批次包含 11 条，默认选中 `LAB-10`。有原图和成图的双图复核默认开启卷帘，带参考场景图的复核默认并排。用例详情通过可选 `CaseSummary.outputUrl` 直接展示固定成图。
- 体验批次升级按 `runId` 填补缺失样本并按展示顺序排列，保留已有结果、自建批次、人工复核和重评版本。扩展样本重评复用固定五维评分。
- `StartJobRequest.includeMarketing` 默认为关闭。开启时实时裁判在同一请求追加营销评分要求。合法结果带 1–5 的整数分、理由、可选建议和营销 Rubric 版本。营销字段缺失或校验失败时仍保留有效五维结论。
- `runs.json` 和其 JSON Schema 保留 `1.0.0`。营销评估随裁判版本写入 `assessments.json`，通过 `WebRunDetail.marketing` 提供给折叠卡片。复核留在 `reviews.json`，任务元数据留在 `job.json`。
- Fastify 默认使用项目 `.env` 的非空值覆盖进程环境，健康接口只提供脱敏模型名。显式注入环境的调用完全按注入值解析。
- 本地 Web 使用浏览器路由和 Fastify API。Pages 使用 `/PixelGuard-AI/`、Hash 路由和浏览器内的样本 API。部署产物只包含静态工作台与仓库自有的靶场 PNG。现场实测由浏览器上传图片至用户配置的模型接口，共用服务端视觉裁判请求与判定逻辑。CI 使用 Node.js 24，在 Ubuntu 和 Windows 通过本地夹具运行无密钥门禁。
