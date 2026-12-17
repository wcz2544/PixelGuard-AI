# 里程碑进度

| 里程碑 | 状态 | 交付范围 |
| --- | --- | --- |
| M1 | 已完成 · 本地 `v0.1.0` | 工程基础、治理文档、数据契约、JSON Schema 与防泄密门禁 |
| M2 | 已完成（本地标签 `v0.2.0`） | 本地故障注入靶场、Playwright 自动化、ReplayJudge、JSON 存储和可迁移的静态 HTML 报告 |
| M3-A | Antigravity 已复测 | 本地靶场 Midscene 视觉定位、QwenJudge 五维裁判、`lab --case` 与实时裁判报告 |
| M3-B | Antigravity 与用户已终审 · 本地 `v0.3.0` | 美图设计室 `MT-01` 真机端到端闭环，`MT-02` / `MT-03` 本地自动回归验收及三图报告 |
| M4 | 已完成 · v1.0.0（Antigravity 已终审） | 交互式看板、中文路径迁移、防泄密全历史核查及开源文档 |

## D03 美图「AI 商品图」用例

| 用例 | 用例内容 | 检查点 |
| --- | --- | --- |
| `MT-01` | 纯色背景（浅蓝） | 背景准确度、商品轮廓与边缘残留 |
| `MT-02` | 文字生场景（木质桌面、暖色晨光、绿植） | 提示遵循、光影及商品主体是否被篡改 |
| `MT-03` | 参考图生场景（自有参考场景图） | 场景风格一致性及商品主体保真度 |

## D04 本地靶场故障注入

| 注入参数 | 行为与验收预期 |
| --- | --- |
| `?fault=layout_shift` | 按钮换文案并移位，验证 Playwright 角色与名称定位恢复 |
| `?fault=bad_anatomy` | 返回预置结构异常坏图，验证五维裁判识别为 `BAD` |
| `?fault=timeout` | 3 秒后触发生成超时，记录 `TIMEOUT`，裁判 `SKIPPED`，不计入画质坏例 |
| `?fault=prompt_block` | 注入内容合规拦截，记录 `BLOCKED`，裁判 `SKIPPED`，不计入画质坏例 |

M2 验收四类注入可重复触发及内置裁判结果回放。M3 验收 Midscene 视觉定位自愈和实时五维裁判。

## M1 交付摘要

- 用 Zod 4 定义批次、单次尝试、裁判评分和跨字段状态约束，并生成 JSON Schema。
- 输入记录可选商品原图路径和参考场景图路径。执行记录可选生成耗时、定位方式及回退标记。
- 提供无密钥 demo 配置、在线模式的密钥检查、仓库外路径默认值和脱敏。
- 通过统一门禁执行类型检查、Schema 漂移检查、单元测试及 Git 防泄密检查。

## M1 验收记录

2026-12-14 在 `D:\AA_Mine\Project_Open\PixelGuard-AI` 的 `feat/m1-foundation` 分支验收，环境为 Windows PowerShell、Node.js 24.15.0 和 npm 11.12.1。

用户与 Antigravity 已批准 M1。本地 `main` 和附注标签 `v0.1.0` 均指向 M1 验收提交 `6a21ff9`。

| 检查 | 结果 |
| --- | --- |
| `npm.cmd run schema:generate` | 已生成 `schemas/runs.schema.json` |
| 全部 M1 文件暂存后运行 `npm.cmd run secrets:check` | 通过，退出码 0，扫描命中 0 项 |
| `npm.cmd run gate` | `typecheck`、`schema:check`、`test`、`secrets:check` 全部通过，14 项单测通过，其中 4 项为防泄密测试 |

防泄密 CLI 回归测试在含中文、空格和全角括号的临时仓库中运行，覆盖门禁源码和测试文件同时暂存时的自检，以及索引与工作树内容不同时的独立扫描。

## M2 执行与回归记录

用户与 Antigravity 已批准 M2。本地 `main` 和附注标签 `v0.2.0` 归档该本地靶场基线。

`feat/m2-lab` 的 `demo` 只使用本地 HTTP 靶场和 Chromium。从浏览器展示的结果图捕获 PNG，回放裁判按文件内容匹配固定样本。报告内嵌脱敏后的批次数据，图片引用使用批次内相对路径。

