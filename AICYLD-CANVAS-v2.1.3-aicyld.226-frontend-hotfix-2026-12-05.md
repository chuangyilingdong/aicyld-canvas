# AICYLD Canvas 前端热修发布报告（2026-12-05）

## 发布范围

- 修复“核心产品参考图”校验把所有道具误判为核心产品，导致部分镜头点击“生成分镜图”无响应。
- 仅部署前端；后端、Agent Host 和数据库未切换。

## 版本与产物

- 版本：`v2.1.3-aicyld.226`
- 前端构建 ID：`v2.1.3-aicyld.226:7a1a86eb:2026-12-05T07:15:10.503Z`
- 前端包 SHA-256：`3811d54bf9d410e372df3c413bd42ccebc45234999c07f368c7b005945c64c52`
- 新入口：`/static/index-CoG-g0Tw.js`
- 旧入口保留：`/static/index-DphU7S-R.js`
- 生产 `index.html` SHA-256：`5d61f84c256b3b84876158dc6e6d198e54c2495a6cfd527ccc860b485b3bfcae`
- 生产项目分块 `project-0X7UdKjP.js` SHA-256：`8b92790724167a0154ea6e901ff339e07daf9932c55ba530653c000d60881731`

## 验证

- `bun run build` 完整通过：333 项前端回归、Go、Agent Host、TypeScript、Vite 和 bundle budget。
- 专项回归：核心产品校验与辅助道具误判测试 16 项通过。
- `aicyld-canvas.service`：active
- `nginx`：active
- `/api/health`：ready、schema ready、database/runtime/schema 正常。
- `https://hb.aicyld.com.cn/` 返回新入口，新入口和旧入口均返回 200。
- 首页与 `version.json` 均返回 `Cache-Control: no-store`。
- 无头 Chrome 实际加载并渲染公开登录页，截图见 `release-artifacts/canvas-public-smoke-20261205.png`。
- 本地构建文件与生产静态文件哈希一致。

## 回滚

- 前端目录回滚：`/srv/aicyld/canvas/.web-dist.prev-v2.1.3-aicyld.226-20261205-073542`
- 前端压缩备份：`/srv/aicyld/canvas/backups/web-dist.pre-v2.1.3-aicyld.226-20261205-073542.tar.gz`
- 版本元数据备份：`/srv/aicyld/canvas/backups/release-meta.pre-v2.1.3-aicyld.226-20261205-073542`

## 说明

生产运行期间存在 1 个后台活动任务，本次为前端原子切换，未停止后端，也未干扰任务执行。账号内目标镜头需刷新页面后重新点击生成。
