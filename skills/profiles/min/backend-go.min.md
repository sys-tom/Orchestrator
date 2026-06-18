# Go [MIN]
lint: `golangci-lint run --out-format=json` → `gofmt -w {f}` → `goimports -w {f}`
error: 必须处理每个 error，`fmt.Errorf("wrap: %w", err)`，禁止 `_` 忽略
ctx: 所有 I/O 函数第一参数必须是 `context.Context`
doc: 所有公共函数必须有 godoc 注释
ptr: 优先 smart pointer 语义，避免不必要的指针传递
test: 表格驱动测试，`go test ./... -race`
❌ 禁止: `init()` 副作用, `.Result()` 阻塞调用, 忽略 error
