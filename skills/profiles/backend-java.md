# Profile: backend-java v4

## 适用文件
`*.java`，检测标志：`pom.xml` / `build.gradle` / `build.gradle.kts`

---

## Lint 工具链

| 工具 | 职责 | 命令 |
|------|------|------|
| google-java-format | 格式化 | `google-java-format --dry-run {files}` |
| checkstyle | 代码风格检查（Google Style） | `checkstyle -f json -c google_checks.xml {files}` |
| SpotBugs | 静态 Bug 检测 | `mvn spotbugs:check` |
| OWASP dependency-check | 依赖安全扫描 | `mvn dependency-check:check` |

**自动修复：**
```bash
google-java-format -r {files}     # 格式化
mvn checkstyle:check               # 检查（Maven）
./gradlew checkstyleMain           # 检查（Gradle）
```

---

## 编码规范

### 命名
- 类名：`PascalCase`（`UserService`, `OrderRepository`）
- 方法/变量：`camelCase`（`findUserById`, `maxRetries`）
- 常量：`UPPER_SNAKE_CASE`（`MAX_RETRY_COUNT`）
- 包名：全小写，无下划线（`com.example.userservice`）

### 注解与文档
```java
// ✅ 所有 public 方法必须有 Javadoc
/**
 * Finds a user by their unique identifier.
 *
 * @param userId the unique identifier of the user
 * @return the user entity, or empty if not found
 * @throws IllegalArgumentException if userId is null
 */
public Optional<User> findById(Long userId) { ... }

// ✅ @Override 必须标注
@Override
public String toString() { ... }

// ✅ 禁止 raw type
List<String> names = new ArrayList<>();  // ✅
List names = new ArrayList();            // ❌
```

### Spring Boot 规范
```java
// ✅ 使用 constructor injection（可测试，不可变）
@Service
public class UserService {
    private final UserRepository userRepository;
    
    public UserService(UserRepository userRepository) {
        this.userRepository = userRepository;
    }
}

// ❌ 禁止 @Autowired field injection
@Autowired
private UserRepository userRepository;
```

### DTO 规范
```java
// ✅ 使用 record（Java 16+）
public record CreateUserRequest(
    @NotBlank @Email String email,
    @NotBlank @Size(min = 8) String password,
    @NotBlank String name
) {}

// ✅ 或使用 Lombok @Data（Java 8 兼容）
@Data
@Builder
public class UserResponse {
    private Long id;
    private String email;
    private String name;
}
```

### 异常处理
```java
// ✅ 自定义业务异常
public class BizException extends RuntimeException {
    private final String errorCode;
    private final int httpStatus;
    ...
}

// ✅ 统一异常处理
@RestControllerAdvice
public class GlobalExceptionHandler {
    @ExceptionHandler(BizException.class)
    public ResponseEntity<ErrorResponse> handleBiz(BizException ex) { ... }
}
```

### 数据库操作（JPA/MyBatis）
- 查询操作使用 `@Transactional(readOnly = true)`
- 写操作使用 `@Transactional`
- 禁止在 `@Transactional` 方法中调用 `Thread.sleep()` 或外部 HTTP

---

## 构建与测试

```bash
# Maven
mvn clean package -DskipTests
mvn test
mvn verify   # 包含集成测试

# Gradle
./gradlew clean build -x test
./gradlew test
./gradlew integrationTest
```

**测试规范：**
- 单元测试：JUnit 5 + Mockito，命名 `{Class}Test.java`
- 集成测试：`@SpringBootTest`，命名 `{Class}IT.java`
- 使用 `@ExtendWith(MockitoExtension.class)` 而非 `@RunWith`
- 测试方法命名：`should_{expectedBehavior}_when_{condition}`
