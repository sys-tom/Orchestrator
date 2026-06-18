# Profile: backend-cpp v4

## 适用文件
`*.cpp` / `*.h` / `*.cc` / `*.cxx` / `*.hpp`，检测标志：`CMakeLists.txt` / `Makefile`

---

## Lint 工具链

| 工具 | 职责 | 命令 |
|------|------|------|
| clang-format | 格式化 | `clang-format --dry-run -Werror {files}` |
| clang-tidy | 静态分析 + 现代化改进 | `clang-tidy {files} -- -std=c++17` |
| cppcheck | 额外静态检测（内存泄漏等） | `cppcheck --enable=all --xml {files}` |
| valgrind | 运行时内存检测（CI 集成） | `valgrind --leak-check=full ./{binary}` |

**自动修复：**
```bash
clang-format -i {files}           # 格式化
clang-tidy {files} --fix -- ...   # 应用 tidy 建议
```

**推荐 .clang-format：**
```yaml
BasedOnStyle: Google
IndentWidth: 4
ColumnLimit: 120
PointerAlignment: Left
```

**推荐 .clang-tidy：**
```yaml
Checks: >
  clang-diagnostic-*,
  clang-analyzer-*,
  modernize-*,
  performance-*,
  readability-*,
  bugprone-*,
  cppcoreguidelines-*
WarningsAsErrors: "*"
```

---

## 编码规范

### 内存管理
```cpp
// ✅ 使用 smart pointer，禁止裸 new/delete
auto user = std::make_unique<User>(id, name);
auto conn = std::make_shared<Connection>(host, port);

// ❌ 禁止裸指针管理生命周期
User* user = new User(id, name);
delete user;
```

### RAII（Resource Acquisition Is Initialization）
```cpp
// ✅ 资源由构造函数获取，析构函数释放
class FileHandle {
public:
    explicit FileHandle(const std::string& path)
        : file_(std::fopen(path.c_str(), "r")) {
        if (!file_) throw std::runtime_error("Cannot open " + path);
    }
    ~FileHandle() { if (file_) std::fclose(file_); }
    // ... 禁止拷贝，允许移动
};
```

### 类型转换
```cpp
// ✅ 使用 C++ 风格转换
static_cast<int>(double_val)
dynamic_cast<Derived*>(base_ptr)
const_cast<char*>(const_str)

// ❌ 禁止 C 风格转换
(int)double_val
(char*)const_str
```

### 头文件
```cpp
// ✅ 使用 #pragma once（比 include guard 更简洁）
#pragma once

// ✅ 头文件包含顺序（每组之间空行分隔）
// 1. 对应的 .h 文件（若在 .cpp 中）
// 2. C 标准库头文件
// 3. C++ 标准库头文件
// 4. 第三方库
// 5. 项目内部头文件
```

### Namespace
```cpp
// ✅ namespace 内容不缩进
namespace myproject {
namespace utils {

class StringHelper {
public:
    static std::string trim(const std::string& s);
};

}  // namespace utils
}  // namespace myproject
```

### 现代 C++ 特性
- 使用 `auto` 推导类型（避免类型冗余）
- 使用范围 for 循环
- 使用 `constexpr` 替代 `#define` 常量
- 使用 `std::optional` 表达可能无效的返回值
- 使用结构化绑定（C++17）

---

## 构建与测试

```bash
# 配置（Debug）
cmake -B build -DCMAKE_BUILD_TYPE=Debug -DCMAKE_EXPORT_COMPILE_COMMANDS=ON

# 构建
cmake --build build --parallel $(nproc)

# 运行测试
cd build && ctest --output-on-failure

# 内存检测
valgrind --leak-check=full --error-exitcode=1 ./build/tests/unit_tests
```

**CMakeLists.txt 规范：**
```cmake
cmake_minimum_required(VERSION 3.20)
project(my_service VERSION 1.0.0 LANGUAGES CXX)

set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_CXX_EXTENSIONS OFF)

# 启用编译器警告
target_compile_options(my_lib PRIVATE -Wall -Wextra -Wpedantic -Werror)
```

**测试规范（Google Test）：**
```cpp
TEST(UserServiceTest, CreateUser_ShouldReturnUser_WhenValidInput) {
    MockUserRepository repo;
    UserService service(repo);
    
    EXPECT_CALL(repo, save(_)).WillOnce(Return(true));
    
    auto result = service.createUser("test@example.com");
    ASSERT_TRUE(result.has_value());
    EXPECT_EQ(result->email, "test@example.com");
}
```
