# Bash [MIN]
lint: `shellcheck {f} --format=json` → `shfmt -w {f}`
header: #!/usr/bin/env bash + set -euo pipefail
var: 变量必须双引号 "${VAR}"，只读用 readonly，函数内用 local
func: snake_case 命名，开头校验参数，错误返回码 2
log: log_info/log_warn/log_error 统一函数，输出带时间戳
cond: 使用 [[ ]] 不用 [ ]，命令存在检查用 command -v
❌ 禁止: 无引号变量, 不处理 exit code, 缺少 set -euo pipefail
