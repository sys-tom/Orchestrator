# SQL [MIN]
lint: `sqlfluff lint {f} --dialect postgres`(或mysql) → `sqlfluff fix {f}`
naming: 关键字大写，表名/列名 snake_case，索引 idx_{table}_{col}，外键 fk_{t}_{ref}
migrate: 按序号命名(001_create_users.sql)，必须有 UP+DOWN，事务包裹(BEGIN/COMMIT)
batch: 大批量操作分批(LIMIT 1000)，加 pg_sleep 避免锁竞争
❌ 禁止: SELECT *, 无WHERE的DELETE/UPDATE, 无回滚脚本, 字符串拼接SQL