| 用例 | 场景 | 执行状态 | 裁判状态 | 画质结论 | 定位回退 | 连续回归 |
| --- | --- | --- | --- | --- | --- | --- |
| `LAB-01` | 正常 | `SUCCESS` | `SUCCESS` | `PASS` | 否 | 3/3 |
| `LAB-02` | 布局漂移 | `SUCCESS` | `SUCCESS` | `PASS` | 是 | 3/3 |
| `LAB-03` | 结构异常 | `SUCCESS` | `SUCCESS` | `BAD` | 否 | 3/3 |
| `LAB-04` | 生成超时 | `TIMEOUT` | `SKIPPED` | `UNJUDGED` | 否 | 3/3 |
| `LAB-05` | 内容拦截 | `BLOCKED` | `SKIPPED` | `UNJUDGED` | 否 | 3/3 |

- 三轮共 15 次完整回归通过。每轮 5 条用例，生成成功 3 条，成功裁判 3 条，画质坏例 1 条，通过 2 条，待复核 0 条。执行成功率为 60%，画质坏例率为 33.3%（1/3）。
- 三轮均在含中文、空格和全角括号的临时路径使用 `file://` 打开报告。每轮 8 张图完整解码，样本裁判来源徽章和 4 个筛选均通过，观测到的 HTTP/HTTPS 请求为 0。每轮结束后，靶场端口连接均被拒绝，临时输出由测试清理。
- TypeScript 类型检查、JSON Schema 漂移检查、17 项快速单测、浏览器冒烟测试和防泄密检查均通过。正式 demo 输出保存在本地忽略目录 `runs/<batchId>/`。

## M3-A 本地验收记录

- `@midscene/web@1.20.1` 的 `PlaywrightAgent` 是 `PlaywrightPageAgent` 的别名。独立脚本从 `@midscene/web/playwright/agent` 导入，顶层入口会额外加载 `@playwright/test` fixture。`aiTap` 接受元素描述并返回 `Promise<void>`，每次定位后调用 `destroy()`。SDK 类型间接引用可选的 `puppeteer`，开发依赖用同版本 `puppeteer-core` 别名解析类型。
- Playwright 执行上传、填词、页面等待和成图提取。`LAB-02` 的主选择器超时后由 Midscene 定位。浏览器路由只放行靶场 origin，Midscene 与 QwenJudge 从 Node.js 请求配置的模型端点。Midscene 产物写入仓库外目录。
- QwenJudge 使用 `system` 与 `user` 消息发送中文 Rubric 和按顺序标明的商品原图、参考图和生成图。评分通过 Zod 校验，按最低分规则在本地生成结论。HTTP、网络、超时和非法结果各有错误码，非成功执行跳过裁判。
- 工程门禁使用 `127.0.0.1:0` 上的 OpenAI 兼容响应夹具。覆盖 5 条靶场用例、`--case` 过滤、Midscene 定位失败后的批次续跑、真实 SDK 的本地模型请求和截图定位、实时报告徽章与模型名，以及裁判错误及密钥脱敏。
- 据 Antigravity 的真机复测，阿里百炼 `qwen3.8-max` 配合 Midscene 时，`LAB-01` 五维均为 5 分并判为 `PASS`，`LAB-02` 视觉自愈后判为 `PASS` 并生成约 3.5 MB 回放报告，`LAB-03` 检出 4 条缺陷并判为 `BAD`。
- `npm.cmd audit --omit=dev` 在 Midscene 依赖树中报告 13 项高危告警，涉及 Zod 和 Puppeteer 链的传递依赖。该结果单独记录，工程门禁包含类型、Schema、测试与防泄密检查。

## M3-B 交付与本地验收

- 项目 `.env` 的非空条目优先于同名系统环境变量。登录态和专用浏览器配置要求使用仓库外绝对路径，并检查目录联接和符号链接的实际位置。
- `npm.cmd run login` 由用户在 Chromium 中扫码。回车后保存含 IndexedDB 的登录态，并在新上下文验证文件可读且有内容。`npm.cmd run real` 默认串行执行 `MT-01`，通过 `--case` 或 `--all` 显式扩大范围。生成开始后，页面状态和成图只通过 DOM 轮询检测。
- 本地美图工作台夹具覆盖三种场景、登录态复用、商品与参考图上传、单张选择、PNG 截图、Canvas 稳定检测、`RunBatchSchema` 校验及 `MT-03` 三图报告。报告在桌面三列显示，窄屏折为单列。Midscene 回放绝对路径只保存在本机批次 JSON。
- 本地异常用例覆盖登录态缺失、登录过期、内容拦截、权益不足、生成失败和超时。非成功执行跳过裁判。用例提交次数通过 本地夹具服务端计数，超时及失败场景均只提交一次。

## MT-01 联调收口

