# AICYLD Canvas v2.1.3-aicyld.228 发布报告

## 发布结果

- 发布时间：2026-12-05 21:11 CST
- 版本：`v2.1.3-aicyld.228`
- 提交：`76d0a49450adea4adf15ebadc1ff2975aefff412`
- Bundle SHA-256：`60d819b515c93f6518a3941af6fcd226890be409d069de8023047b6d6e58c413`
- 前端入口：`/static/index-Ge06rmU1.js`
- 前端入口 SHA-256：`e70da2d1299f313cfb3155f2b027486577855f05c9c51c9510cc648264c05c29`
- 后端：Linux/amd64 static，Go 1.26.11
- Agent Host：Node 24.22.1
- 数据目录 schema：53

## 发布内容

- 完成 RunningHub 豆包音频分轨、视频配音和视频翻配的前端能力发现、参数透传与协议适配。
- 修复托管助手模型显示与实际执行不一致：托管模式显示并锁定 Agent Host 实际模型，不再显示无效的本地选择。
- 保留本地工作区的助手模型自由选择。

## 构建与验证

- `bun run build`：通过。
- 完整 `verify:release-guard`：通过。
- Agent Host Node 24.22.1 Linux 运行包校验：通过。
- 发布 bundle `--verify-only`：通过。
- 隔离 Linux 后端 smoke：`ready=true`、schema ready、activeWorkerTasks=0。

## 生产验收

- 公网 `version.json`：`v2.1.3-aicyld.228`，提交 `76d0a494`。
- 公网入口：`/static/index-Ge06rmU1.js`，HTTP 200，入口 SHA-256 匹配。
- `/api/health`：ready。
- 数据库：`integrity_check=ok`，外键违规 0。
- 活跃生成任务：0。
- Agent Host 实际模型仍为平台配置的 `openai/gpt-6.2-sol-saver`；修复后前端会显示该实际模型并锁定，不再误显示 DeepSeek。

## 回滚点

- 完整发布备份：`/srv/aicyld/canvas/backups/pre-release-v2.1.3-aicyld.228-20261205-131037`
- 前一版前端目录：`/srv/aicyld/canvas/.web-dist.prev-v2.1.3-aicyld.228-20261205-131037`
- 前一版前端压缩包：`/srv/aicyld/canvas/backups/web-dist.pre-v2.1.3-aicyld.228-20261205-131037.tar.gz`

## 注意

- 服务器原部署脚本未记录新的前端哈希和回滚路径，已在发布后更新为仓库当前脚本并修正 `.228` 的 `RELEASE.json` 元数据。
- RunningHub 音频真实付费结果仍需在账户和付费授权明确后做最小样本验收。
