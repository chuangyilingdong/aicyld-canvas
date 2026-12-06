# AICYLD Canvas v2.1.3-aicyld.232 发布报告

## 发布结果

- 生产版本：`v2.1.3-aicyld.232`
- 提交：`110638eb21b307eda53a5a69622f4d64c2840391`
- 分支：`codex/canvas-release-20261129-196`
- 部署时间：2026-12-06 19:00 CST
- Bundle SHA-256：`d6ddc5bbca85fbf6e9b04f0fa06a7bc37d217575afc62b80691ad4f4b77c4a7c`
- 前端入口：`/static/index-Ds1TdE7l.js`
- 前端入口 SHA-256：`ba0f7f949da3bc668c7038248a4c1c1dc3c9372b5b36d7a6ce38b94b41b281a7`
- 前端 Bundle SHA-256：`0d5b23d636358ac190a127bdcac3f6fb4848d0a67c448fc9505b07105a71c257`
- 后端：Linux/amd64，glibc 2.35 兼容，Go 1.26.1
- Agent Host：Node 24.22.1

## 本次变更

- 用户可见分类补齐：
  - `provider_rate_limited`：显示具体限流文案，仅允许用户稍后点击“继续处理”。
  - `provider_quota_exhausted`：显示检查账户余额文案，不提供继续按钮。
- `assistantTurnCanContinue` 只把限流加入可继续范围，余额不足和永久配置问题仍不可继续。
- 回归用例加入 `verify:release-guard`。
- 继续保留 `.231` 的“先提交、再观测”链路。

## 真实故障注入

使用测试账号 A、仅对其模型偏好生效的临时平台渠道和本机故障服务：

### 429 限流

- 上游返回 HTTP 429 + `rate_limit_error` / `rate_limit_exceeded`。
- 网关记录 3 次 429 重试，最终回合 `errorReason=provider_rate_limited`。
- 界面显示：“模型服务当前请求较多（触发限流），请稍后再点击继续处理。已完成的改动会保留。”
- “继续处理”按钮可见。
- 截图：`release-artifacts/canvas-v2.1.3-aicyld.232/rate-limit.png`

### 余额不足

- 上游返回 HTTP 429 + `insufficient_quota`。
- 网关记录 1 次请求，未自动重试，最终回合 `errorReason=provider_quota_exhausted`。
- 界面显示：“模型服务额度或余额不足，请检查账户余额后再试。已完成的改动会保留。”
- 不显示“继续处理”按钮。
- 截图：`release-artifacts/canvas-v2.1.3-aicyld.232/insufficient-quota.png`

### 清理

- 临时故障渠道已从平台渠道配置移除。
- 测试账号 A 的助手模型偏好已恢复到原值。
- 两个 P0 测试账号、测试画布和历史路由记录按要求保留。

## 验证

- `web/bun run build`：通过。
- Web release guard：通过，393 项。
- Agent Host：88 项通过。
- Go 分组测试：通过。
- TypeScript、Vite、bundle budget：通过。
- Ubuntu 22.04 glibc 容器后端 smoke：`ready=true`。
- 生产机 bundle `--verify-only`：通过。
- 公网资源清单：897 个文件全部可用，失败 0。
- SQLite：`integrity_check=ok`，外键违规 0。
- 服务：`aicyld-canvas`、`aicyld-main`、`aicyld-admin`、`nginx` 全部 active。

## 回滚点

- 完整备份：`/srv/aicyld/canvas/backups/pre-release-v2.1.3-aicyld.232-20261206-105956`
- 前一版前端：`/srv/aicyld/canvas/.web-dist.prev-v2.1.3-aicyld.232-20261206-105956`
- 本地发布产物：`outputs/v2.1.3-aicyld.232`

## Tag

- 本地 Tag：`v2.1.3-aicyld.232` → `110638eb`（远端未推送）
