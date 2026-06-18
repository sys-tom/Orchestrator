# Python [MIN]
lint: `ruff check {f} --fix` → `black {f}` → `mypy {f} --ignore-missing-imports`
format: line-length=120
type: 所有函数必须有类型注解，禁止 `any`
api: 入参必须 Pydantic BaseModel，统一错误 `{"code","message","data"}`
db: 禁止字符串拼接 SQL，必须参数化查询
log: structlog 结构化，禁止 print
http: httpx.AsyncClient + timeout=10s + tenacity 重试
naming: snake_case 函数/变量，PascalCase 类，UPPER_SNAKE 常量
❌ 禁止: 裸 except, 无类型注解的公共函数, requests 库(用 httpx)
