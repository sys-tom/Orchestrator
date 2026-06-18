# Java [MIN]
lint: `google-java-format -r {f}` → `mvn checkstyle:check`
di: 必须 constructor injection，禁止 @Autowired field injection
dto: Java 16+ 用 record，旧版用 @Data @Builder
naming: PascalCase 类，camelCase 方法/变量，UPPER_SNAKE 常量
tx: 查询加 @Transactional(readOnly=true)，禁止事务内 sleep/HTTP
error: 自定义 BizException + @RestControllerAdvice 统一处理
test: JUnit5 + Mockito，命名 should_{expected}_when_{condition}
❌ 禁止: raw type, @Autowired field, 事务内外部 HTTP 调用
