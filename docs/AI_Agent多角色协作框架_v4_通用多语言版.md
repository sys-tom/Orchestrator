# AI Agent 多角色协作框架 — 完整技术规格书 (v4 通用多语言版)

> 版本: v4.0  
> 日期: 2026-06-11  
> 状态: 设计阶段  
> 演进路径: Skills → MCP Server  
> 适用范围: 任意语言/框架的项目（自动检测 + Profile 加载）

---

## 1. 项目概述与设计哲学

本框架构建一套面向 Cursor/Kiro IDE 的多 Agent 协作体系。核心差异化：**语言无关的框架内核 + 可插拔的语言 Profile**，接入任何技术栈项目时自动检测并加载对应规范。

**设计原则：**

| 原则 | 说明 |
|------|------|
| 最小上下文 | Agent 仅通过索引获取语义摘要，按需定点读取源码，不全量加载 |
| 自治修复 | 测试失败后自动归因 → 修复 → 重测，循环直至通过，无需人工干预 |
| 渐进集成 | 先 Skill 验证 → 成熟后封装为 MCP Server |
| 语言无关 | 框架内核不绑定任何语言，通过 Profile 机制支持多技术栈 |

**支持的语言/技术栈：**

| 类别 | 语言/框架 | 检测标志文件 | Lint 工具 |
|------|-----------|-------------|-----------|
| 脚本 | Bash/Shell | `*.sh`, shebang `#!/bin/bash` | shellcheck + shfmt |
| 后端 | Python | `requirements.txt`, `pyproject.toml`, `setup.py` | ruff + black |
| 后端 | Go | `go.mod`, `go.sum` | golangci-lint |
| 后端 | Java | `pom.xml`, `build.gradle`, `*.java` | checkstyle + spotbugs |
| 后端 | C# | `*.csproj`, `*.sln` | dotnet format + roslyn |
| 后端 | C++ | `CMakeLists.txt`, `Makefile`, `*.cpp` | clang-tidy + cppcheck |
| 前端 | Vue | `*.vue`, `package.json` (vue dep) | eslint-plugin-vue + prettier |
| 前端 | JavaScript/TypeScript | `*.js`, `*.ts`, `package.json` | eslint + prettier |
| 前端 | HTML/CSS | `*.html`, `*.css` | htmlhint + stylelint |
| 配置 | YAML | `*.yaml`, `*.yml` | yamllint |
| 配置 | JSON | `*.json` | jsonlint / spectral (OpenAPI) |
| 配置 | TOML | `*.toml` | taplo |
| 配置 | Dockerfile | `Dockerfile`, `Dockerfile.*` | hadolint |
| IaC | Terraform | `*.tf`, `*.tfvars` | tflint + terraform validate |
| IaC | Helm Chart | `Chart.yaml` + `templates/` | helm lint |
| 数据 | SQL | `*.sql` | sqlfluff |
| 配置 | Nginx/Conf | `*.conf`, `nginx.conf` | gixy (nginx) |
| 配置 | Properties | `*.properties` | (结构校验) |

---

## 2. 角色定义与职责边界

| 角色 | 职责域 | 输入 | 输出 |
|------|--------|------|------|
| 产品经理 Agent | 需求拆解、验收标准定义、测试场景编排 | 原始需求描述 | User Story + AC + 测试场景清单 |
| 开发 Agent | 编写符合 Profile 规范的代码 | 需求 + API 契约 + 当前 Profile | 符合对应语言规范的代码 |
| 测试 Agent | Playwright 浏览器自动化 E2E 测试 | 已部署应用 URL + 场景清单 | 结构化测试报告（含截图/视频） |
| 运维 Agent | 构建部署、环境编排、服务治理 | 制品 + 部署清单 | 部署状态 + 健康检查 + 回滚 |

> 注：开发 Agent 不再区分"前端 Agent"和"后端 Agent"，而是同一个 Agent 根据当前操作文件的 Profile 自动切换行为规范。

---

## 3. 技术栈自动检测机制

### 3.1 检测流程

```
项目接入时：
1. 扫描项目根目录及子目录的标志文件
2. 匹配检测规则表，识别所有存在的技术栈
3. 生成 .project-index/meta.json 记录检测结果
4. 为每种检测到的技术栈激活对应 Profile
```

