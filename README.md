# PixelGuard AI

PixelGuard AI 自动巡检 AIGC 商品图生成流程。Playwright 驱动用例并捕获成图，Midscene 在页面布局漂移时恢复视觉定位，多模态裁判依据五维 Rubric 评估成图。结果汇总为可离线浏览的 HTML 看板，支持图表、筛选、原图对比和一键复制 Markdown Bug 单。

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

### 本地靶场实时巡检

参考 `.env.example` 设置本机 `.env` 或 PowerShell 环境变量。在线模式使用 `DASHSCOPE_API_KEY` 或 `MIDSCENE_MODEL_API_KEY`，可单独配置两个模型端点。项目 `.env` 的非空同名值优先。用 `VLM_JUDGE_MODEL` 和 `MIDSCENE_MODEL_NAME` 分别选择裁判与视觉定位模型，具体取值取决于端点支持情况。Midscene 回放源目录 `MIDSCENE_RUN_DIR` 使用仓库外路径。

```powershell
npm.cmd run lab
npm.cmd run lab -- --case LAB-02,LAB-03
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
- **报告交付** 看板使用原生 SVG 和浏览器 API。整批次使用相对资源路径，关闭网络也可打开。可用的 Midscene HTML 在本地归档到批次的 `replays/`。

## 开发与发布校验

```powershell
npm.cmd run gate
npm.cmd run secrets:history
```

工程门禁依次检查 TypeScript、JSON Schema、单元与 Mock 集成测试、离线靶场、真实 Chromium 报告交互、中文路径迁移及暂存区和已跟踪工作树防泄密检查。全历史核查额外遍历各 Git 引用可达的历史提交，覆盖曾提交后删除的文件。使用完整 Git 历史运行该命令。

## V2 方向

- **多模型横评** 固定样本集和 Rubric，对比模型一致性、缺陷召回与评估开销。
- **在线控制台** 聚合跨批次指标和缺陷证据，支持趋势回溯和人工复核。
- **并发调度** 区分生成、采集和裁判队列，按站点额度限流并保留单次提交约束。

[工程规格](SPEC.md) · [里程碑进度](docs/PROGRESS.md) · [演示指南](docs/DEMO_GUIDE.md) · [MIT 许可证](LICENSE)
