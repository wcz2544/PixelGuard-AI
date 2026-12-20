<p align="center">
  <img src="./assets/readme/hero.svg" width="100%" alt="PixelGuard AI：AI 商品图自动化巡检与五维多模态裁判工作台，支持卷帘对比、视觉自愈定位与现场实时评测。">
</p>

<p align="center">
  <a href="https://github.com/wcz2544/PixelGuard-AI/actions/workflows/ci.yml"><img src="https://github.com/wcz2544/PixelGuard-AI/actions/workflows/ci.yml/badge.svg?branch=main" alt="CI 状态"></a>
  <a href="https://wcz2544.github.io/PixelGuard-AI/"><img src="https://img.shields.io/badge/Live%20Workbench-GitHub%20Pages-4f8bff?style=flat-square" alt="在线互动工作台"></a>
  <a href="./LICENSE"><img src="https://img.shields.io/badge/License-MITNC--1.0-2b313d?style=flat-square" alt="MITNC-1.0 许可证"></a>
</p>

<p align="center">
  <strong><a href="https://wcz2544.github.io/PixelGuard-AI/">打开在线互动工作台 →</a></strong>
  &nbsp;·&nbsp;
  <a href="https://wcz2544.github.io/PixelGuard-AI/#/batches/PG-DEMO-142">浏览内置 11 组样本</a>
  &nbsp;·&nbsp;
  <a href="./docs/DEMO_GUIDE.md">2 分钟演示指南</a>
  &nbsp;·&nbsp;
  <a href="./SPEC.md">工程规格</a>
</p>

打开工作台即可直接试用巡检、批次复核与卷帘对比；进入**「现场实测」**上传任意商品原图与 AI 生成图，填写自己的 API Key，即可调用视觉模型实时评测。

<p align="center">
  <img src="./assets/readme/showcase.png" width="100%" alt="PixelGuard AI 内置样本卷帘对比实录：展示 LAB-10 奶白金边马克杯 PASS、LAB-08 墨绿保温杯 BAD、LAB-06 澄露精华液 BAD 与 LAB-15 皮带腕表反光 REVIEW 四组真实原图与生成图对比。">
</p>