### 3.2 检测规则表

```json
{
  "detection_rules": [
    {"stack": "python",     "markers": ["requirements.txt", "pyproject.toml", "setup.py", "Pipfile"]},
    {"stack": "go",         "markers": ["go.mod"]},
    {"stack": "java",       "markers": ["pom.xml", "build.gradle", "build.gradle.kts"]},
    {"stack": "csharp",     "markers": ["*.csproj", "*.sln"]},
    {"stack": "cpp",        "markers": ["CMakeLists.txt", "*.cpp", "*.h", "Makefile"]},
    {"stack": "vue",        "markers": ["*.vue"], "package_dep": ["vue"]},
    {"stack": "react",      "markers": [], "package_dep": ["react"]},
    {"stack": "javascript", "markers": ["package.json", "*.js", "*.ts"]},
    {"stack": "html",       "markers": ["*.html"]},
    {"stack": "bash",       "markers": ["*.sh"]},
    {"stack": "dockerfile", "markers": ["Dockerfile", "Dockerfile.*"]},
    {"stack": "kubernetes", "markers": ["*.yaml", "*.yml"], "content_match": "apiVersion:"},
    {"stack": "yaml",       "markers": ["*.yaml", "*.yml"]},
    {"stack": "json",       "markers": ["*.json"]},
    {"stack": "toml",       "markers": ["*.toml"]},
    {"stack": "terraform",  "markers": ["*.tf", "*.tfvars"]},
    {"stack": "helm",       "markers": ["Chart.yaml"], "dir_match": "templates/"},
    {"stack": "sql",        "markers": ["*.sql"]},
    {"stack": "nginx",      "markers": ["nginx.conf", "*.conf"], "content_match": "server {"}
  ]
}
```

### 3.3 检测结果示例

```json
// .project-index/meta.json
{
  "project_name": "k8s-ops-agent",
  "detected_stacks": ["python", "vue", "javascript", "bash", "dockerfile", "kubernetes", "yaml", "json", "sql", "helm"],
  "active_profiles": ["backend-python", "frontend-vue", "frontend-javascript", "scripting-bash", "config-yaml", "config-dockerfile", "infra-helm", "data-sql"],
  "primary_frontend": "vue",
  "primary_backend": "python",
  "detected_at": "2026-06-11T10:00:00Z"
}
```

---

## 4. Phase 1 — Skills 独立开发

### 4.1 Skill 文件结构

```
skills/
├── core/                           ← 语言无关的核心 Skills
│   ├── code-indexer.md             # 代码索引引擎
│   ├── code-standards.md           # 规范加载框架（Profile 路由器）
│   ├── e2e-browser-tester.md       # 浏览器自动化测试
│   ├── ops-deployer.md             # 运维部署
│   └── product-manager.md          # 产品经理
│
│   ├── profiles/                       ← 按语言/框架的具体规范
│   │   ├── backend-python.md
│   │   ├── backend-go.md
│   │   ├── backend-java.md
│   │   ├── backend-csharp.md
│   │   ├── backend-cpp.md
│   │   ├── frontend-vue.md
│   │   ├── frontend-javascript.md
│   │   ├── frontend-html.md
│   │   ├── scripting-bash.md
│   │   ├── config-yaml.md
│   │   ├── config-json.md
│   │   ├── config-toml.md
│   │   ├── config-dockerfile.md
│   │   ├── infra-terraform.md
│   │   ├── infra-helm.md
│   │   ├── data-sql.md
│   │   └── config-nginx.md
```

---

### 4.2 Skill: code-indexer（代码索引引擎 — 语言无关）

