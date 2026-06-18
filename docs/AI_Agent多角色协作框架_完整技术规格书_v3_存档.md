# AI Agent 多角色协作框架 — 完整技术规格书 (v3 存档)

> 版本: v3.0  
> 状态: **已归档** — 当前生产版本为 v4，请参阅 `AI_Agent多角色协作框架_v4_通用多语言版.md`

---

## v3 → v4 迁移说明

| 变更点 | v3 做法 | v4 做法 |
|--------|---------|---------|
| 语言支持 | 写死 Vue + Python | 通用多语言（17 种技术栈） |
| 规范定义 | 直接内嵌在 Skill 文件里 | 独立 Profile 机制，每种语言一个文件 |
| Lint 接口 | `check_frontend` / `check_backend` 两个工具 | 统一 `check`（自动按文件后缀路由） |
| Agent 划分 | 前端 Agent + 后端 Agent 分开 | 单一开发 Agent + 运行时 Profile 切换 |
| 技术栈识别 | 无，需手动告知 Agent | 自动扫描 + 生成 `.project-index/meta.json` |
| 新语言扩展 | 修改 Skill 文件核心逻辑 | 新建一个 Profile 文件即可，零侵入 |

## v3 核心架构回顾

v3 框架由以下组件构成（已被 v4 全部接替）：

- **前端 Agent Skill** — Vue 3 + TypeScript 专属，含 eslint/prettier 规范
- **后端 Agent Skill** — Python FastAPI 专属，含 ruff/black/mypy 规范
- **E2E Browser Tester Skill** — Playwright，与 v4 一致
- **Ops Deployer Skill** — Docker + Helm，与 v4 一致
- **Product Manager Skill** — 需求拆解，与 v4 一致

## 为何升级到 v4

v3 的最大限制在于 Skill 与语言深度耦合：
当团队引入 Go 微服务或 Java 服务时，必须重写整个开发 Agent Skill，成本极高。

v4 通过"框架内核 + 可插拔 Profile"解耦了这一问题：
框架核心（索引、lint 路由、流水线）完全语言无关，
新增语言只需添加一个 Profile 文件 + 在 MCP Server 路由表中注册，
其他所有 Agent 无需感知。
