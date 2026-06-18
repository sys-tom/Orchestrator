# Dockerfile [MIN]
lint: `hadolint {f}` → `trivy image {name}:{tag}`(构建后)
must: multi-stage build, 非root USER, HEALTHCHECK, EXPOSE, .dockerignore
base: 指定精确版本(python:3.12.4-slim-bookworm)，禁止:latest
layer: 先COPY依赖文件再COPY源码，合并RUN减少层数，清理apt缓存
cmd: 优先 ENTRYPOINT + CMD，不用 ADD(用COPY代替)
❌ 禁止: :latest, root用户运行, 无HEALTHCHECK, 镜像内hardcode密码, ADD
