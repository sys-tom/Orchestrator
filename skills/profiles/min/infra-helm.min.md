# Helm [MIN]
lint: `helm lint {chart} --strict` → `helm template {r} {chart} | kubeconform -`
struct: Chart.yaml + values.yaml + templates/_helpers.tpl 必须存在
helpers: 所有资源用 _helpers.tpl 定义公共 labels，禁止各模板重复定义
values: 所有字段必须有注释，敏感值用 secretKeyRef，tag 由CI覆盖
deploy: helm upgrade --install --wait，生产禁止 image.tag:latest 或空tag
❌ 禁止: hardcode密码, 省略resources/probe, 不用_helpers.tpl, 无--wait
