# Session Template — Dev Agent
# 新建 Composer 会话，粘贴此模板，再粘贴 handoff.json 内容

## 启动（第一步，一次调用拿到所有启动信息）
```
skill_bootstrap("dev")
```
→ 返回内容：
  - kernel: KERNEL规则全文
  - role_card: Dev角色职责
  - meta: {primary_backend, primary_frontend, stacks}
  - profiles_to_load: 需要加载的profile列表

## 第二步：按列表加载profile
```
skill_get_profile("backend-python", "min")   ← 示例，按profiles_to_load执行
```

## 第三步：了解现有代码
```
query_index("feature_name")    ← 找相关文件（不读原文）
get_context("src/xxx.py")      ← 写代码前了解目标文件
```

## 改动后必须执行（每个文件）
```
lint_check_file("path", fix=true)
index_file("path")
```

## 输出 dev-result.json
```json
{
  "pipeline_id": "pl-xxx",
  "status": "passed",
  "changed_files": [
    { "path": "src/api/auth.py", "action": "created", "lint_status": "passed" }
  ],
  "lint_summary": { "total_errors": 0, "tools_used": ["ruff", "black"] },
  "index_updated": true
}
```
完成后调用 `update_task_status(passed)` 然后关闭会话。
