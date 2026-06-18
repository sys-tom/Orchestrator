# Nginx [MIN]
lint: `nginx -t -c {f}` → `gixy {f}`
https: HTTP 必须 301 重定向到 HTTPS，TLS 只允许 1.2/1.3
headers: 必须有 HSTS + X-Frame-Options + X-Content-Type-Options + CSP
security: server_tokens off，autoindex off，禁止访问 /. 隐藏文件
proxy: proxy_set_header Host/X-Real-IP/X-Forwarded-For，设置超时
cache: 静态资源 expires 1y + Cache-Control: public,immutable
❌ 禁止: HTTP不重定向, 省略安全头, server_tokens on, TLS1.0/1.1, autoindex on
