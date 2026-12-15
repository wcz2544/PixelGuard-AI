# 工程注意事项

## PowerShell 的 npm 入口

PowerShell 可能先解析到 `npm.ps1` 并受执行策略拦截。命令统一使用 `npm.cmd` 和 `npx.cmd`。门禁由 Node.js 串行启动 npm 子命令，避免多层 Shell 对命令参数进行解析。

## 中文、空格与全角括号路径

Windows 沙箱曾在含中文和全角括号的工程目录出现权限异常。主工程统一使用纯英文短目录名 `PixelGuard-AI`，降低 Windows 工具链的路径风险。单测仍使用含中文、空格和全角括号的临时路径，M4 继续在这类路径执行 HTML 报告迁移验收。

代码使用 `fileURLToPath` 解析模块 URL，使用 `path.resolve` 或 `path.join` 拼接路径。子进程参数通过数组传递。测试路径使用 Node.js 24 支持的双引号 glob。[Node.js 测试运行器](https://nodejs.org/download/release/v24.15.0/docs/api/test.html#running-tests-from-the-command-line)

## Git 忽略规则与已跟踪文件

`.gitignore` 对 Git 已跟踪文件无效，已暂存快照也可能不同于工作树。提交前运行 `npm.cmd run secrets:check` 检查 Git 索引内容和已跟踪文件的工作树内容。命中时依据路径、行号和规则名定位。任一密钥实际暴露时按密钥供应方流程撤销或轮换。

## 防泄密规则与测试样例的自检

门禁脚本和测试文件入索引后也会被扫描。完整私钥头的正则字面量、认证状态字段的正则字面量和同一行内的模拟私钥头曾触发自检误报。用拆分字符串在运行时构造正则和样例，识别 Playwright 认证状态时要求两个字段均为数组。回归测试把脚本和测试文件一起暂存，再跑门禁确认两者通过扫描。

## 美图设计室 Roboneo 联调

- 旧工作台用 Midscene 点击上传入口时，先监听 Playwright 的 `filechooser` 事件。视觉推理通常需要 6 至 10 秒，原有 5 秒等待会在点击前结束。为文件选择器设置独立的 45 秒超时，定位失败时撤销监听。
- 对话式 Agent 会在表单和会话中复用商品原图、参考图的上传预览。等预览地址稳定后记录全页图片的 `currentSrc` 和 `src`（含 `blob:`、`data:`），发送前再补录一次。轮询时排除这些地址、表单和模板区域，同时检查图片原始尺寸及渲染尺寸，过滤头像和缩略图。保存前复核图片来源和可见性。
- 右侧画布可能被「快捷生成功能上线啦」等引导层遮挡。优先提取对话流中的 `img.roboneo-ui-BaseMediaRenderer-image`，检查上传文件名、渲染宽度、原始尺寸、提交前快照及连续轮询的 `currentSrc`。优先下载源图，JPEG 和 WebP 按原始尺寸转为 PNG，保留图中已有的水印。缺少纯净图时依次尝试普通高清图和画布，画布取样前尝试关闭可识别的非登录引导层。

## Qwen 多模态裁判超时与本地重评

- Antigravity 联调 `qwen3.8-max` 时，默认思考模式使一次大图结构化评判超过 60 秒并触发 `JUDGE_TIMEOUT`。同一次联调中，显式设置 `enable_thinking: false` 后，单次评判耗时为 2.8 秒。Qwen 裁判现显式关闭思考，并将默认超时设为 90 秒。
- 已有生成图时运行 `npm.cmd run rejudge -- runs/<batchId>`，以当前 Qwen 配置补评并刷新批次中的 `runs.json` 和 `index.html`。默认补评执行成功、有成图且裁判未成功的记录。追加 `--force` 可重评所有执行成功且有图的记录。重评只向配置的 VLM 发送批次内图片和提示词，不启动美图浏览器，也不调用生图，因此无需再次消耗美图积分。