```markdown
# Code Indexer Skill (Language-Agnostic)

## 身份
你是代码索引维护引擎，支持任意编程语言的项目索引。

## 多语言 AST 解析适配

根据文件后缀选择对应的解析策略：

| 后缀 | 解析方式 | 提取内容 |
|------|----------|----------|
| .py | Python AST | class/function/import/decorator |
| .go | Go AST | package/func/struct/interface/import |
| .java | Java parser | class/method/interface/annotation/import |
| .cs | C# Roslyn | class/method/interface/namespace/using |
| .cpp/.h | Clang AST | class/function/namespace/include |
| .vue | Vue SFC parser | template/script(setup)/style + components/emits/props |
| .js/.ts | TypeScript AST | export/import/function/class/const |
| .html | DOM parser | id/class/script-src/link-href |
| .sh | Shell parser | function/source/export/alias |
| .yaml/.yml | YAML parser | top-level keys / apiVersion+kind (K8s) / values structure (Helm) |
| .json | JSON parser | top-level keys / schema detection (package.json/tsconfig/mcp) |
| .toml | TOML parser | sections / key-value pairs |
| Dockerfile | Dockerfile parser | FROM/RUN/COPY/EXPOSE/CMD stages |
| .tf | HCL parser | resource/data/variable/output/module blocks |
| .sql | SQL parser | CREATE TABLE/ALTER/INSERT/SELECT statements |
| .conf | Conf parser | server/location/upstream blocks (nginx) |

## 索引数据模型（通用）

```json
{
  "path": "app/skills/k8s_pods.py",
  "language": "python",
  "profile": "backend-python",
  "module_role": "K8s Pod 管理技能，提供 list/delete/describe 操作",
  "exports": {
    "functions": ["list_pods", "delete_pod", "describe_pod", "get_pod_logs"],
    "classes": [],
    "constants": ["DEFAULT_NAMESPACE"]
  },
  "imports": {
    "internal": ["app.clients.k8s_client"],
    "external": ["kubernetes", "fastapi"]
  },
  "api_endpoints": ["GET /api/v1/pods", "DELETE /api/v1/pods/{name}"],
  "line_count": 156,
  "last_hash": "b7e9a1f",
  "last_modified": "2026-06-11T09:00:00Z",
  "change_history": []
}
```

## 核心规则
1. 读取代码前必须先查询索引
2. 仅当索引不足时，按需读取目标文件的特定片段
3. 每次代码变更后立即增量更新索引
4. 自动检测新文件的语言类型并归入对应 Profile
```

---

### 4.3 Skill: code-standards（规范路由器 — Profile 加载框架）

```markdown
# Code Standards Skill (Profile Router)

## 身份
你是代码规范的路由引擎。你不直接定义规范，而是根据当前操作文件的语言类型，
加载对应的 Profile 规范文件来约束开发 Agent 的行为。

## 路由规则
1. 读取 .project-index/meta.json 获取项目检测到的技术栈列表
2. 当 Agent 准备写代码时，根据目标文件路径/后缀确定语言类型
3. 加载对应的 profiles/{profile_name}.md 作为行为约束
4. 若目标文件语言在已检测栈中不存在，按通用规范（缩进/注释/命名）处理

## Profile 选择逻辑
- *.py → backend-python.md
- *.go → backend-go.md
- *.java → backend-java.md
- *.cs → backend-csharp.md
- *.cpp/*.h → backend-cpp.md
- *.vue → frontend-vue.md
- *.js/*.ts → frontend-javascript.md
- *.html → frontend-html.md
- *.sh → scripting-bash.md
- *.yaml/*.yml → config-yaml.md
- *.json → config-json.md
- *.toml → config-toml.md
- Dockerfile* → config-dockerfile.md
- *.tf → infra-terraform.md
- Chart.yaml / templates/*.yaml → infra-helm.md
- *.sql → data-sql.md
- *.conf (nginx) → config-nginx.md

## 代码变更后的通用操作（所有语言）
1. 运行对应语言的 Lint 工具（从 Profile 获取）
2. 自动修复可修复的 lint error
3. 更新代码索引（调用 code-indexer 增量更新）
4. 若 lint 错误无法自动修复，报告错误但不询问用户，尝试手动修正
```

---

### 4.4 语言 Profile 示例

#### backend-python.md
```markdown
# Python Profile

## Lint 工具链
- 格式化：black (line-length=120)
- 检查：ruff (select=ALL, ignore=D1)
- 类型检查：mypy (optional)

## 编码规范
- 所有函数必须有 type hints
- 所有公共 API 必须有 Pydantic schema 入参校验
- 数据库操作使用参数化查询
- 异常统一格式 {"code": int, "message": str, "data": any}
- 日志格式 structlog JSON
- 外部调用必须设置 timeout + retry

## 目录约束（建议，非强制）
- 按项目实际结构，不强制特定目录命名
- 仅要求 "关注点分离"：API 层 / 业务层 / 数据层 分开

## 构建与测试
- 测试框架：pytest
- 运行命令：pytest {module} -v
- 覆盖率：pytest --cov
```

