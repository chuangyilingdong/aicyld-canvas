# AICYLD Canvas v2.1.3-aicyld.227 发布报告

## 发布结果

- 发布时间：2026-12-05 17:12 CST
- 版本：`v2.1.3-aicyld.227`
- 提交：`f83d4841555b46a4fc4432efc49c3147212e21c3`
- Bundle SHA-256：`d304fc16a9a6c92c25c04b2b57af97260b934b4adbed08fd5997d8e171e358f5`
- 前端入口：`/static/index-DBozWUk8.js`
- 前端入口 SHA-256：`bf694e1634de1b3579af5e1f950fda31f5b5322c0a44d599212a26f0bacb9693`
- 后端：Linux/amd64 static，Go 1.26.11
- Agent Host：Node 24.22.1
- 数据库：local schema 53，overlay schema 2

本次为完整同版切换，同时更新：

- 前端
- Go 后端
- Agent Host
- SQLite schema
- `RELEASE.json` 与版本元数据

## 发布内容

- 多项目运行胶囊、侧栏运行状态与宿主付费工具一次性审批。
- 音频分轨、视频配音、视频翻译的 BeefTV 媒体工具前后端接入。
- 全局视频默认声音、工作区偏好与助手活动摘要。
- Schema v53 新增 `assistant_tool_approvals`。
- 保留视频生成与视频二创工具拆分、核心产品参考图修复等现有能力。

## 构建与迁移验收

- `bun run build`：通过。
- 前端回归：333 pass / 0 fail。
- Agent Host：84 pass / 0 fail。
- TypeScript、Vite、Go release guard、bundle budget：通过。
- 生产库一致性副本迁移演练：52 → 53 通过。
- 迁移前后已有业务表行数不变；仅新增 `assistant_tool_approvals`。
- `integrity_check=ok`，外键违规 0。
- 蓝绿只读实例启动成功：版本、提交、Worker 状态正确，新接口路由存在。

## 生产验收

- `/api/health`：ready。
- 公网 `version.json`：`v2.1.3-aicyld.227`，提交 `f83d4841`。
- 公网入口包含 `/static/index-DBozWUk8.js`。
- 前端入口、音频分轨和运行胶囊关键静态资源：HTTP 200。
- `/api/assistant/active-summary`、`workspace-preferences`、`tool-approvals`：未登录返回 401，不再是旧后端的 404。
- 登录页无头浏览器渲染通过，截图：`release-artifacts/canvas-public-smoke-v227-20261205.png`。
- `activeWorkerTasks=0`。

## 首次切换保护

第一次切换已通过本地健康检查，但 nginx reload 后公网 curl 遇到一次连接重置，部署脚本自动回滚到 `.226`，生产库恢复为 schema 52。确认回滚完整后，为公网校验加入有界重试，并复用同一 bundle 再次部署成功。

## 回滚点

- 完整发布备份：`/srv/aicyld/canvas/backups/pre-release-v2.1.3-aicyld.227-20261205-091110`
- 前一版前端目录：`/srv/aicyld/canvas/.web-dist.prev-v2.1.3-aicyld.227-20261205-091110`
- 前一版前端压缩包：`/srv/aicyld/canvas/backups/web-dist.pre-v2.1.3-aicyld.227-20261205-091110.tar.gz`
- 发布包归档：`/srv/aicyld/canvas/backups/bundles/aicyld-canvas-v2.1.3-aicyld.227-f83d4841.tar.gz`

## 注意事项

- 后端重启会失效页面内存中的 UI session。发布前已经打开的旧标签页应刷新一次；未刷新标签页的系统级操作和新助手接口会返回 403，刷新后会创建新会话。
- BeefAPI 音频分轨真实结果仍受账户余额为 0 阻塞；本次没有再次提交付费任务。
