# Profile: frontend-html v4

## 适用文件
`*.html` / `*.htm`

---

## Lint 工具链

| 工具 | 职责 | 命令 |
|------|------|------|
| htmlhint | HTML 结构检查 | `htmlhint {files} --format=json` |
| stylelint | 内联/嵌入 CSS 检查 | `stylelint {files}` |
| prettier | 格式化 | `prettier --check {files}` |

**自动修复：**
```bash
prettier --write {files}
stylelint {files} --fix
```

**推荐 .htmlhintrc：**
```json
{
  "tagname-lowercase": true,
  "attr-lowercase": true,
  "attr-value-double-quotes": true,
  "doctype-first": true,
  "tag-pair": true,
  "id-unique": true,
  "src-not-empty": true,
  "alt-require": true,
  "title-require": true
}
```

---

## 编码规范

### 文档结构
```html
<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <meta name="description" content="页面描述（SEO）">
  <title>页面标题 | 网站名称</title>
  <link rel="stylesheet" href="/assets/css/main.css">
</head>
<body>
  <!-- 语义化结构 -->
  <header role="banner">...</header>
  <main id="main-content">...</main>
  <footer role="contentinfo">...</footer>
  
  <!-- JS 放在 body 末尾 -->
  <script src="/assets/js/main.js" defer></script>
</body>
</html>
```

### 语义化 HTML
```html
<!-- ✅ 使用语义化标签 -->
<article>
  <h2>文章标题</h2>
  <p>正文内容...</p>
</article>

<nav aria-label="主导航">
  <ul>
    <li><a href="/">首页</a></li>
  </ul>
</nav>

<!-- ❌ 禁止滥用 div/span -->
<div class="article">
  <div class="title">文章标题</div>
</div>
```

### 可访问性（Accessibility）
```html
<!-- ✅ 图片必须有 alt -->
<img src="logo.png" alt="公司 Logo">

<!-- ✅ 表单元素必须有关联 label -->
<label for="email">邮箱地址</label>
<input type="email" id="email" name="email" required>

<!-- ✅ 交互元素有 aria 属性 -->
<button aria-expanded="false" aria-controls="dropdown-menu">
  展开菜单
</button>

<!-- ✅ 为测试提供 data-testid -->
<button data-testid="submit-login" type="submit">登录</button>
```

### 性能规范
- CSS 在 `<head>` 中加载，JS 使用 `defer` 或 `async` 属性
- 图片使用 `loading="lazy"` 懒加载（首屏以下）
- 使用 `<picture>` + WebP 格式提供响应式图片
- 外部字体使用 `font-display: swap`

### 禁止事项
- ❌ 禁止内联 `style="..."` 样式（应使用外部 CSS）
- ❌ 禁止内联 `onclick="..."` 事件（应使用外部 JS）
- ❌ 禁止使用废弃标签（`<font>`, `<center>`, `<marquee>`）
- ❌ 禁止重复 `id` 属性值
- ❌ 图片缺少 `alt` 属性

---

## 构建与测试

```bash
# 格式化检查
prettier --check "**/*.html"

# HTML 检查
htmlhint "**/*.html"

# 可访问性检查（axe-core CLI）
npx axe http://localhost:3000 --exit
```
