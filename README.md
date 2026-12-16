# PixelGuard AI

[![CI](https://github.com/wcz2544/PixelGuard-AI/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/wcz2544/PixelGuard-AI/actions/workflows/ci.yml)

[在线体验 PixelGuard AI](https://wcz2544.github.io/PixelGuard-AI/) · GitHub Pages Mock 互动体验，发布后可直接打开。

PixelGuard AI 自动巡检 AIGC 商品图生成流程。Playwright 驱动用例并捕获成图，Midscene 在页面布局漂移时恢复视觉定位，多模态裁判依据五维 Rubric 评估成图。V2 工作台提供跨批次趋势、实时巡检日志、卷帘对比、人工复核、Markdown Bug 单和单条重评。每个批次也保留可离线搬迁的 HTML 看板。

没有模型密钥也可以运行离线 Demo。它复现正常生成、布局漂移、结构坏图、生成超时和内容拦截五个场景。

```mermaid
flowchart LR
    C["用例与运行模式"] --> P["Playwright 目标适配"]
    P <-->|"布局漂移时定位"| M["Midscene"]
    P --> E["执行状态与成图"]
    E -->|"成图成功"| J["五维裁判 · Replay / Qwen"]
    E --> R["批次记录 · JSON"]
    J --> R
    R --> H["HTML 看板 · 图表 / 对比 / Bug 单"]
```

## 打开 V2 工作台

完成下方依赖和 Chromium 安装后，在 PowerShell 运行 `npm.cmd run web:start`，打开 `http://127.0.0.1:3456`。这是连接 Fastify、读取本机批次并持久化复核的完整工作台。Demo 模式离线运行，Lab 和 Real 按本机模型配置及登录状态启用。命令 `npm.cmd run web:mock` 可独立启动与在线版相同的模拟体验。

在线版包含红杯双柄、护肤品文字乱码和手持六指坏图。打开「批次与复核」中的 `PG-DEMO-142`，切换三条用例并拖动「卷帘对比」。模拟巡检和复核记录保存在当前浏览器。

## 三步运行离线 Demo

在干净的仓库目录中使用 Node.js 24 和 PowerShell。前两步准备依赖和 Chromium，准备完成后可以断网执行第三步。

```powershell
npm.cmd ci
npx.cmd playwright install chromium
npm.cmd run demo
```

双击终端打印的 `runs/<batchId>/index.html`。标准批次生成成功 `3/5`，五维裁判判定 2 条通过、1 条画质坏例。复制整个批次目录即可携带看板及其图片和可选回放。面试演示顺序见 [2 分钟演示指南](docs/DEMO_GUIDE.md)。

## 运行模式与实测状态

| 模式 | 执行目标与裁判 | 已验收范围 |
| --- | --- | --- |
| `demo` | 本地故障注入靶场 · 固定样本回放 | 三轮、共 15 次用例离线回归通过。报告显示「模拟裁判 / OFFLINE REPLAY」。 |
| `lab` | 本地靶场 · Midscene 定位与实时多模态裁判 | Antigravity 实测百炼 `qwen3.8-max` 与 Midscene 通过。`LAB-02` 布局漂移后视觉自愈，`LAB-03` 检出 4 条缺陷。 |
| `real` | 美图设计室 AI 商品图 · 实时多模态裁判 | `MT-01` 真机端到端闭环通过，69.6 秒生成浅蓝背景红杯子，单次提交、零重复扣费，捕获干净 PNG。百炼 `qwen3.8-max` 关闭思考后给出五维 5/5/5/5/5，结论 `PASS`。 |
| `real` 扩展用例 | `MT-02` 文字生场景，`MT-03` 参考图生场景 | 两条用例均已通过离线 Mock 验收。为节省美图积分，真机生成留待按需执行。 |

实时裁判徽章显示「实时多模态裁判 / LIVE VLM」及实际模型名。实测来源与边界见 [里程碑进度](docs/PROGRESS.md)。

### 扩展靶场样本

默认 `demo` 与 `lab` 仍执行 `LAB-01` 至 `LAB-05`。可在 Web 控制台按需勾选扩展项，或通过 `--case` 选择。

| 用例 | 故障 | 离线回放证据 |
| --- | --- | --- |
| `LAB-06` | `text_corruption` | 精华液品牌错字、标签粘连，净含量由 30 mL 变为 80 mL。 |
| `LAB-07` | `hand_deformation` | 握持饮料瓶时出现六个指尖，指缘与瓶缘粘连。 |

```powershell
npm.cmd run demo -- --case LAB-06,LAB-07
```

### 本地靶场实时巡检

参考 `.env.example` 设置本机 `.env` 或 PowerShell 环境变量。在线模式使用 `DASHSCOPE_API_KEY` 或 `MIDSCENE_MODEL_API_KEY`，可单独配置两个模型端点。项目 `.env` 的非空同名值优先。用 `VLM_JUDGE_MODEL` 和 `MIDSCENE_MODEL_NAME` 分别选择裁判与视觉定位模型，具体取值取决于端点支持情况。Midscene 回放源目录 `MIDSCENE_RUN_DIR` 使用仓库外路径。

```powershell
npm.cmd run lab
npm.cmd run lab -- --case LAB-06,LAB-07
```

`lab` 默认串行执行 5 条用例。实时模型评估会向配置端点发送图片与提示词，视觉定位会发送页面截图，模型调用可能计费。

### 美图真机与已有成图补评

```powershell
npm.cmd run login
npm.cmd run real -- --case MT-01
npm.cmd run rejudge -- "runs/<batchId>"
```

- `login` 使用可见 Chromium。扫码后进入「AI 商品图」，再回终端按回车。Cookie、IndexedDB 和专用浏览器配置均保存在仓库外。认证路径与浏览器选项见 `.env.example`。
- `real` 默认只执行 `MT-01`，每条用例最多提交一次生成。确认权益后可用 `--case MT-02,MT-03` 或 `--all` 扩大范围。收到超时状态时，先在工作台确认已有任务状态。`MT-03` 报告并排呈现商品原图、参考场景图和生成图。
- `rejudge` 复用已有成图，对生成成功且未成功裁判的用例调用实时模型，并更新批次 JSON 与 HTML。`--force` 会重评已评分的成图。补评不请求美图生成。
- 真实批次和导出的 Midscene 回放作为本机验收材料。共享时使用 Demo 批次，或先审查拟分享报告的图像、回放和批次文件。

## 质量判定口径

- **执行状态** 记录生成成功、失败、超时、受阻或跳过。生成成功率以全部用例为分母。
- **画质结论** 来自提示遵循、主体保真、结构合理、视觉质量、场景协调五个 1–5 分维度。最低分 ≤2 判为 `BAD`，为 3 判为 `REVIEW`，≥4 判为 `PASS`。雷达均分和坏例率按成功裁判的用例统计。看板的「待复核」同时收录生成成功但未取得画质结论的用例。
- **营销辅助评估** 控制台默认关闭。启用后在同一次裁判请求中附带 1–5 分营销评分与建议。复核页可展开查看，客观画质结论仍由五维评分计算。辅助评分保存在批次的 `assessments.json` 中。
- **报告交付** 看板使用原生 SVG 和浏览器 API。整批次使用相对资源路径，关闭网络也可打开。可用的 Midscene HTML 在本地归档到批次的 `replays/`。

## 开发与发布校验

```powershell
npm.cmd run gate:v2
npm.cmd run secrets:history
```

工程门禁依次检查 TypeScript、JSON Schema、单元与 Mock 集成测试、离线靶场、真实 Chromium 报告交互、中文路径迁移及暂存区和已跟踪工作树防泄密检查。全历史核查额外遍历各 Git 引用可达的历史提交，覆盖曾提交后删除的文件。使用完整 Git 历史运行该命令。

`gate:v2` 在 V1 门禁后验证工作台类型、两个构建目标、Mock、Fastify API 和浏览器端到端流程。CI 在 Ubuntu 和 Windows 使用本地夹具执行，初始化依赖和浏览器后，验收只访问本机服务。

`npm.cmd run web:build:pages` 生成 `dist/pages/`。首次发布需在仓库设置中将 Pages 的来源选择为 GitHub Actions，随后 `main` 上的 Pages 工作流会构建并部署 Mock 版。部署完成后可将上方在线体验地址填入仓库 About 的 Website 字段。

[工程规格](SPEC.md) · [里程碑进度](docs/PROGRESS.md) · [演示指南](docs/DEMO_GUIDE.md) · [MIT 许可证](LICENSE)