- 据 Antigravity 的实测，`MT-01` 在 69 秒内以一次提交生成浅蓝背景红色马克杯，成图带有美图「AI 生成」水印。`qwen3.8-max` 默认思考触发 60 秒裁判超时，关闭思考后的单次评判耗时为 2.8 秒。
- 裁判关闭思考并将默认超时设为 90 秒。Roboneo 优先捕获对话流中的纯净成图，输出使用 PNG。`rejudge` 支持利用已有批次补评五维分数，并刷新 JSON 和 HTML 报告。
- 本轮使用本地浏览器夹具和 视觉模型响应夹具 验收，覆盖竞争成图、浮层、PNG/JPEG/Blob 捕获、单次提交，以及补评和强制重评时对美图的零访问。修改后的真机闭环由 Antigravity 独立复测。

## M3 真机终审与本地归档

- Antigravity 与用户已验收本地靶场的百炼实时裁判及 Midscene 视觉定位，并批准 M3 本地归档。
- 美图设计室 `MT-01` 已通过真实端到端闭环。生成用时 69.6 秒，单次提交生成浅蓝背景红杯子，重复扣费为 0。捕获纯净、无遮挡的 PNG。百炼 `qwen3.8-max` 在 `enable_thinking: false` 下给出五维 5/5/5/5/5，结论 `PASS`。
- `MT-02` 和 `MT-03` 已通过本地自动回归验收。为节省美图积分，两条用例暂未运行真机生成。

## M4 交付与本地验收

M4 从本地 `v0.3.0` 归档提交切出 `feat/m4-release`。看板提供五维均分雷达图、按次数排序的缺陷分布、五类带计数筛选、双图及 `MT-03` 三图放大对比和 Markdown Bug 单。可用的本机 Midscene HTML 随批次复制到 `replays/`，看板链接采用相对路径，`#pg-data` 移除回放源路径。采集图像和真实回放仍按本机验收材料管理。

| 检查 | 结果 |
| --- | --- |
| `npm.cmd run gate` | 七个步骤通过。TypeScript 和 JSON Schema 通过，46 项单元及夹具集成测试通过，三轮共 15 次 Demo 用例回归通过。 |
| `npm.cmd run test:report` | Chromium 通过 `file://` 打开报告，验证 SVG 图表及尺寸、五类筛选、双图弹窗的三种关闭方式、剪贴板权限拒绝后的复制降级、相对 Midscene 回放与报告源码及 JSON 脱敏。`MT-03` 三图弹窗另由美图夹具集成测试覆盖。 |
| `npm.cmd run test:portable` | 搬迁 Demo 和带定位回放夹具的批次到含中文、空格、点号和全角括号的目录，删除源目录。重新打开后每批 8 张图均以 512×512 解码，图表、筛选、对比、复制和定位回放均正常。拦截 HTTP/HTTPS，观测到的外部请求和 JS 错误均为 0。 |
| `npm.cmd run secrets:history` | 本地 Git 历史与索引、已跟踪工作树检查通过。回归用早期提交写入并随后删除的测试密钥、Cookie 和运行产物验证历史扫描。 |
| 标准靶场回放 | 生成成功 3/5，通过 2，画质坏例 1，待复核 0，执行异常 2。看板已检查桌面及 390 像素视口。 |

M4 验收全程使用本地服务，模型与美图集成测试使用本地夹具。使用方法和实测范围见 [README](../README.md) 和 [2 分钟演示指南](DEMO_GUIDE.md)。

Antigravity 已完成 M4 独立终审，PixelGuard AI 正式发布 `v1.0.0`。

## V2-M1 Web 质检工作台

从 `v1.0.0`（`18dfd9d`）切出 `feat/v2-m1-web-ui`。在仓库根目录运行 `npm.cmd run web:mock`，访问 `http://127.0.0.1:5174`。该里程碑的顶栏区分体验数据来源，覆盖当时的四个预置批次及新任务。

- `src/shared/` 提供浏览器安全的 Zod DTO、`ApiClient`、聚合指标和 Markdown Bug 单。生成成功率按全部执行计算，画质坏例率按成功裁判计算。人工复核独立记录，裁判版本变化后旧复核回到待确认。V1 的 `runs.json` 继续使用 `schemaVersion: '1.0.0'`。
- `web/` 提供质量概览、巡检控制台、批次与复核、用例与素材。复核支持双图或三图、卷帘、同步缩放、视觉定位轨迹、单条重评与重跑。Web 入口注入 `MockApiClient`，页面依赖冻结接口。体验批次和人工复核保存在同一浏览器的 `localStorage`，运行中的任务随当前页面会话维护。`LAB-06` 和 `LAB-07` 为预留展示用例。
- 开发与构建均直接使用仓库的 4 张原创 PNG。静态产物位于 `dist/web/`，静态服务器需为 `/console`、`/batches/*`、`/cases` 配置 SPA 回退。安装依赖时 npm 报告 13 项高危审计告警，与 V1 记录的数量相同。

