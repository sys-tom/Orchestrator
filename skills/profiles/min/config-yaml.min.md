# YAML [MIN]
lint: `yamllint {f}` → `kubeconform -strict {f}`(K8s) → `helm lint`(Helm)
format: 2空格缩进，禁止Tab，bool用true/false不用yes/no
k8s必须: namespace, resources.requests/limits, readinessProbe, livenessProbe
k8s禁止: :latest 镜像标签，无 namespace 的资源，硬编码密码
helm: values.yaml 所有字段必须有注释，敏感值用 secretKeyRef
❌ 禁止: hardcode 密码/token, :latest tag, 省略 resources.limits
