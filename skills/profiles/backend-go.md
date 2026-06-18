# Profile: backend-go v4

## 适用文件
`*.go`，检测标志：`go.mod` / `go.sum`

---

## Lint 工具链

| 工具 | 职责 | 命令 |
|------|------|------|
| golangci-lint | 综合静态分析（集成 50+ linter） | `golangci-lint run --out-format=json` |
| gofmt | 格式化 | `gofmt -l {files}` |
| goimports | import 排序 + 格式化 | `goimports -l {files}` |
| go vet | 语义静态分析 | `go vet ./...` |

**自动修复：**
```bash
gofmt -w {files}
goimports -w {files}
golangci-lint run --fix
```

**推荐 .golangci.yml 配置：**
```yaml
linters:
  enable:
    - gofmt
    - goimports
    - govet
    - errcheck
    - staticcheck
    - gosimple
    - unused
    - bodyclose
    - noctx
    - exhaustive
linters-settings:
  goimports:
    local-prefixes: "github.com/{your-org}"
```

---

## 编码规范

### 错误处理
```go
// ✅ 必须处理每个 error
result, err := someFunc()
if err != nil {
    return fmt.Errorf("someFunc failed: %w", err)
}

// ❌ 禁止忽略 error
result, _ = someFunc()
```

### Context 传递
- 所有涉及 I/O 的函数第一个参数必须是 `context.Context`
- 禁止在 goroutine 中使用已取消的 context

### 公共函数文档
```go
// CreateUser creates a new user in the system.
// It returns an error if the email is already taken.
func CreateUser(ctx context.Context, req CreateUserRequest) (*User, error) {
```

### 结构体字段排列
按字段大小降序排列，避免内存对齐 padding：
```go
// ✅ 大字段在前
type Event struct {
    Timestamp time.Time  // 24 bytes
    UserID    int64      // 8 bytes
    EventType int32      // 4 bytes
    Active    bool       // 1 byte
}
```

### 避免 init()
优先使用显式初始化函数（`NewXxx()`），避免隐式的 `init()` 副作用。

### 并发安全
- 并发访问共享状态使用 `sync.Mutex` 或 `sync/atomic`
- Channel 用于 goroutine 通信，mutex 用于状态保护
- 使用 `-race` 标志运行测试检测数据竞争

---

## 目录结构约定

```
{project}/
├── cmd/{service}/      # main package，程序入口
├── internal/           # 不对外暴露的包
│   ├── api/            # HTTP handler
│   ├── service/        # 业务逻辑
│   ├── repository/     # 数据访问
│   └── model/          # 数据结构定义
├── pkg/                # 可对外暴露的工具包
└── proto/              # protobuf 定义（如使用 gRPC）
```

---

## 构建与测试

```bash
# 构建
go build ./...

# 运行测试（含竞争检测）
go test ./... -v -race

# 覆盖率报告
go test -coverprofile=coverage.out ./...
go tool cover -html=coverage.out

# 静态分析
go vet ./...
golangci-lint run
```

**测试规范：**
- 表格驱动测试（Table-driven tests）是首选模式
- 使用 `testify/assert` 简化断言
- benchmark 测试使用 `testing.B`
- 集成测试使用 build tag：`//go:build integration`
