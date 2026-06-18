# Profile: config-yaml v4

## 适用文件
`*.yaml` / `*.yml`，优先级：K8s manifest > Helm chart > 通用 YAML

---

## Lint 工具链

| 工具 | 职责 | 命令 |
|------|------|------|
| yamllint | 语法与格式检查 | `yamllint {files} -f parsable` |
| kubeconform | K8s schema 校验 | `kubeconform -strict {files}` |
| helm lint | Helm chart 校验 | `helm lint {chart_path}` |
| helm template | 渲染检查 | `helm template {release} {chart_path} --dry-run` |

**自动修复：**
```bash
prettier --write {files}   # YAML 格式化（prettier 支持 YAML）
```

**推荐 .yamllint.yml：**
```yaml
extends: default
rules:
  line-length:
    max: 120
  truthy:
    allowed-values: ['true', 'false']
  indentation:
    spaces: 2
    indent-sequences: true
```

---

## 通用编码规范

### 格式
- 缩进：**2 空格**，严禁 Tab
- 字符串：无特殊字符时不加引号；含冒号、#、{} 等特殊字符时加双引号
- 多行文本：使用 `|`（保留换行）或 `>`（折叠换行）
- 布尔值：使用 `true` / `false`，不使用 `yes` / `no` / `on` / `off`

```yaml
# ✅
name: my-service
description: "服务描述：包含冒号"
config: |
  line one
  line two

# ❌
name: 'my-service'   # 不必要的引号
enabled: yes         # 使用 true/false
```

---

## Kubernetes Manifest 规范

### 必填字段
```yaml
apiVersion: apps/v1
kind: Deployment
metadata:
  name: user-service
  namespace: production          # 必须指定 namespace
  labels:
    app.kubernetes.io/name: user-service
    app.kubernetes.io/version: "1.2.3"
    app.kubernetes.io/component: backend
    app.kubernetes.io/managed-by: helm
```

### Deployment 规范
```yaml
spec:
  replicas: 2
  selector:
    matchLabels:
      app.kubernetes.io/name: user-service
  template:
    spec:
      containers:
        - name: user-service
          image: registry.example.com/user-service:a1b2c3d   # 禁止 :latest
          ports:
            - containerPort: 8080
          # 必须设置资源限制
          resources:
            requests:
              cpu: "100m"
              memory: "128Mi"
            limits:
              cpu: "500m"
              memory: "512Mi"
          # 必须设置探针
          readinessProbe:
            httpGet:
              path: /health/ready
              port: 8080
            initialDelaySeconds: 10
            periodSeconds: 5
            failureThreshold: 3
          livenessProbe:
            httpGet:
              path: /health/live
              port: 8080
            initialDelaySeconds: 30
            periodSeconds: 10
          # 环境变量从 ConfigMap/Secret 注入，禁止硬编码敏感信息
          env:
            - name: DB_PASSWORD
              valueFrom:
                secretKeyRef:
                  name: user-service-secrets
                  key: db-password
```

### NetworkPolicy 默认 deny-all
```yaml
apiVersion: networking.k8s.io/v1
kind: NetworkPolicy
metadata:
  name: default-deny-all
  namespace: production
spec:
  podSelector: {}
  policyTypes:
    - Ingress
    - Egress
```

---

## Helm Values 规范

```yaml
# values.yaml - 所有可配置项必须有注释
replicaCount: 2

image:
  repository: registry.example.com/user-service
  # tag 由 CI/CD 在部署时覆盖，此处为开发默认值
  tag: "latest"
  pullPolicy: IfNotPresent

service:
  type: ClusterIP
  port: 80
  targetPort: 8080

# 资源配置 - 根据实际负载调整
resources:
  requests:
    cpu: 100m
    memory: 128Mi
  limits:
    cpu: 500m
    memory: 512Mi

# 自动扩缩容配置
autoscaling:
  enabled: false
  minReplicas: 2
  maxReplicas: 10
  targetCPUUtilizationPercentage: 70
```

---

## 禁止行为

- ❌ 不允许在 YAML 中硬编码密码、Token、私钥
- ❌ 不允许使用 `:latest` 标签（生产环境）
- ❌ 不允许省略 `resources.limits`（防止节点 OOM）
- ❌ 不允许省略 `readinessProbe`（确保流量只路由到就绪 Pod）
- ❌ 不允许省略 `namespace`（所有 K8s 资源必须指定命名空间）
