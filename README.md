# PixelGuard AI

[![CI](https://github.com/wcz2544/PixelGuard-AI/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/wcz2544/PixelGuard-AI/actions/workflows/ci.yml)

[打开 PixelGuard AI 在线互动工作台](https://wcz2544.github.io/PixelGuard-AI/)。可直接试用巡检、批次复核和卷帘对比。进入「现场实测」，上传任意一组商品原图和 AI 生成图，填写自己的 API Key，即可调用视觉模型实时评测。

## 1. 在线直接体验与现场实测

- **互动工作台**提供内置样本回放。[PG-DEMO-142](https://wcz2544.github.io/PixelGuard-AI/#/batches/PG-DEMO-142) 收录 11 组商品图，打开批次即可拖动奶白金边马克杯的卷帘。点「待复核」从保温杯开始依次查阅。旧浏览器会补齐新样本并保留已有复核与重评。样本回放不消耗模型额度。
- **现场实测**支持选取本地图片，也可一键载入 11 组示例及对应提示词，覆盖多个品类和质量结论。填好支持浏览器 CORS 的 OpenAI 兼容接口地址、视觉模型名称和 API Key，点击「开始评测」。评分完成后可拖动卷帘检查缺陷证据并复制标准 Bug 单。
- 浏览器将图片缩放到最长边 1024 像素以内，直接将图片、提示词和密钥发往所填模型接口。密钥仅保存在当前页面内存，刷新或离开评测页即清除。模型调用可能计费，浏览器需能访问该接口，服务商也需允许来自工作台的跨域请求。

## 2. 本地启动完整服务

本地服务用 Playwright 执行巡检并捕获成图，Midscene 在页面布局漂移时恢复视觉定位，Fastify 提供任务事件、历史批次和复核持久化。按下方配置可启用靶场实时评测及美图设计室自动化。

在仓库根目录使用 Node.js 24 和 PowerShell。

```powershell
npm.cmd ci
npx.cmd playwright install chromium
npm.cmd run web:start
```

打开 `http://127.0.0.1:3456`。也可运行 `npm.cmd run web:mock`，在本地浏览器打开与 Pages 版相同的互动工作台。

运行 `npm.cmd run demo` 可生成标准靶场批次，生成成功 3/5，五维裁判判定 2 条通过、1 条画质坏例。双击终端打印的 `runs/<batchId>/index.html` 查看静态看板，复制整个批次目录即可携带图片和可用的视觉定位回放。[2 分钟演示指南](docs/DEMO_GUIDE.md)

## 运行模式与实测状态

| 模式 | 执行目标与裁判 | 已验收范围 |
| --- | --- | --- |
| `demo` | 本地故障注入靶场 · 固定样本回放 | 三轮共 15 次用例通过本地回归，使用内置成图及裁判结果。 |
| `lab` | 本地靶场 · Midscene 定位与实时多模态裁判 | Antigravity 实测百炼 `qwen3.8-max` 与 Midscene 通过。`LAB-02` 布局漂移后视觉自愈，`LAB-03` 检出 4 条缺陷。 |
| `real` | 美图设计室 AI 商品图 · 实时多模态裁判 | `MT-01` 真机端到端闭环通过，69.6 秒生成浅蓝背景红杯子，单次提交、零重复扣费，捕获干净 PNG。百炼 `qwen3.8-max` 关闭思考后给出五维 5/5/5/5/5，结论 `PASS`。 |
| `real` 扩展用例 | `MT-02` 文字生场景，`MT-03` 参考图生场景 | 两条用例均通过本地自动回归夹具验证。为节省美图积分，真机生成留待按需执行。 |

实时裁判徽章显示「实时多模态裁判 / LIVE VLM」及实际模型名。实测来源与边界见 [里程碑进度](docs/PROGRESS.md)。

### 扩展靶场样本

默认 `demo` 与 `lab` 仍执行 `LAB-01` 至 `LAB-05`。可在 Web 控制台按需勾选扩展项，或通过 `--case` 选择。

| 用例 | 回放结论 | 内置样本证据 |
| --- | --- | --- |
| `LAB-06` | `BAD` | 精华液品牌错字、标签粘连，净含量由 30 mL 变为 80 mL。 |
| `LAB-07` | `BAD` | 握持饮料瓶时出现六个指尖，指缘与瓶缘粘连。 |
| `LAB-08` | `BAD` | 墨绿保温杯漂成浅青蓝，提环丢失，容量丝印损坏。 |
| `LAB-09` | `BAD` | 冰拿铁玻璃变浑浊，冰块和奶液分层糊化，缺接触影。 |
| `LAB-10` | `PASS` | 奶白金边马克杯保持主体像素，换成暖阳木桌场景。 |
| `LAB-11` | `BAD` | 青瓷杯压扁，盖珠增为两颗，茶托切入杯底。 |
| `LAB-12` | `BAD` | 右耳罩肿大歪斜，转轴断开，实体按键消失。 |
| `LAB-13` | `PASS` | 琥珀玻璃香水瓶保持主体像素，置于浅米色大理石台面。 |
| `LAB-14` | `BAD` | 塑胶跑道变为冷色瓷砖，橙色侧翼串色，鞋带糊化。 |
| `LAB-15` | `REVIEW` | 表镜斜向反光轻微遮糊 12 和 3 点刻度。 |

```powershell
npm.cmd run demo -- --case LAB-08,LAB-10,LAB-15
```

### 本地靶场实时巡检

参考 `.env.example` 设置本机 `.env` 或 PowerShell 环境变量。实时裁判与视觉定位使用 `DASHSCOPE_API_KEY` 或 `MIDSCENE_MODEL_API_KEY`，可单独配置两个模型端点。项目 `.env` 的非空同名值优先。用 `VLM_JUDGE_MODEL` 和 `MIDSCENE_MODEL_NAME` 分别选择裁判与视觉定位模型，具体取值取决于端点支持情况。Midscene 回放源目录 `MIDSCENE_RUN_DIR` 使用仓库外路径。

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
- **营销辅助评估** 巡检控制台和现场实测均默认关闭。启用后在同一次裁判请求中附带 1–5 分营销评分与建议。复核页可展开查看，客观画质结论仍由五维评分计算。巡检批次的辅助评分保存在 `assessments.json` 中。
- **报告交付** 看板使用原生 SVG 和浏览器 API。整批次使用相对资源路径，关闭网络也可打开。可用的 Midscene HTML 在本地归档到批次的 `replays/`。

## 开发与发布校验

```powershell
npm.cmd run gate:v2
npm.cmd run secrets:history
```

工程门禁依次检查 TypeScript、JSON Schema、单元与本地夹具集成测试、靶场样本回归、真实 Chromium 报告交互、中文路径迁移及暂存区和已跟踪工作树防泄密检查。全历史核查额外遍历各 Git 引用可达的历史提交，覆盖曾提交后删除的文件。使用完整 Git 历史运行该命令。

`gate:v2` 在 V1 门禁后验证工作台类型、两个构建目标、在线工作台交互、现场实测请求与渲染、Fastify API 和浏览器端到端流程。CI 在 Ubuntu 和 Windows 使用本地夹具执行，初始化依赖和浏览器后，验收使用本机服务和浏览器请求拦截，无需模型密钥。

`npm.cmd run web:build:pages` 生成 `dist/pages/`。首次发布需在仓库设置中将 Pages 的来源选择为 GitHub Actions，随后 `main` 上的 Pages 工作流会构建并部署在线互动工作台。部署完成后可将上方在线体验地址填入仓库 About 的 Website 字段。

[工程规格](SPEC.md) · [里程碑进度](docs/PROGRESS.md) · [演示指南](docs/DEMO_GUIDE.md) · [MIT 许可证](LICENSE)
