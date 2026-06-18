# Profile: frontend-vue v4

## 适用文件
`*.vue`，检测标志：`package.json` 中包含 `vue` 依赖

---

## Lint 工具链

| 工具 | 职责 | 命令 |
|------|------|------|
| eslint | 代码质量检查（含 vue3-recommended） | `eslint {files} --format=json` |
| prettier | 格式化 | `prettier --check {files}` |
| vue-tsc | TypeScript 类型检查（TypeScript 项目） | `vue-tsc --noEmit` |
| stylelint | CSS/SCSS 检查 | `stylelint "**/*.vue"` |

**自动修复：**
```bash
eslint {files} --fix
prettier --write {files}
stylelint "**/*.vue" --fix
```

**推荐 .eslintrc.js：**
```javascript
module.exports = {
  extends: [
    'plugin:vue/vue3-recommended',
    '@vue/typescript/recommended',
    'prettier'
  ],
  rules: {
    'vue/component-name-in-template-casing': ['error', 'PascalCase'],
    'vue/no-unused-vars': 'error',
    'vue/script-setup-uses-vars': 'error',
    '@typescript-eslint/no-explicit-any': 'error',
    '@typescript-eslint/explicit-function-return-type': 'warn'
  }
}
```

---

## 编码规范

### 组件语法
```vue
<!-- ✅ 使用 <script setup>（Composition API 首选） -->
<script setup lang="ts">
import { ref, computed, onMounted } from 'vue'
import type { PropType } from 'vue'

// Props 必须声明类型和默认值
const props = withDefaults(defineProps<{
  userId: number
  title?: string
  items: Array<{ id: number; name: string }>
}>(), {
  title: '默认标题',
  items: () => []
})

// Emits 必须声明
const emit = defineEmits<{
  (e: 'update', value: string): void
  (e: 'delete', id: number): void
}>()
</script>

<template>
  <!-- 单一根元素或使用 Fragment（Vue 3 支持多根） -->
</template>

<style scoped>
/* CSS 必须 scoped，防止样式泄漏 */
</style>
```

### 命名规范
- 组件文件：`PascalCase.vue`（`UserProfile.vue`）
- 组件内 ref：`camelCase`
- 事件：`kebab-case`（模板中 `@update-value`）或 camelCase（defineEmits 中）
- Props：`camelCase`

### 组件规模限制
- 单个组件不超过 300 行（含 template/script/style）
- 超出时拆分为子组件或提取 composable

### API 调用封装
```typescript
// ✅ 所有 API 调用封装在 api/ 模块
// src/api/user.ts
export const userApi = {
  async findById(id: number): Promise<User> {
    const { data } = await http.get<User>(`/api/v1/users/${id}`)
    return data
  }
}

// ✅ 在组件中使用
const { data: user, error, isLoading } = useQuery(['user', userId], () => userApi.findById(userId))

// ❌ 禁止在组件中直接调用 fetch/axios
fetch('/api/users')
```

### 状态管理（Pinia）
```typescript
// ✅ 使用 defineStore + setup 语法
export const useUserStore = defineStore('user', () => {
  const currentUser = ref<User | null>(null)
  
  async function login(credentials: Credentials) {
    currentUser.value = await authApi.login(credentials)
  }
  
  return { currentUser, login }
})
```

### 禁止事项
- ❌ 禁止使用 `any` 类型（TypeScript 项目）
- ❌ 禁止直接修改 props（使用 emit 或 v-model）
- ❌ 禁止在 template 中写复杂逻辑（提取为 computed）
- ❌ 禁止不加 `scoped` 的全局 CSS（除非明确全局样式）

---

## 构建与测试

```bash
# 开发
npm run dev

# 构建
npm run build

# 类型检查
vue-tsc --noEmit

# 单元测试
npm run test:unit   # vitest
npx vitest run

# E2E 测试由 E2E Browser Tester Skill 统一处理
```

**测试规范（vitest + @vue/test-utils）：**
```typescript
import { mount } from '@vue/test-utils'
import { describe, it, expect } from 'vitest'
import UserCard from '@/components/UserCard.vue'

describe('UserCard', () => {
  it('displays user name', () => {
    const wrapper = mount(UserCard, {
      props: { user: { id: 1, name: 'Alice' } }
    })
    expect(wrapper.text()).toContain('Alice')
  })
})
```
