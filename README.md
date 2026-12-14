# PixelGuard AI

PixelGuard AI 面向 AIGC 商品图流程的自动化测试与坏例巡检。当前 M2 在本地靶场执行用例，捕获成图，回放五维裁判结果，并保存每次尝试。

```mermaid
flowchart LR
    A["用例与运行模式"] --> B["目标适配与成图捕获"]
    B --> C["五维图像裁判"]
    B --> D["版本化运行记录"]
    C --> D
    D --> E["静态 HTML 报告"]
    classDef contract fill:#eaf3ff,stroke:#3e73b9,color:#162d48;
    class D contract;
```

## 离线体验

安装 Node.js 24，在仓库根目录打开 PowerShell。首次联网准备依赖和浏览器，已有匹配的 Chromium 缓存时会复用。

```powershell
npm.cmd ci
npx.cmd playwright install chromium
```

准备完成后可断网运行，无需配置 API Key。

```powershell
npm.cmd run demo
```

Demo 串行执行正常生成、布局漂移、结构坏图、生成超时和内容拦截五条用例。在终端查看中文摘要，双击 `runs/<batchId>/index.html` 查看报告。报告标有「模拟裁判 / OFFLINE REPLAY」，可并排查看原图和成图，按画质坏例、执行异常或通过筛选。标准批次生成成功 `3/5`，画质坏例率 `1/3`，分母为成功裁判的次数。保留整个批次目录即可在其他位置打开报告和图片。

在当前 PowerShell 中设置 `$env:PIXELGUARD_HEADED = '1'` 后运行 demo，可以观看 Chromium 操作靶场页面。

## 本地校验

准备以上依赖后，在仓库根目录运行门禁。

```powershell
npm.cmd run gate
```

门禁依次执行 TypeScript 类型检查、JSON Schema 漂移检查、快速单元测试、三轮浏览器冒烟测试和 Git 防泄密检查。防泄密检查需要本地 Git 仓库，会检查暂存内容和已跟踪文件。修改 Zod 契约后运行 `npm.cmd run schema:generate` 更新 JSON Schema。

## 后续里程碑

M3 待开发，计划接入美图、Midscene 视觉定位和百炼实时五维裁判。M4 待开发，计划增加五维雷达图、Bug 单复制和发布验收。

参见 [V1 规格](SPEC.md)、[里程碑进度](docs/PROGRESS.md) 和 [工程注意事项](docs/PITFALLS.md)。
