# Profile: config-toml v4

## 适用文件
`*.toml`，常见：`pyproject.toml` / `Cargo.toml` / `config.toml`

---

## Lint 工具链

| 工具 | 职责 | 命令 |
|------|------|------|
| taplo | 格式化 + 语法校验 | `taplo check {files}` |

**自动修复：**
```bash
taplo format {files}
```

**推荐 taplo.toml：**
```toml
[formatting]
indent_string = "  "
column_width = 100
reorder_keys = false
trailing_newline = true
```

---

## 编码规范

### 格式规范
```toml
# ✅ 标准 TOML 格式
[project]
name = "my-service"
version = "1.0.0"
description = "用户服务后端"

# 注释用 # 号
authors = ["Team <team@example.com>"]

# 数组（元素较少时内联）
tags = ["api", "backend", "python"]

# 数组（元素较多时分行）
dependencies = [
  "fastapi>=0.110.0",
  "pydantic>=2.0.0",
  "sqlalchemy>=2.0.0",
]
```

### pyproject.toml 规范
```toml
[build-system]
requires = ["hatchling"]
build-backend = "hatchling.build"

[project]
name = "my-service"
version = "1.0.0"
description = "用户服务"
readme = "README.md"
requires-python = ">=3.11"
dependencies = [
    "fastapi>=0.110.0",
    "uvicorn[standard]>=0.29.0",
    "pydantic>=2.0.0",
]

[project.optional-dependencies]
dev = [
    "ruff>=0.4.0",
    "black>=24.0.0",
    "pytest>=8.0.0",
    "pytest-cov>=5.0.0",
    "mypy>=1.10.0",
]

[tool.ruff]
line-length = 120
select = ["E", "F", "I", "N", "UP", "B", "C4", "SIM"]
ignore = ["D1"]

[tool.black]
line-length = 120
target-version = ["py311"]

[tool.mypy]
python_version = "3.11"
strict = true
ignore_missing_imports = true

[tool.pytest.ini_options]
testpaths = ["tests"]
addopts = "-v --tb=short"
```

### Cargo.toml 规范（Rust 项目）
```toml
[package]
name = "my-service"
version = "0.1.0"
edition = "2021"
authors = ["Team <team@example.com>"]
description = "Rust 微服务"

[dependencies]
tokio = { version = "1.38", features = ["full"] }
serde = { version = "1.0", features = ["derive"] }
serde_json = "1.0"

[dev-dependencies]
tokio-test = "0.4"

[profile.release]
opt-level = 3
lto = true
codegen-units = 1
```

---

## 禁止行为

- ❌ 禁止在 TOML 文件中硬编码密码、Token
- ❌ 禁止不固定关键依赖版本（使用 `>=` 或精确版本）
- ❌ `pyproject.toml` 禁止省略 `requires-python` 约束