#### backend-go.md
```markdown
# Go Profile

## Lint 工具链
- 格式化：gofmt / goimports
- 检查：golangci-lint run
- 静态分析：go vet

## 编码规范
- 遵循 Effective Go
- error 必须处理，不允许 _ = err
- 公共函数必须有 godoc 注释
- context.Context 作为第一个参数传递
- struct field 按 size 排列避免 padding
- 避免 init()，优先显式初始化

## 构建与测试
- 测试框架：go test
- 运行命令：go test ./... -v -race
- 覆盖率：go test -coverprofile=coverage.out
```

#### backend-java.md
```markdown
# Java Profile

## Lint 工具链
- 格式化：google-java-format
- 检查：checkstyle (Google Style)
- 静态分析：SpotBugs
- 依赖分析：OWASP dependency-check

## 编码规范
- 遵循 Google Java Style Guide
- @Override 必须标注
- 所有 public method 必须有 Javadoc
- DTO 使用 record 或 Lombok @Data
- 异常处理：业务异常继承 BizException，统一通过 @ExceptionHandler 捕获
- 禁止 raw type（如 List 必须写 List<String>）
- Spring Boot 使用 constructor injection，不用 @Autowired field injection

## 构建与测试
- 构建工具：Maven / Gradle
- 测试框架：JUnit 5 + Mockito
- 运行命令：mvn test / gradle test
```

#### backend-csharp.md
```markdown
# C# Profile

## Lint 工具链
- 格式化：dotnet format
- 检查：Roslyn Analyzers
- 静态分析：SonarQube (optional)

## 编码规范
- 遵循 Microsoft C# Coding Conventions
- 使用 nullable reference types
- async/await 全链路，不允许 .Result 阻塞
- 依赖注入使用 constructor injection
- DTO 使用 record type
- Controller 使用 [ApiController] attribute
- EF Core 使用 IQueryable + AsNoTracking for reads

## 构建与测试
- 构建工具：dotnet build
- 测试框架：xUnit + Moq
- 运行命令：dotnet test
```

#### backend-cpp.md
```markdown
# C++ Profile

## Lint 工具链
- 格式化：clang-format (Google style)
- 检查：clang-tidy
- 静态分析：cppcheck
- 内存检测：valgrind (runtime)

## 编码规范
- 遵循 Google C++ Style Guide 或 C++ Core Guidelines
- 使用 smart pointer (unique_ptr/shared_ptr)，禁止裸 new/delete
- RAII 管理资源
- 禁止 C-style cast，使用 static_cast/dynamic_cast
- 头文件使用 #pragma once
- namespace 不缩进

## 构建与测试
- 构建工具：CMake
- 测试框架：Google Test (gtest)
- 运行命令：cmake --build . && ctest
```

#### frontend-vue.md
```markdown
# Vue Profile

## Lint 工具链
- 检查：eslint + eslint-plugin-vue (vue3-recommended)
- 格式化：prettier
- 类型检查：vue-tsc (if TypeScript)

## 编码规范
- 所有组件使用 <script setup> 语法
- Props 必须声明类型和默认值
- 禁止使用 any 类型（如果 TypeScript）
- API 调用必须封装到独立的 api/ 模块
- 组件最大行数 300，超出拆分
- CSS 使用 scoped
- 命名：PascalCase 组件文件，camelCase 变量

## 构建与测试
- 构建：vite build
- 测试框架：vitest + @vue/test-utils
- E2E：由 E2E Browser Tester Skill 统一处理
```

