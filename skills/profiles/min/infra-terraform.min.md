# Terraform [MIN]
lint: `terraform fmt -check -recursive` → `terraform validate` → `tfsec .`
files: main.tf / variables.tf / outputs.tf / providers.tf / versions.tf 分离
var: 所有 variable 必须有 description + type，敏感变量标 sensitive=true
naming: resource snake_case 有意义命名，用 locals 避免重复
state: 必须远端存储(S3+DynamoDB lock)，禁止本地 tfstate
flow: fmt → validate → tfsec → plan → 人工审批 → apply
❌ 禁止: 本地 tfstate, variable 无 description, tfvars 提交 git, 跳过 plan
