# PixelGuard AI 工程规范

## 角色与阶段

- Antigravity 负责架构决策、里程碑审查和独立复测。
- Codex `gpt-6.3-astra`（`xhigh`）参与联合设计。
- Codex `gpt-6.2-sol`（`high`）负责按任务单实现并验证。

[SPEC.md](SPEC.md) 维护 V1 方案、数据契约与里程碑边界。[docs/PROGRESS.md](docs/PROGRESS.md) 记录执行和验收证据。

## 开发与验收

- PowerShell 中一律使用 `npm.cmd` 和 `npx.cmd`。支持中文、空格和全角括号目录，文件采用 UTF-8。在 Node.js 中用 `path.resolve`、`path.join`、`fileURLToPath` 和 `pathToFileURL` 处理路径。
- 同一错误连续两轮修复仍未通过时，停止修改并报告复现命令、两次尝试和根因证据。严禁删除测试、放宽断言或吞掉异常。
- 本地提交前运行 `npm.cmd run gate`，检查类型、JSON Schema 漂移、单元测试与防泄密门禁。暂存新增文件后复跑门禁。
- 仅在明确授权时执行 `git push`。M1 仅在 `feat/m1-foundation` 上提交，`main` 合并和 `v0.1.0` 标签由 Antigravity 审查后安排。
- 真实密钥、浏览器认证状态和运行产物使用本机配置或仓库外目录。门禁命中只输出路径、行号和规则名。
