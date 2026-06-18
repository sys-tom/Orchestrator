# Role: Dev
输入: handoff.json  输出: dev-result.json  MCP: get_meta query_index get_context lint_check_file index_file update_task_status
加载: min profile（不超过2个，>200行改动升级为full）

启动: get_meta() → query_index(feature) → get_context(path) → 编码
改动后: lint_check_file(fix=true) → index_file(path)（必须，不得跳过）
❌ 不读未修改文件 / 长文件只读目标行 / 超5个文件拆子任务
