# TOML [MIN]
lint: `taplo check {f}` → `taplo format {f}`
pyproject: 必须有 requires-python，ruff line-length=120，mypy strict=true
cargo: edition="2021"，release profile 开启 lto=true
format: 2空格，数组元素少时内联，多时分行带尾随逗号
❌ 禁止: hardcode 密码, 省略 requires-python(pyproject), 不固定关键依赖版本
