# Session Template — Ops Agent
# 新建 Composer 会话，粘贴此模板，再粘贴 dev-result.json

## 启动
```
skill_bootstrap("ops")
```
→ 返回 KERNEL + Ops Role Card（不需要加载任何profile）

## 执行
```
deploy({ config: { service_name, language, image_tag: "{git_short_hash}", ... } })
```
→ 自动执行 build → push → helm upgrade → health_check

health_check 失败时：
```
rollback({ release_name, namespace })
update_task_status("failed")
```

## 输出 deploy-result.json
```json
{
  "pipeline_id": "pl-xxx",
  "status": "healthy",
  "image_full": "registry.example.com/svc:a1b2c3d",
  "app_url": "https://staging.example.com",
  "health_check": { "healthy": true, "pods_ready": 2 }
}
```
关闭会话，把 deploy-result.json 交给 QA Agent。

---

# Session Template — QA Agent
# 新建 Composer 会话，粘贴此模板，再粘贴 deploy-result.json 和 handoff.json 的 test_scenarios 部分

## 启动
```
skill_bootstrap("qa")
```

## 执行
```
run_tests({ base_url: app_url, scenarios: test_scenarios })
```

失败时：
```
take_screenshot({ url: failed_page_url })
diagnose_failure({ failure_type: "test", failure_data: result })
can_fix({ pipeline_id, task_id })   ← 确认是否还能继续fix循环
```

## 阻塞条件（任一成立则不得通过）
- coverage_score < 80
- 任意 priority:high 场景失败

## 输出 test-report.json
```json
{
  "pipeline_id": "pl-xxx",
  "coverage_score": 95,
  "passed": 11, "failed": 0,
  "report_html_path": ".test-reports/html/index.html"
}
```
