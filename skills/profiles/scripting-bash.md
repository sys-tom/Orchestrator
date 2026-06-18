# Profile: scripting-bash v4

## 适用文件
`*.sh` / `*.bash`，或 shebang 为 `#!/bin/bash` / `#!/usr/bin/env bash` 的文件

---

## Lint 工具链

| 工具 | 职责 | 命令 |
|------|------|------|
| shellcheck | 语法与语义检查 | `shellcheck {files} --format=json` |
| shfmt | 格式化 | `shfmt -d {files}` |

**自动修复：**
```bash
shfmt -w {files}                         # 格式化
shellcheck {files} -f diff | patch -p1  # 部分修复（需手动确认）
```

**推荐 .shellcheckrc：**
```
shell=bash
enable=all
disable=SC2034  # 允许未使用变量（有时用于文档目的）
```

---

## 编码规范

### 文件头
```bash
#!/usr/bin/env bash
# ============================================================
# 脚本名称：deploy.sh
# 功能描述：构建并推送 Docker 镜像
# 使用方式：./deploy.sh [SERVICE_NAME] [IMAGE_TAG]
# 依赖工具：docker, helm, kubectl
# ============================================================
set -euo pipefail
```

**`set` 说明：**
- `-e`：任何命令失败时立即退出
- `-u`：引用未定义变量时报错退出
- `-o pipefail`：管道中任意命令失败时整体失败

### 变量规范
```bash
# ✅ 变量使用双引号包裹，防止单词分割和路径通配符展开
readonly SERVICE_NAME="${1:-user-service}"
IMAGE_TAG="${2:-latest}"

echo "Deploying ${SERVICE_NAME}:${IMAGE_TAG}"

# ✅ 只读变量使用 readonly
readonly LOG_DIR="/var/log/deploy"

# ✅ 局部变量使用 local（函数内）
function build_image() {
    local image_name="$1"
    local tag="$2"
    docker build -t "${image_name}:${tag}" .
}

# ❌ 禁止不加引号使用变量（Word splitting）
cp $SOURCE $DEST   # 若路径有空格则出错
```

### 函数规范
```bash
# ✅ 函数命名：snake_case，功能描述性
# ✅ 参数校验放在函数开头
function deploy_service() {
    local service="$1"
    local namespace="${2:-default}"
    
    if [[ -z "$service" ]]; then
        log_error "deploy_service: service name is required"
        return 2  # 参数错误使用退出码 2
    fi
    
    log_info "Deploying ${service} to ${namespace}..."
    helm upgrade --install "${service}" "./helm/${service}" \
        --namespace "${namespace}" \
        --wait
}
```

### 日志规范
```bash
# ✅ 统一日志格式
readonly TIMESTAMP_FORMAT="%Y-%m-%dT%H:%M:%S"

log_info()  { echo "[INFO]  $(date +"${TIMESTAMP_FORMAT}") $*" >&1; }
log_warn()  { echo "[WARN]  $(date +"${TIMESTAMP_FORMAT}") $*" >&2; }
log_error() { echo "[ERROR] $(date +"${TIMESTAMP_FORMAT}") $*" >&2; }

# 使用示例
log_info "Build started for ${SERVICE_NAME}"
log_error "Docker daemon not running"
```

### 退出码规范
```bash
# 0   = 成功
# 1   = 一般性错误
# 2   = 参数/用法错误
# 126 = 命令无权限执行
# 127 = 命令未找到
# 130 = Ctrl+C 中断

trap 'log_error "Script interrupted"; exit 130' INT TERM
```

### 条件检查
```bash
# ✅ 使用 [[ ]] 代替 [ ]（更安全，支持模式匹配）
if [[ -n "$VAR" && "$VAR" == "value" ]]; then ...

# ✅ 文件检查
if [[ -f "$config_file" ]]; then source "$config_file"; fi
if [[ -d "$output_dir" ]] || mkdir -p "$output_dir"; then ...

# ✅ 命令是否存在
if ! command -v docker &>/dev/null; then
    log_error "docker is not installed"
    exit 1
fi
```

### 长命令换行
```bash
# ✅ 使用 \ 换行，保持可读性
docker build \
    --file "Dockerfile" \
    --tag "${REGISTRY}/${IMAGE_NAME}:${IMAGE_TAG}" \
    --build-arg "APP_ENV=production" \
    --no-cache \
    .
```

---

## 测试

```bash
# 使用 bats（Bash Automated Testing System）
# 安装：npm install -g bats

# ✅ test/deploy.bats
@test "deploy_service fails when service name is empty" {
    run deploy_service ""
    [ "$status" -eq 2 ]
    [[ "$output" == *"service name is required"* ]]
}

@test "log_info writes to stdout" {
    run log_info "test message"
    [ "$status" -eq 0 ]
    [[ "$output" == *"[INFO]"* ]]
}
```

```bash
# 运行测试
bats test/
```
