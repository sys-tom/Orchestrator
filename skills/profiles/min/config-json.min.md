# JSON [MIN]
lint: `jsonlint {f}` → `prettier --write {f}`
format: 2空格缩进，双引号，无尾随逗号
package.json: 必须有 build/test/lint 三个 scripts，指定 engines.node
tsconfig: strict:true 必须开启，禁止关闭 strictNullChecks
mcp.json: autoApprove 只放只读操作(get/list/query)
❌ 禁止: hardcode 密码/key, tsconfig 关闭 strict, package.json 缺 version
