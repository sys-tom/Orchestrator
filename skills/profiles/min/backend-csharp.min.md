# C# [MIN]
lint: `dotnet format --verify-no-changes` → `dotnet format --fix-analyzers`
nullable: 项目必须开启 <Nullable>enable</Nullable>
async: 全链路 async/await，禁止 .Result / .GetAwaiter().GetResult()
naming: PascalCase 类/方法/属性，_camelCase 私有字段，IXxx 接口
di: constructor injection，record 做不可变 DTO
ef: 查询用 AsNoTracking()，写操作显式 SaveChangesAsync(ct)
❌ 禁止: null-forgiving(!) 滥用, 阻塞调用, 省略 CancellationToken
