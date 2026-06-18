# Session Template — PM Agent
# 新建 Composer 会话，粘贴此模板作为首条消息，然后粘贴需求描述

## 启动（第一步，只需一次调用）
```
skill_bootstrap("pm")
```
→ 返回 KERNEL + PM Role Card + 本会话所需的全部规则
→ 不需要再调用 get_meta / skill_get_role / skill_recommend

## 你的任务
将需求描述转化为 `handoff.json`，然后关闭会话。

## 输出格式
```json
{
  "pipeline_id": "pl-{YYYYMMDD}-{feature}",
  "feature_name": "功能名",
  "languages_hint": ["python", "vue"],
  "user_stories": [
    {
      "id": "US-001",
      "title": "用户登录",
      "role": "未登录用户",
      "goal": "用邮箱密码登录",
      "value": "访问需认证的功能",
      "complexity": 3,
      "priority": "high",
      "acceptance_criteria": [
        {
          "id": "AC-001-01",
          "given": "用户已注册",
          "when": "输入正确邮箱和密码点击登录",
          "then": "跳转到 /dashboard，显示用户名"
        },
        {
          "id": "AC-001-02",
          "given": "用户已注册",
          "when": "输入错误密码",
          "then": "显示'密码错误'提示，不跳转"
        }
      ]
    }
  ],
  "test_scenarios": [
    {
      "id": "TC-001-01",
      "story_id": "US-001",
      "ac_ref": "AC-001-01",
      "name": "登录成功跳转首页",
      "page_url": "/login",
      "priority": "high",
      "steps": [
        { "action": "navigate", "value": "/login" },
        { "action": "fill", "selector": "[data-testid='email']", "value": "test@example.com" },
        { "action": "fill", "selector": "[data-testid='password']", "value": "Test1234!" },
        { "action": "click", "selector": "[data-testid='login-btn']" },
        { "action": "assert_url", "expected": "/dashboard" }
      ]
    }
  ],
  "api_contracts": [],
  "pages_to_implement": []
}
```

## 完成后
```
create_pipeline({ requirement: "..." })
create_task({ pipeline_id, title: "开发", agent: "dev", inputs: {handoff} })
```
然后关闭此会话，把 handoff.json 交给 Dev Agent。
