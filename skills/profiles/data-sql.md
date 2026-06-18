# Profile: data-sql v4

## 适用文件
`*.sql`，包括 DDL 迁移脚本、存储过程、查询文件

---

## Lint 工具链

| 工具 | 职责 | 命令 |
|------|------|------|
| sqlfluff | 格式化 + 语法检查 | `sqlfluff lint {files} --dialect {dialect}` |

**自动修复：**
```bash
sqlfluff fix {files} --dialect postgres   # 格式化修复
```

**推荐 .sqlfluff 配置：**
```ini
[sqlfluff]
dialect = postgres
templater = raw
max_line_length = 120

[sqlfluff:rules:layout.indent]
indent_unit = space
tab_space_size = 4

[sqlfluff:rules:capitalisation.keywords]
capitalisation_policy = upper

[sqlfluff:rules:capitalisation.identifiers]
capitalisation_policy = lower
```

**支持的 dialect：** `postgres`, `mysql`, `sqlite`, `bigquery`, `snowflake`, `mssql`

---

## 编码规范

### 关键字大写
```sql
-- ✅ SQL 关键字全大写
SELECT
    u.id,
    u.email,
    u.created_at
FROM users u
INNER JOIN orders o ON u.id = o.user_id
WHERE u.is_active = TRUE
  AND o.status = 'paid'
ORDER BY o.created_at DESC
LIMIT 100;

-- ❌ 小写关键字
select id, email from users where is_active = true;
```

### 命名规范
```sql
-- ✅ 表名：复数 snake_case
CREATE TABLE user_profiles (...);
CREATE TABLE order_items (...);

-- ✅ 列名：snake_case
user_id, created_at, is_active, first_name

-- ✅ 索引命名：idx_{table}_{column(s)}
CREATE INDEX idx_orders_user_id ON orders(user_id);
CREATE INDEX idx_users_email ON users(email);

-- ✅ 外键命名：fk_{table}_{ref_table}
ALTER TABLE orders
    ADD CONSTRAINT fk_orders_users
    FOREIGN KEY (user_id) REFERENCES users(id);

-- ✅ 唯一约束：uq_{table}_{column}
ALTER TABLE users
    ADD CONSTRAINT uq_users_email UNIQUE (email);

-- ✅ 主键：pk_{table}
ALTER TABLE users ADD CONSTRAINT pk_users PRIMARY KEY (id);
```

### 迁移文件命名（序号 + 描述）
```
migrations/
├── 001_create_users.sql
├── 002_create_orders.sql
├── 003_add_index_orders_user_id.sql
├── 004_add_column_users_phone.sql
└── ...
```

### UP + DOWN（可回滚迁移）
```sql
-- 001_create_users.sql

-- UP
BEGIN;

CREATE TABLE users (
    id          BIGSERIAL PRIMARY KEY,
    email       VARCHAR(255) NOT NULL,
    name        VARCHAR(100) NOT NULL,
    password_hash VARCHAR(255) NOT NULL,
    is_active   BOOLEAN NOT NULL DEFAULT TRUE,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX idx_users_email ON users(email);

COMMIT;

-- DOWN
BEGIN;
DROP TABLE IF EXISTS users CASCADE;
COMMIT;
```

### 事务使用
```sql
-- ✅ 所有 DDL 和重要 DML 使用事务
BEGIN;

UPDATE orders
SET status = 'shipped',
    updated_at = NOW()
WHERE id = 12345
  AND status = 'paid';

INSERT INTO order_events (order_id, event_type, created_at)
VALUES (12345, 'shipped', NOW());

COMMIT;
```

### 禁止写法
```sql
-- ❌ 禁止 SELECT *（明确列出需要的列）
SELECT * FROM users;

-- ❌ 禁止无 WHERE 的 DELETE/UPDATE（高危）
DELETE FROM users;
UPDATE users SET is_active = FALSE;

-- ❌ 禁止不使用参数化查询（SQL 注入风险，在代码层面）
-- 在应用代码中：
-- 禁止：cursor.execute(f"SELECT * FROM users WHERE id = {user_id}")
-- 应该：cursor.execute("SELECT * FROM users WHERE id = %s", (user_id,))
```

### 大批量操作
```sql
-- ✅ 大批量操作分批执行
DO $$
DECLARE
    batch_size INT := 1000;
    offset_val INT := 0;
    rows_updated INT;
BEGIN
    LOOP
        UPDATE users
        SET migrated = TRUE
        WHERE id IN (
            SELECT id FROM users
            WHERE migrated IS NULL
            LIMIT batch_size
        );
        
        GET DIAGNOSTICS rows_updated = ROW_COUNT;
        EXIT WHEN rows_updated = 0;
        
        PERFORM pg_sleep(0.1);  -- 避免锁竞争
    END LOOP;
END $$;
```

---

## 测试

```bash
# 格式检查
sqlfluff lint migrations/ --dialect postgres

# 在测试数据库执行 dry-run
psql -h localhost -U test_user -d test_db -f migration.sql --dry-run  # psql 不支持，用事务回滚代替

# 验证迁移（事务回滚验证）
psql -c "BEGIN; \i migrations/001_create_users.sql; ROLLBACK;"
```

---

## 禁止行为

- ❌ 禁止 `SELECT *`（除非是 `EXISTS` 子查询）
- ❌ 禁止无 `WHERE` 的 `DELETE` / `UPDATE`（必须有条件）
- ❌ 禁止迁移文件没有 DOWN（回滚）脚本
- ❌ 禁止在生产数据库直接执行未经测试的迁移
- ❌ 禁止大批量操作不分批