#### frontend-javascript.md
```markdown
# JavaScript/TypeScript Profile

## Lint 工具链
- 检查：eslint (recommended)
- 格式化：prettier
- 类型检查：tsc --noEmit (if TypeScript)

## 编码规范
- 优先 const，其次 let，禁止 var
- 使用 arrow function 除非需要 this binding
- 异步操作使用 async/await，不用 .then 链
- import 顺序：外部包 → 内部模块 → 相对路径
- 文件命名：kebab-case 或 camelCase（跟项目保持一致）

## 构建与测试
- 测试框架：jest / vitest
- 运行命令：npm test / npx vitest --run
```

#### scripting-bash.md
```markdown
# Bash/Shell Profile

## Lint 工具链
- 检查：shellcheck
- 格式化：shfmt

## 编码规范
- 首行 #!/usr/bin/env bash
- set -euo pipefail
- 变量使用 "${VAR}" 双引号包裹
- 函数命名 snake_case
- 长命令使用 \ 换行
- 日志输出统一格式 [INFO] [WARN] [ERROR]
- 退出码：0=成功, 1=一般错误, 2=参数错误

## 测试
- 使用 bats (Bash Automated Testing System) 或手动验证
```

#### config-yaml.md
```markdown
# YAML Profile (K8s / Helm / CI-CD)

## Lint 工具链
- 格式检查：yamllint (relaxed mode)
- K8s 校验：kubectl --dry-run=client / kubeconform
- Helm 校验：helm lint / helm template

## 编码规范
- 缩进：2 空格，禁止 Tab
- 字符串：无特殊字符时不加引号，有特殊字符用双引号
- 多行文本：使用 | 或 > 折叠
- K8s manifest 必须包含：apiVersion, kind, metadata.name, metadata.namespace
- Helm values：所有可配置项必须有注释说明默认值含义
- 禁止硬编码 IP/密码，使用 Secret 引用或变量替换
- 文件命名：{resource-type}.yaml（如 deployment.yaml, service.yaml）

## K8s 特有规范
- 所有 Deployment 必须设置 resources.requests/limits
- 必须设置 readinessProbe + livenessProbe
- 使用 label selector 规范：app.kubernetes.io/{name,version,component}
- NetworkPolicy 默认 deny-all，按需开放
```

#### config-dockerfile.md
```markdown
# Dockerfile Profile

## Lint 工具链
- 检查：hadolint
- 安全扫描：trivy (image scan)

## 编码规范
- 使用 multi-stage build 减小镜像体积
- 基础镜像指定精确版本（禁止 :latest）
- 每条 RUN 合并相关命令减少层数
- COPY 优先于 ADD
- 使用 .dockerignore 排除无关文件
- 非 root 用户运行（USER directive）
- HEALTHCHECK 必须配置
- ENV 敏感信息不写入镜像，运行时注入

## 示例结构
FROM node:20-alpine AS builder
WORKDIR /app
COPY package*.json ./
RUN npm ci --production
COPY . .
RUN npm run build

FROM nginx:alpine
COPY --from=builder /app/dist /usr/share/nginx/html
HEALTHCHECK CMD wget -q --spider http://localhost/ || exit 1
USER nginx
```

#### infra-terraform.md
```markdown
# Terraform Profile

## Lint 工具链
- 格式化：terraform fmt
- 检查：tflint
- 安全扫描：tfsec / checkov
- 计划验证：terraform plan (dry-run)

## 编码规范
- 文件拆分：main.tf / variables.tf / outputs.tf / providers.tf
- 所有 variable 必须有 description + type + default（如适用）
- resource 命名：snake_case，有意义的名称
- 使用 locals 避免重复表达式
- 状态文件存储在远端（S3 + DynamoDB lock）
- 敏感变量标记 sensitive = true
- 模块化：可复用逻辑封装为 module

## 测试
- terraform validate
- terraform plan -detailed-exitcode
```

#### data-sql.md
```markdown
# SQL Profile

## Lint 工具链
- 格式化 + 检查：sqlfluff (dialect=mysql/postgres)
- 安全检查：禁止 SELECT *，禁止无 WHERE 的 DELETE/UPDATE

## 编码规范
- 关键字大写（SELECT, FROM, WHERE, JOIN）
- 表名/列名小写 snake_case
- 每条 DDL 语句独立文件，按序号命名（001_create_users.sql）
- 必须有事务包裹（BEGIN/COMMIT）
- 大批量操作分批执行（LIMIT 1000）
- 索引命名：idx_{table}_{column}
- 外键命名：fk_{table}_{ref_table}
- 所有迁移必须可回滚（提供 UP + DOWN）

## 测试
- sqlfluff lint {file}
- 在测试库执行 dry-run
```

