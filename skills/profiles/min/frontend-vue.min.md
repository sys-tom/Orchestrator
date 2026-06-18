# Vue 3 [MIN]
lint: `eslint {f} --fix` → `prettier --write {f}` → `vue-tsc --noEmit`
syntax: <script setup lang="ts">，禁止 Options API
props: withDefaults(defineProps<{...}>(), {...})，必须有类型
emits: defineEmits<{(e:'update', v:string):void}>() 显式声明
api: 所有 fetch 封装在 src/api/，组件内禁止直接调用 fetch/axios
state: Pinia defineStore + setup 语法
size: 单组件不超过 300 行，超出拆子组件或 composable
❌ 禁止: any 类型, 直接修改 props, template 内复杂逻辑, 无 scoped 的 CSS
