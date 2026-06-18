# Profile: config-nginx v4

## 适用文件
`nginx.conf` / `*.conf`（文件内容含 `server {` 块）

---

## Lint 工具链

| 工具 | 职责 | 命令 |
|------|------|------|
| nginx -t | 语法测试（需 nginx 已安装） | `nginx -t -c {config_file}` |
| gixy | 安全配置检查 | `gixy {config_file}` |
| nginxbeautifier | 格式化 | `nginxbeautifier {config_file}` |

**自动修复：**
```bash
nginxbeautifier {config_file} -o {config_file}   # 格式化
```

---

## 编码规范

### 文件结构
```nginx
# nginx.conf — 主配置文件
worker_processes auto;
error_log /var/log/nginx/error.log warn;
pid /var/run/nginx.pid;

events {
    worker_connections 1024;
    use epoll;
    multi_accept on;
}

http {
    include /etc/nginx/mime.types;
    default_type application/octet-stream;
    
    # 日志格式
    log_format main '$remote_addr - $remote_user [$time_local] "$request" '
                    '$status $body_bytes_sent "$http_referer" '
                    '"$http_user_agent" "$http_x_forwarded_for"';
    
    access_log /var/log/nginx/access.log main;
    
    sendfile on;
    tcp_nopush on;
    keepalive_timeout 65;
    gzip on;
    
    # 包含站点配置
    include /etc/nginx/conf.d/*.conf;
}
```

### Server Block 规范
```nginx
# /etc/nginx/conf.d/app.conf

# ✅ HTTP → HTTPS 重定向
server {
    listen 80;
    listen [::]:80;
    server_name example.com www.example.com;
    
    # ACME 挑战（Let's Encrypt）
    location /.well-known/acme-challenge/ {
        root /var/www/certbot;
    }
    
    location / {
        return 301 https://$host$request_uri;
    }
}

# ✅ HTTPS 主配置
server {
    listen 443 ssl http2;
    listen [::]:443 ssl http2;
    server_name example.com;
    
    # SSL 证书
    ssl_certificate /etc/ssl/certs/example.com.crt;
    ssl_certificate_key /etc/ssl/private/example.com.key;
    
    # SSL 安全配置
    ssl_protocols TLSv1.2 TLSv1.3;
    ssl_ciphers ECDHE-ECDSA-AES128-GCM-SHA256:ECDHE-RSA-AES128-GCM-SHA256;
    ssl_prefer_server_ciphers off;
    ssl_session_cache shared:SSL:10m;
    ssl_session_timeout 1d;
    
    # 安全响应头
    add_header Strict-Transport-Security "max-age=63072000; includeSubDomains; preload" always;
    add_header X-Frame-Options DENY always;
    add_header X-Content-Type-Options nosniff always;
    add_header Referrer-Policy "strict-origin-when-cross-origin" always;
    add_header Content-Security-Policy "default-src 'self'" always;
    
    root /usr/share/nginx/html;
    index index.html;
    
    # SPA 路由支持（Vue/React）
    location / {
        try_files $uri $uri/ /index.html;
    }
    
    # API 反向代理
    location /api/ {
        proxy_pass http://backend:8080;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_connect_timeout 10s;
        proxy_read_timeout 30s;
        proxy_send_timeout 30s;
    }
    
    # 静态资源缓存
    location ~* \.(js|css|png|jpg|jpeg|gif|ico|svg|woff2)$ {
        expires 1y;
        add_header Cache-Control "public, immutable";
    }
}
```

### Upstream（负载均衡）
```nginx
upstream backend {
    least_conn;                       # 最少连接策略
    
    server backend-1:8080 weight=5;
    server backend-2:8080 weight=5;
    server backend-3:8080 backup;     # 备用节点
    
    keepalive 32;                     # 保持长连接池
}
```

### 安全规范
```nginx
# ✅ 隐藏版本信息
server_tokens off;

# ✅ 限制请求体大小（防止大文件上传攻击）
client_max_body_size 10m;

# ✅ 请求速率限制
limit_req_zone $binary_remote_addr zone=api_limit:10m rate=10r/s;

location /api/ {
    limit_req zone=api_limit burst=20 nodelay;
    ...
}

# ✅ 禁止访问隐藏文件
location ~ /\. {
    deny all;
    access_log off;
    log_not_found off;
}

# ✅ 禁止目录列表
autoindex off;
```

---

## 禁止行为

- ❌ 禁止 HTTP 不重定向到 HTTPS（生产环境）
- ❌ 禁止省略安全响应头（`X-Frame-Options`, `X-Content-Type-Options` 等）
- ❌ 禁止开启 `server_tokens on`（暴露 nginx 版本）
- ❌ 禁止不设置 `client_max_body_size`（默认 1m 过小或无限制有风险）
- ❌ 禁止 SSL 协议支持 TLSv1.0 / TLSv1.1（不安全）
- ❌ 禁止 `autoindex on`（目录遍历风险）
