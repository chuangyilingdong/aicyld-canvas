# AICYLD Canvas v2.1.3-aicyld.233 发布报告

## 发布结果

- 生产版本：`v2.1.3-aicyld.233`
- 画布提交：`e39d0c0a693d5a3e2241bc68ad283990b0942d31`
- 管理端提交：`f1c471c`
- 分支：`codex/canvas-release-20261129-196`
- 本地 Tag：`v2.1.3-aicyld.233` → `e39d0c0a`
- 部署时间：2026-12-06 20:50 CST
- 画布 Bundle SHA-256：`c7c14488612bab88341a67e05da204888b0eeb35fd07a59b6b92b010795f580a`
- 前端入口：`/static/index-B0-lIjy0.js`
- 前端入口 SHA-256：`4aa0e9a3d4015ebdf7d596b88775ac9fa9f4da7b59dac9166a67e0bf9ad37734`
- 后端：Linux/amd64，glibc 2.35 兼容，Go 1.26.1
- Agent Host：Node 24.22.1

## 发布内容

### 实际模型路由诊断

管理端新增页面：`https://admin.aicyld.com.cn/ops/canvas-diagnostics`

- 按用户、渠道、上游模型聚合请求量、成功率、P50/P95 耗时。
- 支持直接输入 `turnId` 查询：
  - 用户、画布、回合状态
  - 回合开始时选择的模型
  - 实际解析的渠道、上游模型和协议
  - 回合固定结果是否已锁定
  - 每次派发的状态、HTTP 状态、错误原因、首字耗时和总耗时
- 错误分类覆盖：
  - 限流 `rate_limited`
  - 余额不足 `quota_exhausted`
  - 上游 5xx / 不可用 `provider_unavailable`
  - 模型下线 / 变更 `model_unavailable`
  - 首字超时 `first_byte_timeout`
  - 流中断 `stream_interrupted`

### 告警阈值

- 最近连续 3 次请求返回 5xx。
- 当前窗口限流占比超过 20%。
- 最近连续 3 次请求首字延迟超过 30 秒。

### 可观测证据

- Agent Host 派发账本新增 `firstByteMs`。
- 模型异常回执会带上当前 `dispatchIndex`，可直接归并到对应派发。
- 聚合读取仍然只消费白名单机器码和受限标识，不导出提示词、密钥或上游响应正文。

## 生产验收

### 服务与入口

- `aicyld-canvas`、`aicyld-main`、`aicyld-admin`、`nginx` 全部 `active`。
- Canvas ready，活跃后台任务 0，Schema v1 ready。
- 公网 Canvas 资源：897 个全部 HTTP 200，失败 0。
- 公网管理端资源：383 个全部 HTTP 200，失败 0。
- SQLite：`integrity_check=ok`，外键违规 0。
- 数据库规模：助手模型路由 16 条，助手回合 124 条。

### 24 小时诊断聚合

- 账本覆盖：`complete`
- 账本记录：159
- 匹配派发：29
- 已结算请求：28
- 成功率：50.0%
- P50：33 ms
- P95：15804 ms
- 错误分类：上游不可用 6、余额不足 2、限流 6
- 告警：限流占比 21.4%，超过 20% 阈值

说明：当前窗口包含 `.231/.232` 的隔离故障注入回合，因此成功率与错误分类是验收数据，不代表正常用户长期质量。

### turnId 真实回查

验收回合：`ae70e3ab6b61c0d3f02758ba`

- 用户：`sso_cmxbdgymr0ainb841p9yv51jo`
- 请求模型：`aicyld-codex-fault-232::fault-insufficient`
- 上游模型：`fault-insufficient`
- 渠道：`aicyld-codex-fault-232`
- 回合固定：已锁定
- HTTP：429
- 最终分类：`provider_quota_exhausted` / `quota_exhausted`
- 总耗时：30 ms

![管理端模型路由诊断](./release-artifacts/canvas-v2.1.3-aicyld.233/admin-diagnostics.png)

浏览器验收结果：页面、聚合、`turnId` 定位和余额不足分类均可见，控制台错误 0。

### 管理端发布

- 前端入口：`/assets/index-XrrRTlWD.js`
- 前端入口 SHA-256：`92835d72b70c868980ec613ea031324c885b95c0c2bfbf2fa7a0bd65faa7e73b`
- 服务端入口 SHA-256：`2fb4208539b457792ca0f9bd2bf23877e59cb632068bd32cb4de44c44946cf41`
- 诊断路由 SHA-256：`cbcb22f7ca79fd6627afe451802ef00991265e354efc4574fb5448379ae2571e`
- 管理端构建包 SHA-256：`a7fd9fc62587671731f16a365cdbc167b693736207fd4fc7b68e5a0c65465ecd`

## 验证

- `web/bun run build`：通过。
- Web release guard：395 项通过。
- Agent Host：88 项通过。
- Go 分组测试、TypeScript、Vite、bundle budget：通过。
- Ubuntu 22.04 glibc 容器后端 smoke：`ready=true`。
- 内部诊断接口 smoke：返回 `coverage`、`summary`、`groups`、`recent` 契约。
- 管理端 `npm run build`：通过，原有发布门禁通过。
- 生产机 Bundle `--verify-only`：通过。
- 浏览器验收：通过。

## 发布异常与回滚

首次管理端部署在生成验收 JWT 时从错误工作目录执行 `node`，报 `Cannot find module 'jsonwebtoken'`；部署脚本自动恢复旧 `dist`，管理端保持 active、登录 200。修正为在 `/srv/aicyld/admin-prod` 下执行后重新部署成功。该异常没有进入生产流量。

## 回滚点

- 画布完整备份：`/srv/aicyld/canvas/backups/pre-release-v2.1.3-aicyld.233-20261206-124939`
- 画布前端回滚目录：`/srv/aicyld/canvas/.web-dist.prev-v2.1.3-aicyld.233-20261206-124939`
- 管理端备份：`/srv/aicyld/admin-prod/backups/dist.pre-canvas-diagnostics-20261206-210856.tar.gz`
- 管理端旧目录：`/srv/aicyld/admin-prod/.dist.prev-canvas-diagnostics-20261206-210856`

## 产物

- 画布生产包：`outputs/v2.1.3-aicyld.233/aicyld-canvas-v2.1.3-aicyld.233-e39d0c0a.tar.gz`
- 管理端包：`release-artifacts/admin-canvas-diagnostics-20261206.tar.gz`
- 验收截图：`release-artifacts/canvas-v2.1.3-aicyld.233/admin-diagnostics.png`
- 浏览器验收 JSON：`release-artifacts/canvas-v2.1.3-aicyld.233/admin-diagnostics.json`

## 保留项

- 两个 P0 测试账号、测试画布和历史路由均保留。
- 未修改正常用户助手模型偏好。
- `.231/.232` 临时故障渠道早已移除；本次没有新增故障渠道。
