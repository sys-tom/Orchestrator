# Profile: backend-python v4

## 适用文件
`*.py`，检测标志：`requirements.txt` / `pyproject.toml` / `setup.py` / `Pipfile`

---

## Lint 工具链

| 工具 | 职责 | 命令 |
|------|------|------|
| ruff | 代码检查（替代 flake8/isort/pyupgrade） | `ruff check {files} --output-format=json` |
| black | 格式化 | `black {files} --check --diff` |
| mypy | 类型检查（可选，强烈推荐） | `mypy {files} --ignore-missing-imports` |

**自动修复：**
```bash
ruff check {files} --fix    # 修复 ruff 可自动修复的问题
black {files}               # 格式化
```

**ruff 推荐配置（pyproject.toml）：**
```toml
[tool.ruff]
line-length = 120
select = ["E", "F", "I", "N", "UP", "ANN", "B", "C4", "SIM"]
ignore = ["D1", "ANN101", "ANN102"]

[tool.black]
line-length = 120
```

---

## 编码规范

### 类型注解
- 所有函数（包括私有函数）必须有参数和返回值类型注解
- 使用 `from __future__ import annotations` 支持 Python 3.9 以下的新式注解语法
- 集合类型使用 `list[str]` 而不是 `List[str]`（Python 3.10+）

### API 入参校验
- 所有 FastAPI / Flask endpoint 的入参必须使用 Pydantic BaseModel
- 禁止直接解析 `request.json()` 字典，必须通过 schema 验证

### 错误处理
```python
# ✅ 统一错误响应格式
raise HTTPException(
    status_code=400,
    detail={"code": "VALIDATION_ERROR", "message": "...", "data": None}
)

# ❌ 禁止直接返回裸字符串错误
return {"error": "something went wrong"}
```

### 数据库操作
- 禁止字符串拼接 SQL，必须使用参数化查询或 ORM
- 每个数据库操作必须有异常捕获和日志记录
- 长事务使用 `async with session.begin()` 显式管理

### 日志
```python
import structlog
logger = structlog.get_logger(__name__)

# ✅ 结构化日志
logger.info("user_login", user_id=user.id, ip=request.client.host)

# ❌ 禁止 print 或 f-string 拼接日志
print(f"User {user_id} logged in")
```

### 外部调用
- 所有 HTTP 调用必须设置 `timeout`（建议 10s）
- 必须有重试机制（使用 `tenacity`）
- 使用 `httpx.AsyncClient` 而非 `requests`（异步项目）

### 命名规范
- 函数/变量：`snake_case`
- 类：`PascalCase`
- 常量：`UPPER_SNAKE_CASE`
- 私有成员：`_single_leading_underscore`
- 文件：`snake_case.py`

---

## 目录结构约定

关注点分离（非强制，但推荐）：

```
{project}/
├── api/          # HTTP 路由层（FastAPI router / Flask Blueprint）
├── services/     # 业务逻辑层
├── repositories/ # 数据访问层
├── models/       # Pydantic schema + DB model
├── clients/      # 外部服务调用封装
└── utils/        # 工具函数
```

---

## 构建与测试

```bash
# 安装依赖
pip install -r requirements.txt

# 运行测试
pytest {module} -v

# 带覆盖率
pytest --cov={module} --cov-report=term-missing

# 类型检查
mypy {module} --ignore-missing-imports
```

**测试规范：**
- 测试文件放在 `tests/` 目录，命名 `test_{module_name}.py`
- 每个公共函数至少有 1 个 happy path 测试 + 1 个 error path 测试
- 使用 `pytest.fixture` 管理测试数据，不在测试函数内直接构造复杂数据
- 外部依赖（DB、HTTP）使用 mock，不依赖真实服务
