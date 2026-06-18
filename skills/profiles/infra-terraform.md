# Profile: infra-terraform v4

## 适用文件
`*.tf` / `*.tfvars`，检测标志：`main.tf` / `variables.tf`

---

## Lint 工具链

| 工具 | 职责 | 命令 |
|------|------|------|
| terraform fmt | 格式化 | `terraform fmt -check -recursive` |
| terraform validate | 语法与引用校验 | `terraform validate` |
| tflint | 最佳实践检查 | `tflint --recursive` |
| tfsec / checkov | 安全扫描 | `tfsec .` 或 `checkov -d .` |

**自动修复：**
```bash
terraform fmt -recursive         # 递归格式化所有 .tf 文件
tflint --fix                     # 修复可自动修复的问题（部分）
```

---

## 编码规范

### 文件拆分（必须）
```
{module}/
├── main.tf          # 资源定义（resource, data, locals, module）
├── variables.tf     # 变量定义（variable）
├── outputs.tf       # 输出定义（output）
├── providers.tf     # Provider 配置
├── versions.tf      # required_providers + required_version
└── terraform.tfvars # 变量值（不提交到 git！加入 .gitignore）
```

### variables.tf 规范
```hcl
# ✅ 所有 variable 必须有 description + type
# ✅ 有合理默认值时提供 default
variable "service_name" {
  type        = string
  description = "The name of the service (used for resource naming)"
}

variable "replica_count" {
  type        = number
  description = "Number of pod replicas"
  default     = 2

  validation {
    condition     = var.replica_count >= 1 && var.replica_count <= 20
    error_message = "replica_count must be between 1 and 20"
  }
}

# ✅ 敏感变量必须标记
variable "db_password" {
  type        = string
  description = "Database password"
  sensitive   = true
}
```

### resource 命名
```hcl
# ✅ snake_case，有意义的名称
resource "aws_security_group" "api_server" { ... }
resource "aws_s3_bucket" "user_uploads" { ... }

# ❌ 无意义命名
resource "aws_s3_bucket" "this" { ... }
resource "aws_s3_bucket" "bucket1" { ... }
```

### locals 减少重复
```hcl
locals {
  common_tags = {
    Project     = var.project_name
    Environment = var.environment
    ManagedBy   = "terraform"
    UpdatedAt   = timestamp()
  }
  
  name_prefix = "${var.project_name}-${var.environment}"
}

resource "aws_vpc" "main" {
  cidr_block = var.vpc_cidr
  tags       = merge(local.common_tags, { Name = "${local.name_prefix}-vpc" })
}
```

### 远端状态存储
```hcl
# ✅ 状态文件存储在远端，带锁定
terraform {
  required_version = ">= 1.8.0"
  
  backend "s3" {
    bucket         = "my-terraform-state"
    key            = "prod/user-service/terraform.tfstate"
    region         = "ap-east-1"
    dynamodb_table = "terraform-state-lock"
    encrypt        = true
  }
  
  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 5.0"
    }
  }
}
```

### 模块化
```hcl
# ✅ 可复用逻辑封装为 module
module "vpc" {
  source  = "./modules/vpc"
  
  project_name = var.project_name
  environment  = var.environment
  cidr_block   = var.vpc_cidr
}
```

---

## 构建与测试

```bash
# 初始化
terraform init

# 格式检查
terraform fmt -check -recursive

# 语法校验
terraform validate

# 安全扫描
tfsec .
checkov -d . --compact

# 预览变更（必须在应用前执行）
terraform plan -detailed-exitcode -out=tfplan

# 应用变更
terraform apply tfplan
```

**CI 流程：**
1. `terraform fmt -check` → 格式检查（失败则拒绝 PR）
2. `terraform validate` → 语法校验
3. `tfsec` → 安全扫描
4. `terraform plan` → 预览（输出供 Review）
5. 人工审批 → `terraform apply`

---

## 禁止行为

- ❌ 禁止本地状态文件（`terraform.tfstate` 必须存储在远端）
- ❌ 禁止 `variable` 缺少 `description`
- ❌ 禁止敏感变量不标记 `sensitive = true`
- ❌ 禁止不经 `terraform plan` 直接 `apply`
- ❌ 禁止将 `.tfvars` 文件提交到 git（含真实密码/密钥）
- ❌ 禁止硬编码 AWS Account ID、Region 等环境相关值
