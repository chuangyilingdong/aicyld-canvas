# AICYLD 画布 BeefTV 能力接入记录（2026-12-05）

## 本轮完成

### 多项目运行状态与付费工具原地审批

严格按 BeefTV `ToolApprovalRecord`、`tool-precheck`、`active-summary` 与工作区胶囊链路接入：

- Schema v53 新增 `assistant_tool_approvals`，包含用户、画布、会话、回合、工具调用、目标摘要、积分报价和一次性状态。
- 内置宿主预算预检只覆盖 `canvas.media.upscale` 与 `canvas.video.smart_erase`；`canvas.generation.submit` 继续走 AICYLD 已有制作授权单，不重复生成通用审批。
- 宿主和外部 Agent 只能发起预检，不能自行批准；批准/拒绝由 UI session 或 owner 完成，并回传宿主信号。
- 正式执行时按 `turnId + operationId(callId) + opName + nodeIds + targetDigest` 原子消费一次性审批；目标变化不会复用旧批准。
- active summary 合并 SQLite 待审批、宿主忙碌会话和降级状态；宿主短暂不可达时不清空已发现的运行会话。
- 画布顶栏和侧栏接入运行胶囊，支持查看进行中/待确认数量、按积分展示报价、批准与拒绝；未伪造人民币金额。
- 侧栏按 BeefTV `workspace-active-projects.tsx` 接入完整项目分组：按时间/状态切换、“仅看进行中”、分组折叠和运行状态圆点。

涉及源码：

- `backend/internal/model/assistant_tool_approval.go`
- `backend/internal/operations/tool_approval.go`
- `backend/internal/operations/tool_precheck.go`
- `backend/internal/handler/assistant_tool_approval.go`
- `backend/internal/handler/assistant_active_summary.go`
- `web/src/stores/use-workspace-multi-project-store.ts`
- `web/src/components/layout/workspace-running-capsule.tsx`
- `web/src/components/layout/workspace-active-projects.tsx`

验收：

- Schema v53、审批幂等、用户隔离、单次消费、过期/关闭回合失效：通过。
- 宿主预检、宿主禁止自批、批准/拒绝信号、active summary 合并与降级：通过。
- 胶囊浏览器测试覆盖进行中/待确认计数、积分、批准、拒绝和页面无运行时错误：通过。
- 新增测试已进入 `verify:release-guard` 和独立 `verify:assistant-approval-guard`。
- 最终 `web/` 下 `bun run build`：通过。
  - 前端 332 pass / 0 fail / 2000 expect。
  - Agent host 84 pass / 0 fail / 690 expect。
  - Go 门禁、TypeScript、Vite、bundle budget 全部通过。

### 全局视频默认声音

严格按 BeefTV `videoDefaultAudio` 的 `model | on | off` 语义接入：

- `model`：使用模型能力默认和最近一次视频声音选择。
- `on` / `off`：覆盖新建视频与生成请求。
- 节点上显式 `generateAudio` 仍优先。
- 不支持原生音频的视频模型不会被人为开启。
- 新建节点、模型切换、实际提交、报价/依赖解析共用同一解析链。

AICYLD 适配：

- 偏好按工作区用户隔离保存，避免托管账号之间串设置。
- 存储路径：`<dataDir>/users/<sha256-user-id>/workspace-preferences.json`。
- 原子写、文件权限、版本号、枚举校验收口在后端。
- 读写沿用 `/assistant` 的 UI session 与只读客户端门禁。
- 前端只保留一份设置 store，当前仅开放 `videoDefaultAudio`，没有一次性引入 BeefTV 整张设置表。

涉及源码：

- `backend/internal/workspacesettings/store.go`
- `backend/internal/handler/assistant_settings.go`
- `web/src/services/api/workspace-preferences.ts`
- `web/src/stores/use-workspace-preferences-store.ts`
- `web/src/lib/canvas/canvas-generation-config.ts`
- `web/src/pages/settings/assistant-settings-pane.tsx`

验收：

- 后端存储、枚举、重启持久化、用户隔离：通过。
- `/assistant/workspace-preferences` GET/PATCH、非法值、未知字段、无凭据/只读客户端：通过。
- 前端强制覆盖、最近值回落、节点值优先、不支持模型：通过。
- 真实浏览器：保存 `off`，刷新后 GET 回读 `off`，无运行时错误。
- 最终截图：`outputs/workspace-video-default-audio-settings.png`。
- 完整 `web/` 下 `bun run build`：通过。
  - 前端 324 pass / 0 fail / 1952 expect。
  - Agent host 84 pass / 0 fail / 690 expect。
  - Go 门禁、TypeScript、Vite、bundle budget 全部通过。

## BeefAPI 音频分轨最小成本实付探测（2026-12-05）

按“只提交一个最小任务、不批量、不盲重试”执行，使用隔离数据目录和现有 3 秒 MP3：

- 源文件：49,390 bytes，3,000 ms。
- 请求：`seed-audio-1.5-stem-separation`，`stem_separation`，MP3，8,000 Hz，1 条源音频。
- BeefAPI 报价：本次预计需要 `¥0.508604`。
- 提交时账户剩余额度：`¥0.000000`。

真实结果：

