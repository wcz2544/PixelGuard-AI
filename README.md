# PixelGuard AI

PixelGuard AI 面向 AIGC 商品图流程的自动化测试与坏例巡检。V1 计划追踪从页面执行、成图捕获到五维图像裁判的每次尝试。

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

蓝色节点对应当前 M1 已实现的数据契约。当前代码范围仅为 M1 工程底座、数据契约、配置与本地门禁。靶场、自动化适配及捕获、裁判调用、demo 回放、静态报告和美图真实联调均属后续里程碑。

## 本地校验

安装 Node.js 24，在仓库根目录打开 PowerShell。

```powershell
npm.cmd install
npm.cmd run gate
```

门禁依次执行 TypeScript 类型检查、JSON Schema 漂移检查、单元测试和 Git 防泄密检查。防泄密检查需要本地 Git 仓库，会检查暂存内容和已跟踪文件。修改 Zod 契约后运行 `npm.cmd run schema:generate` 更新 JSON Schema。运行 M1 门禁无需模型密钥。

参见 [V1 规格](SPEC.md)、[里程碑进度](docs/PROGRESS.md) 和 [工程注意事项](docs/PITFALLS.md)。
