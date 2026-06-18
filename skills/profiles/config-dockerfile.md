# Profile: config-dockerfile v4

## 适用文件
`Dockerfile` / `Dockerfile.*`（如 `Dockerfile.dev`, `Dockerfile.prod`）

---

## Lint 工具链

| 工具 | 职责 | 命令 |
|------|------|------|
| hadolint | Dockerfile 最佳实践检查 | `hadolint {file}` |
| trivy | 镜像安全扫描（构建后） | `trivy image {image_name}:{tag}` |

**自动修复：**
```bash
# hadolint 无自动修复，需根据建议手动修改
hadolint {file} --format=json   # 获取结构化违规列表
```

**推荐 .hadolint.yaml：**
```yaml
ignore:
  - DL3008   # apt-get 版本固定（在 CI 中可忽略）
trustedRegistries:
  - registry.example.com
```

---

## 编码规范

### Multi-stage Build（必须）
```dockerfile
# ✅ 使用多阶段构建减小最终镜像体积

# Stage 1: 构建环境
FROM node:20-alpine AS builder
WORKDIR /app
COPY package*.json ./
RUN npm ci                    # 使用 ci 而非 install（确保 lock 文件一致性）
COPY . .
RUN npm run build

# Stage 2: 运行环境（仅包含运行时所需文件）
FROM nginx:1.25-alpine AS runtime
COPY --from=builder /app/dist /usr/share/nginx/html
COPY nginx.conf /etc/nginx/conf.d/default.conf
```

### 基础镜像规范
```dockerfile
# ✅ 指定精确版本（含 patch 版本）
FROM python:3.12.4-slim-bookworm

# ❌ 禁止使用 :latest（不可复现，安全风险）
FROM python:latest

# ❌ 禁止使用 :slim 但不指定版本号
FROM python:slim
```

**推荐基础镜像（按语言）：**
| 语言 | 构建镜像 | 运行镜像 |
|------|---------|---------|
| Python | `python:3.12-slim` | 同构建 |
| Go | `golang:1.22-alpine` | `scratch` 或 `alpine:3.20` |
| Java | `eclipse-temurin:21-jdk-alpine` | `eclipse-temurin:21-jre-alpine` |
| C# | `mcr.microsoft.com/dotnet/sdk:8.0` | `mcr.microsoft.com/dotnet/aspnet:8.0-alpine` |
| Node.js | `node:20-alpine` | `node:20-alpine` 或 `nginx:1.25-alpine` |

### Layer 优化
```dockerfile
# ✅ 先 COPY 依赖文件，再 COPY 源码（利用构建缓存）
COPY package*.json ./
RUN npm ci
COPY . .

# ✅ 合并相关 RUN 命令减少 Layer 数
RUN apt-get update \
    && apt-get install -y --no-install-recommends \
       curl \
       ca-certificates \
    && apt-get clean \
    && rm -rf /var/lib/apt/lists/*

# ❌ 分开写会产生多余 Layer
RUN apt-get update
RUN apt-get install -y curl
RUN apt-get clean
```

### 安全规范
```dockerfile
# ✅ 非 root 用户运行
RUN addgroup -S appgroup && adduser -S appuser -G appgroup
USER appuser

# ✅ 只读文件系统（需在 K8s 配合 readOnlyRootFilesystem: true）
# ✅ 不在镜像中存储密钥，运行时通过环境变量注入

# ❌ 禁止
USER root
ENV DB_PASSWORD="mypassword"   # 密钥写入镜像
ADD . .                        # 使用 COPY 替代 ADD（ADD 有隐式解压行为）
```

### 必要指令
```dockerfile
# ✅ 必须有 HEALTHCHECK
HEALTHCHECK --interval=30s --timeout=10s --start-period=20s --retries=3 \
    CMD wget -q --spider http://localhost:8080/health || exit 1

# ✅ 必须暴露端口
EXPOSE 8080

# ✅ 优先 ENTRYPOINT + CMD（CMD 可被覆盖，ENTRYPOINT 不轻易覆盖）
ENTRYPOINT ["python", "-m", "uvicorn"]
CMD ["app.main:app", "--host", "0.0.0.0", "--port", "8080"]
```

### .dockerignore（必须创建）
```
.git
.gitignore
.env*
*.md
tests/
docs/
node_modules/
__pycache__/
*.pyc
.DS_Store
dist/
build/
coverage/
.nyc_output/
```

---

## 禁止行为

- ❌ 禁止使用 `:latest` 标签
- ❌ 禁止以 root 用户运行（必须有 `USER` 指令）
- ❌ 禁止省略 `HEALTHCHECK`
- ❌ 禁止在镜像中硬编码密码、Token、私钥
- ❌ 禁止使用 `ADD` 替代 `COPY`（除非需要自动解压）
- ❌ 禁止不创建 `.dockerignore`
