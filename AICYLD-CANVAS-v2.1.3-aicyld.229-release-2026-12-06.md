# AICYLD Canvas v2.1.3-aicyld.229 发布报告

## 发布结果

- 发布时间：2026-12-06 00:04 CST
- 版本：`v2.1.3-aicyld.229`
- 提交：`1ac21a4bb3532230a939ee4254a44d20d1d839b4`
- Bundle SHA-256：`ce8231db4eedf966ac8f2db77f5c23e0f22cad06a2c52292220359adce2d0e52`
- 前端入口：`/static/index-KxptqCVM.js`
- 前端入口 SHA-256：`fa54ceec8987b9d6f540f5af5c98fbad44af256078a179342fdd8075babae555`
- 前端 Bundle SHA-256：`b004c4bbf5fa4eb0acb71aebe596b62ab4e00106b320b465f2d321c17fb5f271`
- 后端：Linux/amd64 static，Go 1.26.1
- Agent Host：Node 24.22.1
- 数据库迁移：v54，新增 `assistant_model_routes`

## 发布内容

- 每个用户独立持久化 `assistantModel`，托管模式恢复真正的模型选择器。
- 新回合开始时固定用户选择；运行中的回合不会因后续切换而换型。
- Agent Host 改为通过本机 Go 模型网关请求模型，按 turn/session 解析用户与平台渠道。
- 网关在服务端注入上游凭据并透传 SSE、429、余额不足、模型下线和鉴权错误。
- Agent Host 只持有占位密钥 `aicyld-model-gateway`，不接触上游 API Key。
- 托管模型配置自动保存增加基线保护，个人助手选择不会写回共享模型配置。

## 构建与验证

- `web/bun run build`：通过。
- 完整 `verify:release-guard`：通过。
- 前端回归测试：340 个通过。
- Agent Host 测试：86 个通过。
- Linux 后端容器构建：通过。
- 发布包 `--verify-only`：通过。
- Linux 后端隔离 smoke：`ready=true`、schema ready、activeWorkerTasks=0。
- 公网前端清单：897 个资源全部可用，失败 0。
- 浏览器 smoke：公网登录页正常加载；未登录 bootstrap 的 401 属于预期行为。

## 生产验收

- 公网 `version.json`：`v2.1.3-aicyld.229`，提交 `1ac21a4b`。
- 公网入口：`/static/index-KxptqCVM.js`，HTTP 200，入口 SHA-256 匹配。
- `/api/health`：`ready=true`，版本 `.229`，提交 `1ac21a4b`。
- 服务：`aicyld-canvas`、`aicyld-main`、`aicyld-admin`、`nginx` 全部 active。
- SQLite：`integrity_check=ok`，外键违规 0，`assistant_model_routes` 表已创建。
- Agent Host 进程环境：
  - `BEEFTV_AGENT_MODEL_GATEWAY=1`
  - `BEEFTV_AGENT_BASE_URL=http://127.0.0.1:8080/api/assistant/model-gateway/v1`
  - `BEEFTV_AGENT_API=openai-completions`
  - `BEEFTV_AGENT_API_KEY=aicyld-model-gateway`
- 模型网关未认证请求会被工作区身份层拒绝，不能从公网直接调用。

## 回滚点

- 完整发布备份：`/srv/aicyld/canvas/backups/pre-release-v2.1.3-aicyld.229-20261205-160249`
- 前一版前端目录：`/srv/aicyld/canvas/.web-dist.prev-v2.1.3-aicyld.229-20261205-160249`
- 前一版前端压缩包：`/srv/aicyld/canvas/backups/web-dist.pre-v2.1.3-aicyld.229-20261205-160249.tar.gz`

## 产物与截图

- 本地发布产物目录：`outputs/v2.1.3-aicyld.229`
- 发布包：`outputs/v2.1.3-aicyld.229/aicyld-canvas-v2.1.3-aicyld.229-1ac21a4b.tar.gz`
- 公网截图：`release-artifacts/canvas-v2.1.3-aicyld.229-20261206/prod-home.png`

## 说明

- 部署脚本只更新基础版本字段，本次发布后已同步修正 `RELEASE.json` 的发布范围、发布说明、测试计数与数据库验收字段。
- 真实多用户 DeepSeek/GPT 双模型请求仍建议登录生产账号后做一次最小样本验收，确认两个用户的新回合分别命中所选模型。