| 本地验收 | 结果 |
| --- | --- |
| `npm.cmd run web:typecheck`、`npm.cmd run web:build` | 通过。构建产物中的 4 张 PNG 与仓库原图逐字节一致。 |
| `npm.cmd run web:test` | 2 项通过。Chromium 覆盖四个页面、主题持久化、MT-03 三图、巡检直播和视觉自愈、卷帘与灯箱、持久化复核、剪贴板降级、重评和单条重跑。外部 HTTP/HTTPS 请求、控制台错误和页面异常均为 0。 |
| `npm.cmd run gate` | 暂存后七步全部通过，原有 46 项测试、15 次标准靶场用例、报告交互及迁移均通过。V1 Schema 与原版一致。 |
| `npm.cmd run secrets:history` | 通过，扫描命中 0 项。 |
| `npm.cmd run web:mock` | 在 `127.0.0.1:5174` 启动。首页和素材返回 HTTP 200，验收后关闭临时服务。 |

## V2-M2 本机服务与持久化复核

从 `feat/v2-m1-web-ui` 切出 `feat/v2-m2-backend`。首次运行执行 `npm.cmd run web:start`，或依次运行 `npm.cmd run web:build` 和 `npm.cmd run web`。打开 `http://127.0.0.1:3456`，工作台连接本地服务。`PIXELGUARD_WEB_PORT` 可覆盖端口。`npm.cmd run web:dev` 默认通过 Vite 的 `/api` 代理连接 3456。`npm.cmd run web:mock` 保留独立的互动体验入口。

- **建议验收路径**　从「巡检控制台」选择 Demo，勾选 `LAB-03` 并开始巡检。观察实时日志，进入新批次复核，点击顶部加大的「卷帘对比」，拖动滑块。确认坏例并保存备注，刷新后检查结论和备注。顶栏「刷新历史」可重新索引本机已有批次。
- **兼容与持久化**　`runs.json` 和原 JSON Schema 保持 `1.0.0`。批次旁新增版本化的 `reviews.json`、`assessments.json` 和 `job.json`，分别保存复核历史、成功重评版本及重跑来源。重评失败保留原画质判定。批次与跨批次指标按执行和裁判的各自分母计算。
- **安全与恢复**　服务只监听环回地址。写请求校验 Host、Origin 和启动时生成的会话令牌。图像以索引白名单路由读取，回放仅从批次回放目录或本机配置的仓库外 Midscene 目录提供。任务防连点、持久化幂等回执、仓库外独占执行锁和 MeituAdapter 单次提交保护同时生效。中断留下的美图提交意图需要在控制台人工核对并确认恢复。SSE 断开后任务继续执行，可根据事件编号补发。
- **模式配置**　Demo 无需模型或登录。Web 服务只使用启动进程继承的本机配置，Lab 需要模型配置，Real 还需要本机登录态。Demo 的单条重评默认使用内置裁判结果回放，实时重评必须在 API 中显式指定。真实营销评分留给 V2-M3。

| V2-M2 验收 | 结果 |
| --- | --- |
| `npm.cmd run typecheck`、`npm.cmd run web:typecheck`、`npm.cmd run web:build` | 通过。 |
| `npm.cmd run web:test` | 2 项通过。保留样本巡检、三图、卷帘、缩放和复核交互。 |
| `npm.cmd run test:server` | 4 项通过。覆盖 V1 历史、损坏批次、SSE 补发与心跳、互斥与崩溃恢复、复核版本、重跑溯源、回放重评及本地 OpenAI 兼容夹具重评、路径和写请求校验。 |
| `npm.cmd run web:test:e2e` | 1 项通过。真实 Chromium 在 Fastify 上巡检 5 个标准靶场用例，覆盖刷新恢复 SSE、卷帘拖动、复核写盘和刷新回读。外部 HTTP/HTTPS 请求、控制台错误和页面异常均为 0。 |
| `npm.cmd run gate` | 暂存后七步通过。原有 46 项测试、三轮共 15 次标准靶场用例、静态报告交互和目录迁移通过。V1 数据契约与 JSON Schema 一致。 |
| `npm.cmd run secrets:history` | 通过，命中 0 项。 |
| 本机启动与历史抽查 | 首页 HTTP 200，索引 3 个 Demo、1 个 Lab、2 个 Real 批次，其中含 `MT-01`，索引异常为 0。Vite 代理完成同源令牌透传，异源写请求返回 403。 |

