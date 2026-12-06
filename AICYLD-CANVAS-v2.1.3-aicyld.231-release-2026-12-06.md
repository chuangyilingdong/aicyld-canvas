# AICYLD Canvas v2.1.3-aicyld.231 发布报告

## 发布结果

- 生产版本：`v2.1.3-aicyld.231`
- 提交：`1f49ae6fa0d7d05f3530b5b7fc3c8b1f2916546d`
- 分支：`codex/canvas-release-20261129-196`
- 本地 Tag：`v2.1.3-aicyld.231` → `1f49ae6f`（远端未推送）
- 部署时间：2026-12-06 18:01 CST
- Bundle SHA-256：`db3ce4acec669825a29cc997a34a2c639e9650b9917335b9c3cf763bd6510486`
- 前端入口：`/static/index-CFKrxkLf.js`
- 前端入口 SHA-256：`ebd59677babd659c14a1dbdafa65947da7579606bd1c1c20f86d22de801f60dd`
- 前端 Bundle SHA-256：`d0cddc5291da4779aac9feea3ff8f33d006b83f864ee6d23d72eeaf1aa7d8ab5`
- 后端：Linux/amd64，glibc 2.35 兼容，Go 1.26.1
- Agent Host：Node 24.22.1

## 本次变更

- 新增 `POST /assistant/turns`：完成鉴权、画布/权限/附件/引用/技能和用户模型路由校验，创建持久化回合并向宿主提交，返回 `turnId`、`sessionId`、`requestId` 和状态。
- 新增 `GET /assistant/turns/:turnId/stream`：只读观测已提交回合，支持断线重连；观测断流不携带结算语义。
- 前端发送改为“先提交、再观测”，提交连接不再承担长模型回合。
- 保留 `POST /assistant/chat` 作为旧调用方兼容入口，但生产前端不再调用。
- 发布门禁新增提交/观测拆分的行为测试与源码契约。

## 验证

- `web/bun run build`：通过。
- Web release guard：通过，389 项。
- Agent Host：88 项通过。
- Go 分组测试：通过。
- TypeScript、Vite、bundle budget：通过。
- Linux/amd64 glibc 构建：Ubuntu 22.04 容器 smoke 通过，`ready=true`。
- Bundle `--verify-only`：生产机通过。
- 公网资源清单：897 个文件全部 HTTP 200，失败 0。
- SQLite：`integrity_check=ok`，外键违规 0，`assistant_model_routes=7`，`assistant_turns=115`。
- 服务：`aicyld-canvas`、`aicyld-main`、`aicyld-admin`、`nginx` 全部 active。

## 浏览器验收

使用现有 P0 测试账号在公网画布发送真实文本回合：

- `POST /api/assistant/turns`：HTTP 200，`X-Beeftv-Turn-Admission=admitted`，返回 `turnId`。
- `GET /api/assistant/turns/:turnId/stream`：HTTP 200，`Content-Type=application/x-ndjson`。
- 旧 `/api/assistant/chat` 请求数：0。
- 回合正常结束，助手回复“提交观测已连通”。
- 网关回执：DeepSeek 渠道 HTTP 200，耗时 1.156 秒。
- 截图：`release-artifacts/canvas-v2.1.3-aicyld.231/assistant-submit-observe-complete.png`

## 发布异常与处置

第一次 Linux 构建使用 Alpine/musl，生产 Ubuntu 主机启动时返回 systemd `203/EXEC`。部署脚本自动回滚到 `.230`，服务恢复健康。

随后改用 glibc 2.35 兼容工具链重新构建，在 Ubuntu 22.04 容器完成本地 smoke，并重新打包、生产机 `--verify-only`、上传和部署；第二次切换成功。

首次失败发布回滚点保留在：

- `/srv/aicyld/canvas/backups/pre-release-v2.1.3-aicyld.231-20261206-095131`

## 当前回滚点

- 完整备份：`/srv/aicyld/canvas/backups/pre-release-v2.1.3-aicyld.231-20261206-100127`
- 前一版前端：`/srv/aicyld/canvas/.web-dist.prev-v2.1.3-aicyld.231-20261206-100127`
- 本地发布产物：`outputs/v2.1.3-aicyld.231`

## 后续

- 继续补 429、余额不足的真实故障分类验收。
- 决定两个 P0 测试账号、测试画布和 6 条历史模型路由是否清理。
- 继续观察模型网关 429、5xx 和响应耗时。