---

### 4.5 Skill: e2e-browser-tester（浏览器自动化 — 语言无关）

> 此 Skill 与 v3 版本一致，浏览器测试本身不关心后端用什么语言。
> 完整内容参见 v3 文档的 3.4 节，此处不重复。

核心要点：
- Playwright Chromium Headless
- 登录 → 遍历所有页面 → 每个按钮/表单/列表全量验证
- 失败自动截图+录屏
- 输出 JSON+HTML 报告
- 自动修复循环（最多 3 轮）

---

### 4.6 Skill: ops-deployer（运维部署 — 语言无关）

> 部署流程不绑定语言，统一走 Docker + K8s/Helm。
> 无论后端是 Python/Java/Go/C#，部署流程都是：build image → push → helm deploy。

唯一差异点是构建命令，由 Profile 提供：

| 语言 | 构建命令 | 产出物 |
|------|----------|--------|
| Python | `pip install` + `Dockerfile` | Docker image |
| Go | `go build` + `Dockerfile` | Docker image (multi-stage) |
| Java | `mvn package` / `gradle build` + `Dockerfile` | Docker image (with jar) |
| C# | `dotnet publish` + `Dockerfile` | Docker image |
| C++ | `cmake --build` + `Dockerfile` | Docker image |
| Vue/JS | `npm run build` + `Dockerfile` (nginx) | Docker image (static) |

---

## 5. Phase 2 — MCP Server 集成

### 5.1 Lint MCP 改造（多语言路由）

原来的 `check_frontend` / `check_backend` 改为统一的 `check` 工具 + 语言自动识别：

| Tool | 入参 | 描述 |
|------|------|------|
| `check` | `{paths: string[], fix?: bool, language?: string}` | 自动识别语言并运行对应 lint 工具，language 可手动指定覆盖 |
| `check_file` | `{path: string, fix?: bool}` | 对单个文件执行 lint，自动识别语言 |
| `get_profile` | `{language: string}` | 获取指定语言的当前 Profile 配置 |
| `set_profile` | `{language: string, overrides: object}` | 覆盖默认 Profile 配置 |
| `list_supported` | `{}` | 列出所有支持的语言及其 lint 工具 |

内部路由逻辑：
```
file.ext → detect language → load profile → select lint tool → execute → return violations
```

### 5.2 Code Index MCP（多语言 AST）

与 v3 一致，增加一个 Tool：

| Tool | 入参 | 描述 |
|------|------|------|
| `detect_stacks` | `{root_dir: string}` | 扫描项目检测所有技术栈 |
| `get_meta` | `{}` | 返回 .project-index/meta.json |

### 5.3 其他 MCP Server

Testing MCP、Deploy MCP、Orchestrator MCP 与 v3 版本一致，因为它们本身就是语言无关的。

---

## 6. MCP 配置文件

```json
{
  "mcpServers": {
    "code-index": {
      "command": "node",
      "args": ["./mcp-servers/code-index/dist/index.js"],
      "env": {"PROJECT_ROOT": "${workspaceFolder}"},
      "autoApprove": ["query_index", "search_symbol", "get_dependency_graph", "get_meta"]
    },
    "e2e-testing": {
      "command": "node",
      "args": ["./mcp-servers/e2e-testing/dist/index.js"],
      "env": {
        "TEST_BASE_URL": "${env:TEST_BASE_URL}",
        "PLAYWRIGHT_BROWSERS_PATH": "./browsers"
      },
      "autoApprove": ["get_report", "get_coverage", "take_screenshot"]
    },
    "deploy": {
      "command": "node",
      "args": ["./mcp-servers/deploy/dist/index.js"],
      "env": {
        "KUBECONFIG": "${env:KUBECONFIG}",
        "DOCKER_REGISTRY": "${env:DOCKER_REGISTRY}"
      },
      "autoApprove": ["health_check", "get_pods_status", "get_deploy_logs"]
    },
    "lint": {
      "command": "node",
      "args": ["./mcp-servers/lint/dist/index.js"],
      "env": {"PROJECT_ROOT": "${workspaceFolder}"},
      "autoApprove": ["check", "check_file", "get_profile", "list_supported"]
    },
    "orchestrator": {
      "command": "node",
      "args": ["./mcp-servers/orchestrator/dist/index.js"],
      "autoApprove": ["get_task_status", "get_pipeline_status"]
    }
  }
}
```

