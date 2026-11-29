# AICYLD 画布 v2.1.3-aicyld.188 发布报告

发布时间：2026-11-29 17:36（Asia/Shanghai）

## 结论

`v2.1.3-aicyld.188` 已发布到生产画布，健康检查、数据库迁移、模型能力、前端入口和创作助手状态均通过。MAGI-2 的 `reference_to_video` 保留，没有下架。

## 发布信息

- 入口：https://hb.aicyld.com.cn/
- 服务：`aicyld-canvas.service` / `nginx` 均为 active
- 版本：`v2.1.3-aicyld.188`
- 源码基线：`5c5c66e46ff2286d847df46d95913a19b4d53bb1` + 发布工作区未提交改动
- 发布目录：`/srv/aicyld/releases/canvas-v2.1.3-aicyld.188-20261129-1718`
- 前端入口：`/static/index-GkkdkByg.js`
- 前端入口 SHA-256：`be454184f28ce9ac74f21bba41a81a440a1d3dd11f3e99e5e07d18152fa4f51b`
- 生产 `index.html` SHA-256：`ae8222b29d8479c857505ec0dd27f686e1b7704ebbbf6ea62a65b5d8f38dd9a6`
- 后端二进制 SHA-256：`5bf86b1212552b5ed2d9459ed74b1fe0042d5f10de6c94644497c25cbbe5c2a0`
- 前端包 SHA-256：`ae81b584d0ff31c23ffdf974b4c067ad5603a602cbb08ce8f94d59eda7dd0930`
- 后端源码包 SHA-256：`ae063b6bd972376f81fe2254052fae8de0f4c96be459f452c8b1e5cedfd70785`

## 本版包含

- RunningHub `image_job_id` / `provider_request_id` 写入统一，schema v50 回填任务和当前 route attempt。
- 确认 operation 404 时结束 `submitting`，清空孤儿 operation，允许重新生成；不确定网络结果仍保留 `unknown`。
- MAGI-2 文生、图生、首尾帧和参考生视频四种模式全部保留。
- MiniMax 图片尺寸改为上游白名单，禁止 `1024x1824` 等自定义尺寸。
- 批量参考素材按素材身份去重、并发限流和短期复用，整批同因失败时聚合到批次根节点。
- 余额接口增加短期缓存与陈旧余额降级。
- 画布 document patch 遇到 SQLite busy/locked 自动重试一次。
- 助手历史加载先等待 readiness，避免冷启动 503。
- 同步当前发布工作区里的 Wan 2.7 视频编辑/续写、字幕擦除和 RunningHub 最新视频能力。

## 生产验证

- `/api/health`：`ready=true`，`activeWorkerTasks=0`，数据库、运行时、schema 检查均为 true。
- SQLite `PRAGMA quick_check`：`ok`。
- 最新迁移：`50 / unify-image-provider-request-id`。
- `image_job_id` 非空但 `provider_request_id` 为空的任务数：`0`。
- 当前 route run 中任务号已存在但 route attempt 任务号为空的记录数：`0`。
- MAGI-2 operations：`text_to_video`、`image_to_video`、`first_last_frame`、`reference_to_video`。
- MAGI-2 `reference_to_video` 限制：最多 10 图、5 视频、5 音频，最少 0 图。
- MiniMax H3 Image 文生图和图片编辑的 `allowCustom=false`。
- 新视频/字幕模型已在生产模型配置中出现。
- `/api/assistant/status` 从 `host_starting` 在数秒内进入 `available=true`。
- 外部入口和 `/static/index-GkkdkByg.js` 均返回 HTTP 200。
- 浏览器访问入口正常加载登录页；匿名访问产生预期 401，不出现前端白屏或脚本崩溃。
- 浏览器截图：`C:\Users\Administrator\Documents\生产环节发布前\release-artifacts\canvas-v2.1.3-aicyld.188-20261129-1718\aicyld-188-prod-home.png`
- 发布后启动日志无 panic、fatal error 或启动失败。

## 门禁

- `bun run build`：通过。
- 发布回归门禁：213 个前端测试通过，0 失败。
- 后端协议、数据库、模型能力、任务恢复、计费缓存、上传去重和画布专项测试通过。
- 前端构建通过 `tsc`、Vite 和 canvas bundle budget。

## 回滚

发布脚本带有自动回滚；本次前两次验证失败均在切换后自动恢复到 `.187`，最终发布成功。

回滚目录：

`/srv/aicyld/releases/canvas-v2.1.3-aicyld.188-20261129-1718/rollback`

包含：

- `open_ai_canvas.db`：发布前 SQLite 快照
- `infinite-canvas-backend.before`：`.187` 后端二进制
- `web-dist.before.tar.gz`：`.187` 前端包
- `VERSION.before`、`RELEASE.json.before`
- `hashes-before.txt`

由于本版包含 schema v50，回滚时需要同时恢复 SQLite 快照和旧二进制，不能只替换二进制。

## 说明

本次没有执行付费视频生成。MAGI-2 保留与准入能力通过生产模型配置和既有 quote 回归验证，实际付费稳定性仍应继续按上游错误码监控。
