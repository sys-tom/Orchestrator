# Profile: frontend-javascript v4

## 适用文件
`*.js` / `*.ts` / `*.jsx` / `*.tsx` / `*.mjs` / `*.cjs`，检测标志：`package.json`

---

## Lint 工具链

| 工具 | 职责 | 命令 |
|------|------|------|
| eslint | 代码质量检查 | `eslint {files} --format=json` |
| prettier | 格式化 | `prettier --check {files}` |
| tsc | TypeScript 类型检查 | `tsc --noEmit` |

**自动修复：**
```bash
eslint {files} --fix
prettier --write {files}
```

**推荐 eslint.config.js（ESLint v9 flat config）：**
```javascript
import js from '@eslint/js'
import tsPlugin from '@typescript-eslint/eslint-plugin'
import tsParser from '@typescript-eslint/parser'

export default [
  js.configs.recommended,
  {
    files: ['**/*.ts', '**/*.tsx'],
    languageOptions: { parser: tsParser },
    plugins: { '@typescript-eslint': tsPlugin },
    rules: {
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/no-unused-vars': 'error',
      'no-var': 'error',
      'prefer-const': 'error',
      'eqeqeq': ['error', 'always']
    }
  }
]
```

---

## 编码规范

### 变量声明
```javascript
// ✅ 优先 const，不可变数据
const MAX_RETRIES = 3
const user = { id: 1, name: 'Alice' }

// ✅ 需要重赋值才用 let
let retryCount = 0

// ❌ 禁止 var
var oldStyle = 'avoid'
```

### 函数风格
```javascript
// ✅ 普通函数（需要 this 绑定或 hoisting 时）
function processUser(user) { ... }

// ✅ Arrow function（回调、方法、不需要 this）
const getFullName = (user) => `${user.firstName} ${user.lastName}`

const users = rawData.map(item => transformUser(item))
```

### 异步操作
```javascript
// ✅ async/await（首选，可读性好）
async function fetchUser(id) {
  try {
    const response = await fetch(`/api/users/${id}`)
    if (!response.ok) throw new Error(`HTTP ${response.status}`)
    return await response.json()
  } catch (error) {
    logger.error('fetchUser failed', { id, error })
    throw error
  }
}

// ❌ 禁止 .then() 链（除非在必须保持链式调用的场景）
fetch(url).then(r => r.json()).then(data => ...)
```

### TypeScript 规范
```typescript
// ✅ 明确类型注解（避免 any）
interface User {
  id: number
  email: string
  createdAt: Date
}

// ✅ 使用 unknown 代替 any 捕获未知类型
function parseData(input: unknown): User {
  if (!isUser(input)) throw new Error('Invalid user data')
  return input
}

// ❌ 禁止 as any（类型断言逃逸）
const user = data as any
```

### Import 顺序
```javascript
// 1. Node.js 内置模块
import fs from 'node:fs'

// 2. 外部 npm 包（空行分隔）
import express from 'express'
import _ from 'lodash'

// 3. 项目内部绝对路径
import { UserService } from '@/services/user'

// 4. 相对路径（空行分隔）
import { formatDate } from '../utils/date'
import type { Config } from './types'
```

### 错误处理
```typescript
// ✅ 自定义错误类
class ApiError extends Error {
  constructor(
    public statusCode: number,
    message: string,
    public code?: string
  ) {
    super(message)
    this.name = 'ApiError'
  }
}

// ✅ 统一错误处理（Express 中间件）
app.use((err: Error, req: Request, res: Response, next: NextFunction) => {
  if (err instanceof ApiError) {
    return res.status(err.statusCode).json({ code: err.code, message: err.message })
  }
  res.status(500).json({ code: 'INTERNAL_ERROR', message: 'Internal server error' })
})
```

---

## 构建与测试

```bash
# 开发
npm run dev

# 类型检查
tsc --noEmit

# 测试（jest）
npm test
npx jest --coverage

# 测试（vitest）
npx vitest run
npx vitest run --coverage
```

**测试规范：**
```typescript
// 命名：{function}.test.ts 或 {function}.spec.ts
import { describe, it, expect, vi } from 'vitest'
import { formatCurrency } from './currency'

describe('formatCurrency', () => {
  it('formats positive numbers with 2 decimal places', () => {
    expect(formatCurrency(1234.5)).toBe('¥1,234.50')
  })

  it('handles zero', () => {
    expect(formatCurrency(0)).toBe('¥0.00')
  })
})
```
