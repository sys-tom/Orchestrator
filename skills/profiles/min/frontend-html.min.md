# HTML [MIN]
lint: `htmlhint {f}` → `prettier --write {f}`
struct: DOCTYPE + lang + charset + viewport + description 必须有
semantic: 用语义标签(article/nav/main/header/footer)，禁止滥用 div
a11y: img 必须有 alt，input 必须有 label，交互元素有 aria 属性
testid: 所有可交互元素必须有 data-testid="xxx"
perf: CSS 在 head，JS 用 defer，图片用 loading="lazy"
❌ 禁止: 内联 style, 内联 onclick, 废弃标签(font/center), 重复 id