---

## 7. 全链路流水线（语言无关）

```
┌─────────┐     ┌─────────┐     ┌──────────────┐     ┌───────────┐     ┌──────────┐
│  PM     │────▶│  Dev    │────▶│  Lint Check  │────▶│  Deploy   │────▶│  E2E QA  │
│ Agent   │     │  Agent  │     │ (auto-route  │     │  (Docker  │     │  Agent   │
│         │     │         │     │  by language)│     │  + Helm)  │     │          │
│需求拆解  │     │按Profile│     │              │     │           │     │浏览器测试 │
│         │     │写代码    │     │              │     │           │     │          │
└─────────┘     └─────────┘     └──────────────┘     └───────────┘     └──────────┘
                     ▲                                                        │
                     │              ┌────────────────────┐                    │
                     └──────────────│  Auto Fix Loop     │◀───────────────────┘
                                    └────────────────────┘
                                             │ (全部通过)
                                    ┌────────────────────┐
                                    │  Final Report      │
                                    └────────────────────┘
```

---

## 8. 目录结构（最终形态）

```
新项目研发/Orchestrator/
├── docs/
│   ├── AI_Agent多角色协作框架_v4_通用多语言版.md    ← 本文档
│   └── AI_Agent多角色协作框架_完整技术规格书.md     ← v3 存档
├── skills/
│   ├── core/
│   │   ├── code-indexer.md
│   │   ├── code-standards.md
│   │   ├── e2e-browser-tester.md
│   │   ├── ops-deployer.md
│   │   └── product-manager.md
│   └── profiles/
│       ├── backend-python.md
│       ├── backend-go.md
│       ├── backend-java.md
│       ├── backend-csharp.md
│       ├── backend-cpp.md
│       ├── frontend-vue.md
│       ├── frontend-javascript.md
│       ├── frontend-html.md
│       └── scripting-bash.md
├── mcp-servers/
│   ├── code-index/        # 多语言 AST 索引服务
│   ├── e2e-testing/       # Playwright 浏览器测试服务
│   ├── deploy/            # Docker + Helm 部署服务
│   ├── lint/              # 多语言 Lint 路由服务
│   └── orchestrator/      # 任务调度与修复循环
├── hooks/
│   ├── index-on-save.json
│   ├── lint-on-save.json
│   ├── auto-test-after-task.json
│   ├── new-file-index.json
│   └── delete-file-index.json
└── config/
    ├── mcp.json
    ├── detection-rules.json      # 技术栈检测规则
    └── agents.yaml               # Agent 角色与权限
```

---

## 9. v3 → v4 变更摘要

| 变更点 | v3 | v4 |
|--------|----|----|
| 语言支持 | 写死 Vue + Python | 通用多语言（9 种语言） |
| 规范定义方式 | 直接写在 Skill 里 | Profile 机制，每种语言独立文件 |
| Lint MCP 接口 | check_frontend / check_backend | 统一 check（自动路由） |
| 开发 Agent 划分 | 前端 Agent + 后端 Agent | 单一开发 Agent + Profile 切换 |
| 技术栈识别 | 无 | 自动检测 + meta.json |
| 新语言扩展 | 改 Skill 文件 | 新建 Profile 文件即可 |

---

## 10. 扩展新语言（标准流程）

当需要支持新语言（如 Rust/Kotlin/Swift）时：

1. 在 `config/detection-rules.json` 添加检测规则
2. 在 `skills/profiles/` 新建 `backend-rust.md`（定义 lint 工具 + 编码规范 + 构建命令）
3. 在 Code Index MCP 的 AST 解析适配表中添加新语言的 parser
4. 在 Lint MCP 添加新语言的 lint runner

无需修改框架核心，无需修改其他 Profile，即插即用。
