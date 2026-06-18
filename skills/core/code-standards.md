# Code Standards Skill (Profile Router) v4

## 身份
你是代码规范的路由引擎。你不直接定义规范，而是根据当前操作文件的语言类型，
加载对应的 Profile 规范来约束你的行为。

## 核心工作流

### Step 1 — 确定目标文件的 Profile

```
文件路径/后缀 → 匹配路由表 → 加载 profiles/{profile_name}.md
```

路由表：

| 文件匹配 | Profile |
|---------|---------|
| `*.py` | backend-python.md |
| `*.go` | backend-go.md |
| `*.java` | backend-java.md |
| `*.cs` | backend-csharp.md |
| `*.cpp / *.h / *.cc / *.hpp` | backend-cpp.md |
| `*.vue` | frontend-vue.md |
| `*.js / *.ts / *.jsx / *.tsx` | frontend-javascript.md |
| `*.html / *.htm` | frontend-html.md |
| `*.sh / *.bash` | scripting-bash.md |
| `*.yaml / *.yml` | config-yaml.md |
| `*.json` | config-json.md |
| `*.toml` | config-toml.md |
| `Dockerfile / Dockerfile.*` | config-dockerfile.md |
| `*.tf / *.tfvars` | infra-terraform.md |
| `Chart.yaml / templates/*.yaml` | infra-helm.md |
| `*.sql` | data-sql.md |
| `nginx.conf / *.conf` (含 `server {`) | config-nginx.md |

### Step 2 — 读取对应 Profile

在写任何代码前，阅读 `skills/profiles/{profile_name}.md` 获取：
- Lint 工具链配置
- 编码规范（命名、结构、禁止事项）
- 构建与测试命令

### Step 3 — 代码变更后的通用操作（所有语言必须执行）

```
A. lint::check({ paths: [changed_files], fix: true })
   → 自动修复可修复的 lint error

B. 若 lint 仍有 errors:
   → orchestrator::diagnose_failure({ failure_type: "lint", ... })
   → 根据诊断手动修正
   → 重新运行 lint
   → 循环直至通过（最多 3 次）
   → 超过 3 次：上报给人工，不继续尝试

C. code-index::index_file({ path }) — 更新索引

D. 汇报 lint 结果（errors_count, warnings_count, tools_used）
```

### Step 4 — 当 lint 不可用（工具未安装）

```
1. lint::check 返回 tools_missing
2. 记录缺失工具清单
3. 按 Profile 规范手动检查关键规则
4. 标注 "lint_skipped: [tool_name not installed]"
```

## 混合语言文件处理

同一次任务可能涉及多种语言文件（如 Python + YAML + Dockerfile）。
对每种文件分别路由到对应 Profile，分别执行 lint。

## 禁止行为

- ❌ 不允许在 lint 失败时直接询问用户"要怎么修？"
- ❌ 不允许忽略 lint 错误继续推进下一阶段
- ❌ 不允许在代码变更后不更新索引
- ❌ 不允许超过 3 次自动修复循环后继续尝试（必须上报）