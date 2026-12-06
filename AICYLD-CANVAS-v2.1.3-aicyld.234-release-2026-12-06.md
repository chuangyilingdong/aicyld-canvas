# AICYLD Canvas v2.1.3-aicyld.234 发布报告

## 发布结果

- 生产版本：`v2.1.3-aicyld.234`
- 画布提交：`20ab3928054dddc7e2c8db62d8061fbe541b185d`
- 管理端提交：`fc72554`
- 本地 Tag：`v2.1.3-aicyld.234` → `20ab3928`
- 画布 Bundle SHA-256：`bdd3043bb55c348996175eb4acde9248bd4093b3adb12a491b23a717fe5ff250`
- 前端入口：`/static/index-C_sCiOdq.js`
- 前端入口 SHA-256：`49d0e3d495fe73e495e4d3b161591fcb3132a08c59535c216ae7ec0d9a0d92b9`
- 管理端入口：`/assets/index-B5aAECBM.js`
- 管理端入口 SHA-256：`c7c826fc7dd7a3732188617028c7b00d4c987565486c3d0a80a85bed2f8ac6e2`

## 本次变更

### 默认隔离验收数据

诊断面板默认排除：

- P0 测试账号 A：`sso_cmxbdgymr0ainb841p9yv51jo`
- P0 测试账号 B：`sso_cmxbdgyt20aiob841clmm7qvb`
- 所有 `aicyld-codex-fault-*` 故障注入渠道

页面显示已排除的请求数。需要排障时可手动打开“包含验收数据”，并显示黄色风险提示。

### turnId 精确查询

即使默认排除验收数据，直接输入验收回合 `turnId` 仍会返回完整信息，并标记：

- “验收数据”
- `acceptanceReason=p0_test_account`
- 对应的错误分类、耗时和路由

### 用户可读映射

修复 Canvas 的 `sso_` 用户 ID 到主站用户名映射：

- `sso_cmw2waw7a0018f9cwtay4mfln` → `was`
- `sso_cmxbdgymr0ainb841p9yv51jo` → `codex-p0-20261206-a`
- `sso_cmxbdgyt20aiob841clmm7qvb` → `codex-p0-20261206-b`

## 生产验收

### 默认视图

- 已结算请求：18
- 成功：18
- 失败：0
- 成功率：100%
- 已排除验收请求：21
- P50：6359 ms
- P95：30294 ms
- 告警：0

### 包含验收数据

- 已结算请求：39
- 成功：25
- 失败：14
- 成功率：64.1%
- 限流：6
- 余额不足：2
- 上游 5xx / 不可用：6
- 分组：9

### turnId 回查

`ae70e3ab6b61c0d3f02758ba`

- 验收数据：是
- 原因：`p0_test_account`
- 用户名：`codex-p0-20261206-a`
- 请求模型：`aicyld-codex-fault-232::fault-insufficient`
- 上游模型：`fault-insufficient`
- 渠道：`aicyld-codex-fault-232`
- HTTP：429
- 分类：`provider_quota_exhausted` / `quota_exhausted`
- 耗时：30 ms

## 页面验收

- 默认过滤视图：[admin-diagnostics-filtered.png](./release-artifacts/canvas-v2.1.3-aicyld.234/admin-diagnostics-filtered.png)
- 包含验收数据：[admin-diagnostics-include-acceptance.png](./release-artifacts/canvas-v2.1.3-aicyld.234/admin-diagnostics-include-acceptance.png)
- 验收回合定位：[admin-diagnostics-turn-acceptance.png](./release-artifacts/canvas-v2.1.3-aicyld.234/admin-diagnostics-turn-acceptance.png)
- 浏览器验收 JSON：[admin-diagnostics-filtered.json](./release-artifacts/canvas-v2.1.3-aicyld.234/admin-diagnostics-filtered.json)

浏览器控制台错误 0。

## 验证

- `web/bun run build`：通过
- Web release guard：395 项通过
- Agent Host：88 项通过
- Go 分组测试、TypeScript、Vite、bundle budget：通过
- 管理端 `npm run build`：通过
- Ubuntu 22.04 后端 smoke：`ready=true`
- 验收数据过滤契约：默认 false、显式 true 均通过
- Canvas 公网资源：897 个全部 HTTP 200
- 管理端公网资源：383 个全部 HTTP 200
- SQLite：`integrity_check=ok`，外键违规 0
- 服务：`aicyld-canvas`、`aicyld-main`、`aicyld-admin`、`nginx` 全部 active

## 远端发布回执

- `.231`：https://github.com/chuangyilingdong/aicyld-canvas/releases/tag/v2.1.3-aicyld.231
- `.232`：https://github.com/chuangyilingdong/aicyld-canvas/releases/tag/v2.1.3-aicyld.232
- `.233`：https://github.com/chuangyilingdong/aicyld-canvas/releases/tag/v2.1.3-aicyld.233
- `.234`：https://github.com/chuangyilingdong/aicyld-canvas/releases/tag/v2.1.3-aicyld.234

四个 Release 均由精确指向生产提交的临时发布分支触发，分支完成后已删除。

`.234` 远端 CI 包 SHA：`b30471b97eca36234682b05e77b848cd0de68d56c0a237371f6b76c26e9fe6ce`

GitHub Actions 会按同一源码重新构建发布包，因此远端 CI 包 SHA 与生产现场包 SHA 不同；生产实际使用 SHA 以本报告和服务器 `RELEASE.json` 中的 `bdd3043b...` 为准。

## 回滚点

- Canvas：`/srv/aicyld/canvas/backups/pre-release-v2.1.3-aicyld.234-20261206-140959`
- Canvas 前端：`/srv/aicyld/canvas/.web-dist.prev-v2.1.3-aicyld.234-20261206-140959`
- 管理端：`/srv/aicyld/admin-prod/backups/dist.pre-canvas-diagnostics-20261206-221553.tar.gz`
- 管理端旧目录：`/srv/aicyld/admin-prod/.dist.prev-canvas-diagnostics-20261206-221553`

## 产物

- 生产包：`outputs/v2.1.3-aicyld.234/aicyld-canvas-v2.1.3-aicyld.234-20ab3928.tar.gz`
- 管理端包：`release-artifacts/admin-canvas-diagnostics-20261206.tar.gz`
- 验收截图：`release-artifacts/canvas-v2.1.3-aicyld.234/`
