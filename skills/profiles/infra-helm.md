# Profile: infra-helm v4

## 适用文件
`Chart.yaml` / `templates/*.yaml` / `values*.yaml`，检测标志：`Chart.yaml` + `templates/` 目录

---

## Lint 工具链

| 工具 | 职责 | 命令 |
|------|------|------|
| helm lint | Chart 语法与结构校验 | `helm lint {chart_path} --strict` |
| helm template | 渲染并检查输出 | `helm template {release} {chart_path} -f {values}` |
| kubeconform | 校验渲染后的 K8s manifest | `helm template ... \| kubeconform -strict -` |
| checkov | Helm chart 安全扫描 | `checkov -d {chart_path} --framework helm` |

**自动修复：**
```bash
# Helm 无自动修复，根据 helm lint 输出手动修正
helm lint {chart_path} --strict 2>&1
```

---

## Chart 结构规范

```
helm/{chart-name}/
├── Chart.yaml               # Chart 元数据（必须）
├── values.yaml              # 默认配置（必须）
├── values.staging.yaml      # Staging 环境覆盖
├── values.prod.yaml         # 生产环境覆盖
├── .helmignore              # 排除不打包的文件
└── templates/
    ├── _helpers.tpl         # 模板辅助函数（公共 label、name 等）
    ├── deployment.yaml
    ├── service.yaml
    ├── ingress.yaml         # 可选
    ├── configmap.yaml       # 非敏感配置
    ├── secret.yaml          # Secret（值通过 --set 或外部注入）
    ├── hpa.yaml             # 弹性伸缩（可选）
    ├── pdb.yaml             # PodDisruptionBudget（可选，高可用）
    ├── serviceaccount.yaml  # 可选
    └── NOTES.txt            # 部署后说明（可选）
```

---

## Chart.yaml 规范

```yaml
apiVersion: v2
name: user-service
description: User service for the platform
type: application
version: 0.1.0        # Chart 版本（遵循 SemVer）
appVersion: "1.0.0"   # 应用版本（双引号，避免被解析为数字）

maintainers:
  - name: Platform Team
    email: platform@example.com

keywords:
  - user
  - api
  - backend
```

---

## _helpers.tpl 规范

```yaml
{{/*
Chart 全名（最多 63 字符，K8s 限制）
*/}}
{{- define "user-service.fullname" -}}
{{- if .Values.fullnameOverride }}
{{- .Values.fullnameOverride | trunc 63 | trimSuffix "-" }}
{{- else }}
{{- printf "%s-%s" .Release.Name .Chart.Name | trunc 63 | trimSuffix "-" }}
{{- end }}
{{- end }}

{{/*
公共 Labels（所有资源必须包含）
*/}}
{{- define "user-service.labels" -}}
helm.sh/chart: {{ include "user-service.chart" . }}
app.kubernetes.io/name: {{ include "user-service.name" . }}
app.kubernetes.io/instance: {{ .Release.Name }}
app.kubernetes.io/version: {{ .Chart.AppVersion | quote }}
app.kubernetes.io/managed-by: {{ .Release.Service }}
{{- end }}

{{/*
Selector Labels（用于 selector，不能频繁变更）
*/}}
{{- define "user-service.selectorLabels" -}}
app.kubernetes.io/name: {{ include "user-service.name" . }}
app.kubernetes.io/instance: {{ .Release.Name }}
{{- end }}
```

---

## values.yaml 规范

```yaml
# 所有可配置项必须有注释说明含义和默认值

replicaCount: 2

image:
  # 镜像仓库地址（不含 tag）
  repository: registry.example.com/user-service
  # pullPolicy: Always（开发），IfNotPresent（生产）
  pullPolicy: IfNotPresent
  # tag 由 CI/CD 在 helm upgrade --set image.tag=xxx 时覆盖
  tag: ""

serviceAccount:
  create: true
  annotations: {}

service:
  type: ClusterIP
  port: 80
  targetPort: 8080

ingress:
  enabled: false
  className: "nginx"
  annotations: {}
  hosts:
    - host: user-service.example.com
      paths:
        - path: /
          pathType: Prefix
  tls: []

resources:
  requests:
    cpu: 100m
    memory: 128Mi
  limits:
    cpu: 500m
    memory: 512Mi

autoscaling:
  enabled: false
  minReplicas: 2
  maxReplicas: 10
  targetCPUUtilizationPercentage: 70

# 就绪探针配置
readinessProbe:
  httpGet:
    path: /health/ready
    port: 8080
  initialDelaySeconds: 10
  periodSeconds: 5

# 存活探针配置
livenessProbe:
  httpGet:
    path: /health/live
    port: 8080
  initialDelaySeconds: 30
  periodSeconds: 10

# 应用配置（通过 ConfigMap 注入）
config:
  logLevel: "INFO"
  appEnv: "production"
```

---

## 禁止行为

- ❌ 禁止在 `values.yaml` 中硬编码密码、Token（使用 `secretKeyRef`）
- ❌ 禁止省略 `resources.requests/limits`
- ❌ 禁止省略就绪探针和存活探针
- ❌ 禁止不使用 `_helpers.tpl` 而在每个模板中重复定义 labels
- ❌ 禁止 `helm upgrade` 不带 `--wait`（等待部署完成）
- ❌ 禁止在生产环境使用 `image.tag: latest` 或空 tag