验收使用本地靶场与 OpenAI 兼容响应夹具，外部付费模型调用与真实美图访问均为 0。真实 Lab / Real 巡检由 Antigravity 在后续真机验收中核对。

## V2-M3 扩展坏例与发布准备

`feat/v2-m3-release` 基于 V2-M2 的 `557d7f2`。新增两套手工绘制的原创商品素材，四张 PNG 均为 512×512。

| 用例 | 商品原图 | 注入结果 | ReplayJudge 缺陷 |
| --- | --- | --- | --- |
| `LAB-06` | `skincare-input.png`（23,387 B） | `skincare-bad-text.png`（78,909 B） | `TEXT_ERROR`、`SUBJECT_DRIFT` |
| `LAB-07` | `hand-input.png`（19,463 B） | `hand-bad-fingers.png`（67,340 B） | `STRUCTURE_ERROR`、`VISUAL_ARTIFACT` |

- 显式选择可运行两个扩展用例，默认批次仍执行原五条。预置历史批次 `PG-DEMO-142` 同时展示红杯、护肤品和握持饮料瓶。旧浏览器中的体验记录可保留。
- Fastify 默认使用项目配置优先级。验收使用隔离复制的工程、临时配置和本地 OpenAI 兼容服务，覆盖模型名脱敏、显式环境隔离、扩展用例原图和成图逐字节比对，以及交换捕获内容后的缺陷匹配。
- 营销评估默认关闭。开启时同次请求取营销字段，评分存于 `assessments.json`。覆盖营销 1 分仍为五维 `PASS`、异常营销字段保留五维分、复核页展开以及可见营销证据。
- Pages 构建输出 `dist/pages/`，含 8 张与仓库原图逐字节一致的 PNG。Playwright 以纯静态 HTTP 挂载验证六张对比 PNG 解码为 512×512，验证 Hash 深链接刷新、扩展用例样本巡检、零 404 和零外部请求。
- Ubuntu 执行及远程 Pages 部署由 GitHub 工作流验收。

| V2-M3 本地验收 | Windows · Node.js 24.15.0 |
| --- | --- |
| `npm.cmd run gate:v2` | 13 个检查通过。V1 七步内含 47 项单元及本地夹具测试（原 46 项与新增 1 项）和三轮共 15 次默认 Demo 用例。静态报告交互、中文路径迁移和 Schema 检查通过。 |
| Web 与 API | Web 3 项、Fastify API 5 项、真实 Chromium 与 Fastify 端到端 1 项通过。模型与目标站均为本地夹具，付费模型调用和真实美图访问为 0。 |
| 两个 CLI 入口 | 在隔离工程调用 Demo 和 Lab 的 `--case LAB-06,LAB-07`，两次均归档两条成功成图的 `BAD` 记录。Lab 发送两次环回 HTTP 夹具请求。 |

### V2-M3 终审与正式发布

Antigravity 已完成 V2-M3 终审与独立验证，PixelGuard AI 正式发布 `v2.0.0`。

- 逐张确认护肤品文字损坏和手持六指畸形用例的四张原创 PNG 清晰达标。
- 审查通过 `.github/workflows/ci.yml` 和 `.github/workflows/pages.yml`，实测 `createApp()` 自动读取本机 `.env` 中的 `qwen3.8-max` 配置。
- 终审全 Git 历史防泄密扫描命中 0 项。

## 多品类卷帘用例（LAB-08 至 LAB-15）

- 基于 `806859b` 为靶场增加 8 组原创商品图。16 张 PNG 均由分层矢量以 2048×2048 渲染后缩回 512×512，单张小于 100,000 B。以商品层完全不透明的像素为掩码逐一比较，`LAB-10` 的 44,538 个像素和 `LAB-13` 的 48,927 个像素全部一致。
- 用 `extendedReplay` 统一扩展成图路由、评分、缺陷、摘要和可选营销评估。默认巡检仍为 5 条，扩展项需显式选择。自带参考图的批次复核默认呈现三图。
- `PG-DEMO-142` 扩为 11 条，支持旧存储补全、卷帘首开和固定样本重评。用例详情和现场实测使用同一套扩展图对。版面、深链和 BYOK 请求行为通过 Playwright 使用环回服务与浏览器夹具验证。
- 16 张新 PNG 由 Antigravity 在推送前逐张终审。
