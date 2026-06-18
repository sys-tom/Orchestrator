# JS/TS [MIN]
lint: `eslint {f} --fix` → `prettier --write {f}` → `tsc --noEmit`
var: 优先 const，必要时 let，禁止 var
async: async/await 首选，禁止 .then() 链式，必须 try/catch
type: 禁止 any，用 unknown 接收外部数据，接口/类型明确声明
import: Node内置 → npm包 → 项目绝对路径 → 相对路径（空行分隔）
error: 自定义 Error 类，统一错误中间件/handler
❌ 禁止: var, any, 无 try/catch 的 async, .then() 链
