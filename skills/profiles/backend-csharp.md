# Profile: backend-csharp v4

## 适用文件
`*.cs`，检测标志：`*.csproj` / `*.sln`

---

## Lint 工具链

| 工具 | 职责 | 命令 |
|------|------|------|
| dotnet format | 格式化 + 代码风格 | `dotnet format --verify-no-changes` |
| Roslyn Analyzers | 内置静态分析（随 .NET SDK 提供） | 集成在 `dotnet build` 中 |
| SonarAnalyzer.CSharp | 扩展静态分析（可选） | NuGet 包，集成构建 |

**自动修复：**
```bash
dotnet format                    # 修复格式问题
dotnet format --fix-analyzers    # 修复 analyzer 警告
```

---

## 编码规范

### Nullable Reference Types
```csharp
// ✅ 项目启用 nullable
// <Nullable>enable</Nullable> in .csproj

// ✅ 正确处理可空
public string? FindName(int id)
{
    return _cache.TryGetValue(id, out var name) ? name : null;
}

// ❌ 忽略 null 警告（null-forgiving operator 仅在确定非空时使用）
var result = GetValue()!.ToString(); // 需要有充分理由
```

### 异步规范
```csharp
// ✅ 全链路 async/await
public async Task<User> GetUserAsync(int id, CancellationToken ct = default)
{
    return await _repository.FindByIdAsync(id, ct);
}

// ❌ 禁止阻塞调用
var user = GetUserAsync(id).Result;    // 可能导致死锁
var user = GetUserAsync(id).GetAwaiter().GetResult();  // 同上
```

### 命名规范
- 类/接口/枚举：`PascalCase`
- 方法/属性：`PascalCase`
- 局部变量/参数：`camelCase`
- 私有字段：`_camelCase`（下划线前缀）
- 接口：`IService`（`I` 前缀）
- 常量/静态只读：`PascalCase`

### 依赖注入
```csharp
// ✅ Constructor injection（ASP.NET Core 推荐）
public class OrderService
{
    private readonly IOrderRepository _repository;
    private readonly ILogger<OrderService> _logger;

    public OrderService(IOrderRepository repository, ILogger<OrderService> logger)
    {
        _repository = repository;
        _logger = logger;
    }
}
```

### DTO 使用 record
```csharp
// ✅ 不可变 DTO
public record CreateOrderRequest(
    [Required] int CustomerId,
    [Required] [MinLength(1)] List<OrderItem> Items
);

public record OrderResponse(int Id, string Status, decimal Total);
```

### API Controller 规范
```csharp
[ApiController]
[Route("api/v1/[controller]")]
[Produces("application/json")]
public class OrdersController : ControllerBase
{
    [HttpPost]
    [ProducesResponseType(typeof(OrderResponse), StatusCodes.Status201Created)]
    [ProducesResponseType(typeof(ProblemDetails), StatusCodes.Status400BadRequest)]
    public async Task<IActionResult> Create([FromBody] CreateOrderRequest request, CancellationToken ct)
    {
        ...
    }
}
```

### EF Core 规范
```csharp
// ✅ 查询使用 AsNoTracking
var users = await _context.Users
    .AsNoTracking()
    .Where(u => u.IsActive)
    .ToListAsync(ct);

// ✅ 写操作使用跟踪
var entity = await _context.Users.FindAsync(id);
entity!.Name = newName;
await _context.SaveChangesAsync(ct);
```

---

## 构建与测试

```bash
# 构建
dotnet build --configuration Release

# 测试
dotnet test --configuration Release --no-build

# 发布
dotnet publish --configuration Release --output ./publish
```

**测试规范：**
- 测试框架：xUnit + Moq + FluentAssertions
- 命名：`{Method}_Should{Expected}_When{Condition}`
- 集成测试使用 `WebApplicationFactory<Program>` + 测试数据库
- 使用 `IClassFixture` 共享测试资源
