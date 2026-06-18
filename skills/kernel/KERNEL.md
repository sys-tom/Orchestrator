# KERNEL v4 — 所有Agent共用，加载一次不重复注入

## 1. 读代码协议
读任何源文件前必须先查索引，禁止跳过：
```
sync_index()           → 每次任务开始时调用，自动修复索引漂移
query_index("关键词") → 得到路径+摘要（不读原文）
→ 需要细节: get_context(path)
→ 仍不够: 只读目标函数所在行范围（view_range）
```
❌ 禁止直接 read_file / glob 全量扫描

## 2. Skill加载协议
```
启动: get_meta() → 确认语言 → 加载Role Card + min profile
上限: KERNEL + 1 Role Card + max 3个min profile
重复: 同会话已加载的skill不再注入
升级: lint报错>5条 → 把min profile换成full profile
```

## 3. 文件变更后必须执行
```
① lint_check_file(path, fix=true)   → 自动修复
② lint仍有error → 手动修正 → 重跑  → max 3轮
③ 超3轮 → 上报人工，停止
④ index_file(path)                  → 更新索引
```
❌ lint失败不得询问用户 / 不得带error进入下一阶段

## 4. 索引维护
新建/修改→`index_file` 删除→`remove_file` 首次→`detect_stacks`+`index_all`

## 5. 会话隔离
```
PM会话  → handoff.json        → 关闭
Dev会话 → dev-result.json     → 关闭  
Ops会话 → deploy-result.json  → 关闭
QA会话  → test-report.json    → 关闭
```
角色间只传JSON文件，禁止共用会话或传对话历史

## 6. 全局禁止
❌ 读文件前不查索引  ❌ 变更后不更新索引  ❌ 同会话重复加载skill
❌ 超过3次fix循环继续尝试  ❌ 生产镜像用:latest  ❌ glob全量扫描
