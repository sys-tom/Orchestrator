# AI Agent 多角色协作框架 v4

> Cursor / Kiro IDE · 单一 MCP Server · Token 最小化设计

---

## 快速导航

| 内容 | 路径 |
|------|------|
| 技术规格书 | `docs/AI_Agent多角色协作框架_v4_通用多语言版.md` |
| MCP 配置 | `config/mcp.json` |
| 行为约束 | `.cursorrules` |
| 通用规则 | `skills/kernel/KERNEL.md` |

---

## 目录结构

```
Orchestrator/
├── .cursorrules                   # 19行极简约束，每会话注入 ~228 tokens
├── config/
│   ├── mcp.json                   # 单一 MCP Server 注册
│   ├── agents.yaml                # Agent 角色 + context_budget 定义
│   ├── detection-rules.json       # 技术栈检测规则
│   └── session-templates/         # PM / Dev / Ops+QA 会话启动模板
├── skills/
│   ├── kernel/KERNEL.md           # 155行通用规则，所有Agent共用，加载一次
│   ├── roles/                     # 4个角色卡片，各~20行
│   │   ├── pm.role.md
│   │   ├── dev.role.md
│   │   ├── ops.role.md
│   │   └── qa.role.md
│   └── profiles/
│       ├── min/                   # 17个精简版，各~8行，日常使用
│       │   ├── backend-python.min.md
│       │   ├── frontend-vue.min.md
│       │   └── ... (17个语言)
│       └── *.md                   # 完整版，lint大量报错时按需加载
├── mcp-servers/
│   └── unified/                   # 唯一需要运行的 MCP Server
│       └── src/
│           ├── index.ts           # 入口 + handler 分发（45个工具）
│           ├── modules/
│           │   ├── code-index.ts  # 多语言索引（含硬性截断）
│           │   ├── lint.ts        # 多语言lint路由
│           │   ├── e2e-testing.ts # Playwright 测试
│           │   ├── deploy.ts      # Docker + Helm
│           │   ├── orchestrator.ts# 流水线状态管理
│           │   └── skill-loader.ts# 按需 Skill 服务
│           └── utils/
│               ├── logger.ts      # 结构化 stderr 日志
│               ├── executor.ts    # 异步进程执行（无 spawnSync）
│               └── validator.ts   # 入参校验
└── .project-index/
    └── meta.json                  # 技术栈扫描结果（自动生成）
```

---

## Token 设计原则

这是框架最核心的设计目标。每一层都有对应的节省机制：

### 1. Skills 按需加载（三层）

```
Layer 0  KERNEL.md         155行  ~1860 tokens  每会话加载一次，不重复
Layer 1  Role Card          20行   ~240 tokens   按角色加载，4选1
Layer 2  min profile         8行    ~96 tokens   按语言加载，日常用

最小配置合计：~2196 tokens（对比全量加载的 42000 tokens，节省 95%）
```

### 2. MCP 返回值硬性截断

所有数组返回都有上限，超出部分显示 `+N more` 而非截断丢弃：

| 返回类型 | 上限 | 超出处理 |
|---------|------|---------|
| `query_index` 结果 | 10条 | 硬截断 |
| `exports.functions[]` | 10个 | `+N more` |
| `exports.classes[]` | 8个 | `+N more` |
| `api_endpoints[]` | 8个 | `+N more` |
| `imported_by[]` | 5个 | `+N more` |
| `lint violations` | 20条（错误优先） | `+N more errors` |
| `build_log` / `deploy_log` | 尾部 3000 chars | 头部截断 |
| `fix_history` | 最近 5 轮 | 早期丢弃 |
| `e2e results` | 失败优先，20条 | 通过的只显示名称 |

### 3. 工具设计：细粒度胜于全量

| 场景 | 旧做法 | 新做法 | 节省 |
|------|--------|--------|------|
| 写代码前了解文件 | `get_file_summary`(350) + `find_usages`(150) | `get_context`(100) | -71% |
| 了解项目语言 | `get_meta`(120) | `get_meta`(30) | -75% |
| 查找相关文件 | `query_index`(4000) | `query_index`(300) | -92% |
| 查看流水线 | `get_pipeline_status`(800) | `get_pipeline_status`(60) | -92% |

### 4. 会话隔离（防止历史积累）

```
PM 会话  → handoff.json        → 关闭
Dev 会话 → dev-result.json     → 关闭
Ops 会话 → deploy-result.json  → 关闭
QA 会话  → test-report.json    → 关闭
```

角色间只传 JSON 文件，不传对话历史。每个会话上下文窗口从零开始。

---

## 快速开始

```bash
# 1. 安装依赖 + 编译
npm install
npm run build

# 2. 安装 Playwright 浏览器
npm run install:browsers

# 3. 配置环境变量
export KUBECONFIG=~/.kube/config
export DOCKER_REGISTRY=registry.example.com
export TEST_BASE_URL=https://staging.example.com

# 4. 在 Cursor 中配置 MCP
# 将 config/mcp.json 内容添加到 .cursor/mcp.json

# 5. 初始化项目索引（首次）
# 在 Cursor 对话中执行：
# detect_stacks() → index_all()
```

---

## 支持的语言（17种）

| 类别 | 语言 | min profile |
|------|------|-------------|
| 后端 | Python / Go / Java / C# / C++ | `backend-*.min.md` |
| 前端 | Vue 3 / JS+TS / HTML | `frontend-*.min.md` |
| 脚本 | Bash | `scripting-bash.min.md` |
| 配置 | YAML/K8s / JSON / TOML / Dockerfile / Nginx | `config-*.min.md` |
| IaC | Terraform / Helm | `infra-*.min.md` |
| 数据 | SQL | `data-sql.min.md` |

**新增语言：** 加一个 `profiles/min/backend-rust.min.md` 即可，零侵入其他文件。

---

## MCP 工具清单（45个）

**Skill Loader（5个）**
`skill_get_kernel` `skill_get_role` `skill_get_profile` `skill_list` `skill_recommend`

**Code Index（12个）**
`detect_stacks` `get_meta` `get_full_meta` `index_file` `index_all`
`query_index` `get_context` `get_file_summary` `search_symbol`
`get_dependency_graph` `remove_file` `list_exports` `find_usages`

**Lint（4个）**
`lint_check` `lint_check_file` `lint_get_profile` `lint_list_supported`

**E2E Testing（5个）**
`run_tests` `take_screenshot` `get_report` `get_coverage` `list_scenarios`

**Deploy（8个）**
`build_image` `push_image` `deploy` `rollback`
`health_check` `get_pods_status` `get_deploy_logs` `get_rollout_status`

**Orchestrator（11个）**
`create_pipeline` `create_task` `update_task_status` `record_fix_iteration`
`diagnose_failure` `get_pipeline_status` `get_task_status` `get_fix_history`
`can_fix` `list_pipelines` `finalize_pipeline`
