# Profile: config-json v4

## 适用文件
`*.json`，特殊文件：`package.json` / `tsconfig.json` / `*.openapi.json` / `mcp.json`

---

## Lint 工具链

| 工具 | 职责 | 命令 |
|------|------|------|
| jsonlint | 语法校验 | `jsonlint {files}` |
| spectral | OpenAPI schema 校验 | `spectral lint {openapi_file}` |
| ajv | JSON Schema 校验 | `ajv validate -s {schema} -d {data}` |

**自动修复：**
```bash
prettier --write {files}   # 格式化（推荐）
```

---

## 编码规范

### 格式规范
```json5
// ✅ 标准 JSON（不支持注释，使用 JSON5 或 JSONC 格式除外）
{
  "name": "my-service",
  "version": "1.0.0",
  "description": "用户服务",
  "dependencies": {
    "express": "^4.18.2"
  }
}
```

- 缩进：**2 空格**
- 字符串：双引号（标准 JSON 不支持单引号）
- 末尾不加逗号（标准 JSON 不支持 trailing comma）
- 文件末尾保留一个换行符

### package.json 规范
```json
{
  "name": "@org/service-name",
  "version": "1.0.0",
  "description": "简短清晰的描述",
  "main": "dist/index.js",
  "scripts": {
    "dev": "tsx watch src/index.ts",
    "build": "tsc --project tsconfig.build.json",
    "start": "node dist/index.js",
    "test": "vitest run",
    "test:watch": "vitest",
    "lint": "eslint src --format=json",
    "lint:fix": "eslint src --fix",
    "type-check": "tsc --noEmit"
  },
  "engines": {
    "node": ">=20.0.0"
  }
}
```

**关键规范：**
- `version` 遵循 SemVer（`major.minor.patch`）
- `scripts` 必须包含 `build`, `test`, `lint` 三个基础命令
- 生产依赖放 `dependencies`，开发工具放 `devDependencies`
- 指定 `engines.node` 版本约束

### tsconfig.json 规范
```json
{
  "compilerOptions": {
    "target": "ES2022",
    "module": "ESNext",
    "moduleResolution": "bundler",
    "strict": true,
    "noUncheckedIndexedAccess": true,
    "exactOptionalPropertyTypes": true,
    "noImplicitOverride": true,
    "outDir": "dist",
    "rootDir": "src",
    "declaration": true,
    "declarationMap": true,
    "sourceMap": true
  },
  "include": ["src/**/*"],
  "exclude": ["node_modules", "dist"]
}
```

**严格模式要求：**
- `strict: true` 必须开启
- `noUncheckedIndexedAccess: true` 防止数组越界访问
- 禁止关闭 `strictNullChecks`

### MCP 配置文件规范
```json
{
  "mcpServers": {
    "{server-name}": {
      "command": "node",
      "args": ["./mcp-servers/{name}/dist/index.js"],
      "env": {
        "ENV_VAR": "${env:ENV_VAR}"
      },
      "autoApprove": ["read_only_tool_1", "read_only_tool_2"]
    }
  }
}
```

**`autoApprove` 规则：**
- 只将**只读操作**（get/list/query/status 类）加入 `autoApprove`
- 写操作（create/update/delete/deploy）不加入，需用户确认

### OpenAPI 规范
```json
{
  "openapi": "3.1.0",
  "info": {
    "title": "User Service API",
    "version": "1.0.0"
  },
  "paths": {
    "/api/v1/users/{id}": {
      "get": {
        "summary": "Get user by ID",
        "parameters": [...],
        "responses": {
          "200": { "description": "User found", "content": {...} },
          "404": { "description": "User not found" }
        }
      }
    }
  }
}
```

---

## 禁止行为

- ❌ 禁止在 JSON 文件中硬编码密码、API Key、私钥（使用环境变量引用）
- ❌ 禁止 JSON 语法错误（末尾逗号、单引号、注释）
- ❌ `package.json` 禁止省略 `version` 字段
- ❌ `tsconfig.json` 禁止关闭 `strict` 模式