- `paid-validation-stem-20261205-01`、`-02`：本地准备阶段失败，未发送模型。
- `paid-validation-stem-20261205-03`：已到达 BeefAPI，因 `sample_rate` 使用字符串被拒（`sample_rate must be a number`），未返回供应商任务号。
- `paid-validation-stem-20261205-04`：修复为数值后再次到达 BeefAPI，因账户余额不足被拒（`quota_user`），未返回供应商任务号。
- 任务 `6c8c6f2f42596665e229bf7c2c70d93c` 的本地计费字段：`billing_points=0`、`billing_reserved_points=0`、`billing_settled_points=0`、`billing_refunded_points=0`；未产生供应商任务，因此没有可下载的分轨结果。
- 本地 `/api/billing/balance` 为 `enabled=false, balance=0`，不能据此证明 BeefAPI 账户余额已扣费；本次拒绝信息中的 BeefAPI 账户余额明确为 ¥0。

本轮代码修复：

- `managed_audio.go` 增加 `stem_separation` 请求构造，校验单条音频、MP3/WAV 输出，并将 `sample_rate` 作为 JSON 数值发送。
- `beefapi/media.go` 允许音频工具声明 `MaxOutputs >= 1`，保留 upscale 单输出约束。
- 增加 `managed_audio_test.go` 与 `media_capability_test.go`，并把分轨回归加入 `verify:release-guard`。

结论：最小成本真实付费探测已完成到供应商提交闸门，但当前 BeefAPI 账户余额为 0，无法获得真实分轨文件；充值后只需重跑同一 3 秒单任务即可继续验收，不应扩大批量。

## RunningHub 豆包音频能力闭环修复（2026-12-05）

本轮对照 RunningHub 官方四份 API 文档和线上平台配置，补齐了此前“模型存在但前端不可发现、部分参数被静默忽略”的问题：

- 平台公开模型现在可携带 `mediaCapabilities` / `mediaCapabilitiesVersion`，但不暴露 `providerModelKey`。
- 音频分轨、视频配音和视频翻配分别下发专用媒体能力，前端不再依赖上游 endpoint 推断工具。
- 视频翻配的目标语言和对白增强通过 `providerOptions` 进入 RunningHub 请求。
- 分轨、视频配音和音频生成会真正发送所选采样率；OGG Opus 固定 48000 Hz。
- 视频配音的语速 `0.5～2`、音量 `0.5～2`、音调 `-12～12` 分别映射为 `speechRate`、`loudnessRate`、`pitchRate`。
- 分轨指令留空时使用默认拆分指令，与界面“可选”文案一致。
- 视频翻配针对 RunningHub 隐藏不被该端点支持的术语表、自定义字幕和伴随音轨格式，避免展示了却未发送。
- 新增平台公开能力、协议参数映射、默认指令和 providerOptions 回归测试，并纳入 `verify:release-guard`。

验收：

- `bun run verify:release-guard`：通过。
  - 前端门禁全部通过，包含新增助手模型显示回归。
  - Agent Host 84 pass / 0 fail。
  - 相关 Go 门禁全部通过。
- `bun run build`：通过，包含 TypeScript、Vite 和 bundle budget。
- `go test ./internal/platformchannels ./internal/protocol ./internal/generation` 专项测试：通过。

本轮没有提交真实 RunningHub 付费任务。真实分轨、配音、翻配结果与退款仍需在获得账户和付费授权后做最小样本验收。

## 托管助手模型显示修复（2026-12-05）

排查线上轮次 `a28dd35fdfdda4eca4a77417` 时确认：前端助手模型下拉框显示 `deepseek/deepseek-v4.1-flash`，但 Agent Host 进程实际使用平台配置的 `openai/gpt-6.2-sol-saver`。宿主连续三次返回 429 限流，最终归类为 `provider_rate_limited`；该轮没有工具调用或画布改动。

根因：

- 托管模式只有一个平台管理的 Agent Host 进程，浏览器本地 `assistantModel` 不会改变该进程模型。
- 原选择器在托管模式仍允许本地选择，造成显示模型与实际执行模型不一致。

修复：

- 托管模式只显示 `/assistant/status` 返回的宿主实际模型，并锁定选择器。
- 宿主状态缺失时不回退到本地旧模型，避免再次显示错误模型。
- 本地模式仍保留模型选择能力。
- 增加 `assistant-model-picker.test.ts`，纳入 `verify:release-guard`。

## 尚未完成

### 其他未验收

- BeefAPI 音频分轨真实结果（当前被账户余额拦截）、视频配音、视频翻译真实付费链路与退款。
- RunningHub 音频分轨、视频配音、视频翻译真实付费结果与退款；代码和本地协议链路已完成，尚缺真实付费验收。
- 3 条视频批量真实任务、单条停止、整批停止。
- BeefTV 统一设置中心与 MCP 设置剩余能力。

## 注意

- 不改写 AICYLD 预算语义来凑 BeefTV UI。
- 不凭印象新增 UI、轮询、审批状态机、计费或结果字段。
- 任何用户可见修复继续加入 `verify:release-guard`。
- 本轮已随 `v2.1.3-aicyld.228` 部署生产，详见同目录发布报告。
