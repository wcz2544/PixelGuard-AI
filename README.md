# PixelGuard AI

PixelGuard AI 面向 AIGC 商品图流程的自动化测试与坏例巡检。本地靶场支持离线裁判回放，也支持 Midscene 视觉定位和实时五维裁判。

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

## 本地靶场实时巡检

确认百炼端点后，参考 `.env.example` 在本机 `.env` 或 PowerShell 环境变量中配置 `DASHSCOPE_BASE_URL` 和 `DASHSCOPE_API_KEY`。同名配置以项目 `.env` 的非空值为准。`VLM_JUDGE_MODEL` 默认为 `qwen3-vl-plus`。Midscene 默认复用百炼端点和密钥，也可以通过 `MIDSCENE_MODEL_*` 独立配置模型和端点。`MIDSCENE_RUN_DIR` 使用仓库外目录，默认位置见 `.env.example`。

```powershell
npm.cmd run lab
npm.cmd run lab -- --case LAB-01
npm.cmd run lab -- --case LAB-01,LAB-03
```

`lab` 默认串行执行全部 5 条用例。`--case` 可传一个编号或逗号分隔的编号列表。布局漂移用例 `LAB-02` 会在 Playwright 主选择器超时后调用 Midscene 进行视觉定位。生成成功的用例会将提示词和相关图片发给配置的模型裁判。在线模型调用可能产生费用。

批次的 `runs.json` 和 `index.html` 保存在 `runs/<日期>-lab-<随机编号>/`。报告以青绿色标示「实时多模态裁判 / LIVE VLM」，并显示裁判模型名。

## 美图设计室实测

美图真实页面联调待用户扫码登录后执行实测。首次实测请先手动登录，再单独运行 `MT-01`。

```powershell
npm.cmd run login
npm.cmd run real -- --case MT-01
```

`login` 打开有界面的 Chromium。手动扫码登录后，建议进入「AI 商品图」工作台，再回到终端按回车。登录过程只使用 Playwright。程序将 Cookie 和 IndexedDB 保存到仓库外，并使用新浏览器上下文验证登录态文件可读取。终端只显示当前页面主机和路径。`PIXELGUARD_AUTH_PATH` 可指定仓库外的绝对文件路径。若需要专用持久化浏览器配置，在登录和实测中都设置 `PIXELGUARD_MEITU_PERSISTENT=1`，目录默认为 `%LOCALAPPDATA%\PixelGuardAI\browser-profile\meitu`。

`real` 默认仅运行 `MT-01`（浅蓝纯色背景），打开可见浏览器以便观察。`PIXELGUARD_HEADED=0` 可切换为后台运行。`MEITU_ENTRY_URL` 可指定工作台入口，`MEITU_GENERATION_TIMEOUT_MS` 默认 `180000` 毫秒。确认权益和模型费用后，可显式运行 `npm.cmd run real -- --case MT-01,MT-02,MT-03` 或 `npm.cmd run real -- --all`。`MT-02` 使用文字生成场景，`MT-03` 使用自有参考场景图。

每条用例最多提交一次生成，并优先选择单张。若超时，请先在美图页面确认任务状态，再决定是否手动重跑。若收到 `AUTH_REQUIRED`，请重新运行 `npm.cmd run login`。Midscene 只用于需要视觉操作的工作台步骤，QwenJudge 只评分成功捕获的成图。结果保存到 `runs/<日期>-real-<随机编号>/` 的 `runs.json` 和 `index.html`。`MT-03` 报告并排展示商品原图、参考场景图和生成图。

## 本地校验

准备以上依赖后，在仓库根目录运行门禁。

```powershell
npm.cmd run gate
```

门禁依次执行 TypeScript 类型检查、JSON Schema 漂移检查、单元与集成测试、三轮离线浏览器冒烟测试和 Git 防泄密检查。M3 测试使用本地 mock 页面和 OpenAI 兼容 mock 服务，无需百炼密钥。防泄密检查需要本地 Git 仓库，会检查暂存内容和已跟踪文件。修改 Zod 契约后运行 `npm.cmd run schema:generate` 更新 JSON Schema。

## 后续里程碑

M4 计划增加五维雷达图、Bug 单复制和发布验收。

参见 [V1 规格](SPEC.md)、[里程碑进度](docs/PROGRESS.md) 和 [工程注意事项](docs/PITFALLS.md)。