> [!NOTE]
> **[PG-DEMO-142](https://wcz2544.github.io/PixelGuard-AI/#/batches/PG-DEMO-142)** 共收录 **11 组多品类商品样本**。样本回放零额度消耗；旧浏览器会自动补齐新样本并保留已有复核与重评记录。

<p align="center">
  <img src="./assets/readme/section-pipeline.svg" width="100%" alt="01 端到端巡检链路：从页面操作到可复核的缺陷证据">
</p>

<p align="center">
  <img src="./assets/readme/workflow.svg" width="100%" alt="PixelGuard AI 四阶段巡检工作流：巡检执行、捕获成图、五维裁判、交付复核。">
</p>

- **巡检执行**：Playwright 驱动端到端流程，Midscene 在页面布局漂移时自动恢复视觉定位。
- **捕获成图**：真实站点每条用例最多提交一次生成，零重复扣费，完整归档原图与干净 PNG。
- **五维裁判**：实时多模态模型对提示遵循、主体保真、结构合理、视觉质量、场景协调逐项打分（1–5），输出结构化缺陷证据。
- **交付复核**：Fastify 持久化历史批次与复核记录；原生 SVG 离线看板支持拖动卷帘、雷达图总览和一键复制标准 Bug 单。

<p align="center">
  <img src="./assets/readme/section-modes.svg" width="100%" alt="02 运行模式与质量口径：离线回放、靶场实测、真机闭环">
</p>

| 模式 | 执行目标与裁判 | 已验收范围 |
| --- | --- | --- |
| `demo` | 本地故障注入靶场 · 固定样本回放 | 三轮共 15 次用例通过本地回归，使用内置成图及裁判结果。 |
| `lab` | 本地靶场 · Midscene 定位与实时多模态裁判 | Antigravity 实测百炼 `qwen3.8-max` 与 Midscene 通过。`LAB-02` 布局漂移后视觉自愈，`LAB-03` 检出 4 条缺陷。 |
| `real` | 美图设计室 AI 商品图 · 实时多模态裁判 | `MT-01` 真机端到端闭环通过，69.6 秒生成浅蓝背景红杯子，单次提交、零重复扣费，捕获干净 PNG。百炼 `qwen3.8-max` 关闭思考后给出五维 5/5/5/5/5，结论 `PASS`。 |
| `real` 扩展 | `MT-02` 文字生场景，`MT-03` 参考图生场景 | 两条用例均通过本地自动回归夹具验证。为节省美图积分，真机生成留待按需执行。 |

实时裁判徽章显示「实时多模态裁判 / LIVE VLM」及实际模型名。实测来源与边界详见 [里程碑进度](docs/PROGRESS.md)。

### 质量判定口径

- **执行状态**：记录生成成功、失败、超时、受阻或跳过；生成成功率以全部用例为分母。
- **画质结论**：来自提示遵循、主体保真、结构合理、视觉质量、场景协调五个 1–5 分维度。**最低分 ≤2 判为 `BAD`，为 3 判为 `REVIEW`，≥4 判为 `PASS`**。雷达均分和坏例率按成功裁判的用例统计；看板「待复核」同时收录生成成功但未取得画质结论的用例。
- **营销辅助评估**：巡检控制台和现场实测均默认关闭。启用后在同一次裁判请求中附带 1–5 分营销评分与建议；客观画质结论仍由五维评分计算，巡检批次辅助评分保存在 `assessments.json`。
- **离线交付**：看板使用原生 SVG 与浏览器 API，相对资源路径，断网亦可打开；可用的 Midscene HTML 会本地归档至批次的 `replays/`。

<details>
<summary><strong>展开查看 10 组扩展靶场样本（LAB-06 至 LAB-15）</strong></summary>

默认 `demo` 与 `lab` 执行 `LAB-01` 至 `LAB-05`。可在 Web 控制台按需勾选扩展项，或通过 `--case` 指定：

```powershell
npm.cmd run demo -- --case LAB-08,LAB-10,LAB-15
```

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

</details>

<p align="center">
  <img src="./assets/readme/section-start.svg" width="100%" alt="03 快速开始与现场实测：零额度在线体验与本地三步启动">
</p>

### 1. 在线直接体验（无需安装）

- **互动工作台**：打开 [PG-DEMO-142](https://wcz2544.github.io/PixelGuard-AI/#/batches/PG-DEMO-142) 即可拖动奶白金边马克杯的卷帘，点击「待复核」从保温杯开始依次查阅 11 组内置样本。
- **现场实测（BYOK）**：支持选取本地图片，或一键载入 11 组示例及提示词。填写支持浏览器 CORS 的 OpenAI 兼容接口地址、视觉模型名和 API Key 后点击「开始评测」。
- **隐私说明**：浏览器将图片缩放至最长边 1024px 以内并直连所填接口；密钥仅驻留当前页面内存，刷新或离开即清除。模型调用可能计费，服务商需允许来自工作台的跨域请求。

### 2. 本地启动完整服务

环境要求：**Node.js 24** + PowerShell（Windows 下请使用 `npm.cmd` / `npx.cmd`）。

```powershell
npm.cmd ci
npx.cmd playwright install chromium
npm.cmd run web:start
```

打开 `http://127.0.0.1:3456`。也可运行：

- `npm.cmd run web:mock` — 在本地启动与 GitHub Pages 版相同的纯前端互动工作台。
- `npm.cmd run demo` — 生成标准靶场批次（生成成功 3/5，2 条通过、1 条画质坏例），双击终端打印的 `runs/<batchId>/index.html` 查看离线看板；复制整个批次目录即可携带图片与可用回放。

### 3. 本地靶场实时巡检与真机补评

参考 `.env.example` 配置本机 `.env` 或环境变量：使用 `DASHSCOPE_API_KEY` 或 `MIDSCENE_MODEL_API_KEY`（项目 `.env` 非空同名值优先），通过 `VLM_JUDGE_MODEL` 和 `MIDSCENE_MODEL_NAME` 分别指定裁判与定位模型；`MIDSCENE_RUN_DIR` 需使用仓库外路径。

```powershell
# 本地靶场实时巡检（默认串行 5 条用例，调用可能计费）
npm.cmd run lab
npm.cmd run lab -- --case LAB-06,LAB-07

# 美图设计室真机巡检与已有成图补评
npm.cmd run login
npm.cmd run real -- --case MT-01
npm.cmd run rejudge -- "runs/<batchId>"
```

- `login` 会打开可见 Chromium；扫码进入「AI 商品图」后回终端按回车，认证状态均保存在仓库外。
- `real` 默认只执行 `MT-01` 且每条用例最多提交一次生成；确认权益后可用 `--case MT-02,MT-03` 或 `--all` 扩大范围。遇到超时先在工作台核实任务状态。`MT-03` 报告并排呈现商品原图、参考场景图与生成图。
- `rejudge` 复用已有成图对未评分项调用实时模型并更新 JSON 与 HTML（`--force` 可重评已评分项），不请求美图生成。
- 真实批次和导出的 Midscene 回放仅作本机验收；对外分享请使用 Demo 批次或先审查图像与批次文件。

<details>
<summary><strong>开发校验、防泄密门禁与 Pages 部署</strong></summary>

```powershell
npm.cmd run gate:v2
npm.cmd run secrets:history
npm.cmd run web:build:pages
```

- `gate:v2` 依次检查 TypeScript、JSON Schema、单元与本地夹具集成测试、靶场回归、真实 Chromium 报告交互、中文路径迁移、防泄密检查，以及工作台类型、两个构建目标、现场实测拦截、Fastify API 和浏览器端到端流程。
- `secrets:history` 遍历各 Git 引用可达的历史提交（含已删除文件），需在完整 Git 历史下运行。
- CI 在 Ubuntu 与 Windows 使用本地夹具和请求拦截执行，无需模型密钥。
- `web:build:pages` 生成 `dist/pages/`；仓库 Settings 中将 Pages 来源设为 GitHub Actions 后，`main` 分支工作流会自动构建部署。

</details>

---

<p align="center">
  <a href="./SPEC.md">工程规格</a> · <a href="./docs/PROGRESS.md">里程碑进度</a> · <a href="./docs/DEMO_GUIDE.md">演示指南</a> · <a href="./LICENSE">MITNC-1.0 许可证</a>
</p>
