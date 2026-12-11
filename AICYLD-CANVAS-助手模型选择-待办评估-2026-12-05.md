# AICYLD Canvas 助手模型选择：现状评估与续做清单

## 结论

当前线上 `v2.1.3-aicyld.228` 的修复只是**防止界面误显示**，不是 BeefTV 的完整产品语义。

正确语义应当是：

- 每个用户可以选择自己的助手模型。
- 选择写入用户工作区设置，而不是只存在浏览器本地。
- 新回合按该用户的选择调用模型。
- 切换模型不能串到其他用户，也不能要求所有正在使用的用户一起换模型。
- 切换发生在空闲时可直接生效；正在执行的回合不能被中途换模型。

BeefTV 桌面版通过“单工作区 Agent Host + 用户工作区设置 + 模型指纹变化重启宿主”实现这一点。AICYLD 是托管多用户架构，不能直接照搬“重启全局宿主”，需要补用户级路由层。

## 当前线上状态

- 版本：`v2.1.3-aicyld.228`
- 提交：`76d0a49450adea4adf15ebadc1ff2975aefff412`
- 当前平台 `assistantModel`：`aicyld-runninghub-llm-global::openai/gpt-6.2-sol-saver`
- 当前 Agent Host 环境：`BEEFTV_AGENT_MODEL=openai/gpt-6.2-sol-saver`
- `.228` 行为：托管模式下助手选择器显示并锁定宿主实际模型；本地模式仍可选择。

这不是最终方案，后续应恢复可选择，并真正按用户路由。

## BeefTV 参考

关键源码：

- `web/src/pages/canvas/canvas-assistant-model-picker.tsx`
- `web/src/lib/assistant-model.ts`
- `web/src/stores/use-workspace-settings-store.ts`
- `web/src/services/api/workspace-settings.ts`
- `web/src/pages/canvas/use-assistant-host-status.ts`
- `backend/internal/workspacesettings/snapshot.go`
- `backend/internal/handler/workspace_settings.go`
- `backend/internal/assistantruntime/host.go`
- `backend/internal/assistantruntime/node_proxy_test.go`

BeefTV 链路：

1. 用户选择 `assistantModel`。
2. 设置保存到工作区 `defaultModels.assistantModel`。
3. 前端同步配置 store，发送前等待保存完成。
4. 宿主状态接口比较当前进程模型指纹与目标 provider 指纹。
5. 空闲时重启宿主；忙碌时报告 `host_busy`，等待当前回合结束后再切换。
6. 新回合使用新模型。

因为 BeefTV 桌面版通常是一个用户对应一个本地宿主，这套逻辑可以直接成立。

## AICYLD 现有差距

### 1. 用户设置没有持久化 assistantModel

`backend/internal/workspacesettings/store.go` 当前只有：

```json
{"videoDefaultAudio":"model|on|off"}
```

`web/src/services/api/workspace-preferences.ts` 和 `use-workspace-preferences-store.ts` 也只支持视频默认声音。

`backend/internal/handler/assistant_settings.go` 的 PATCH 目前要求 `videoDefaultAudio != nil`，所以即使前端提交 `assistantModel` 也会被拒绝。

### 2. 前端仍是本地伪选择

`web/src/pages/canvas/canvas-assistant-model-picker.tsx` 和 `web/src/lib/assistant-model.ts` 在 `.228` 被改成托管模式锁定。后续需要恢复 Web 端选择器，但选择结果必须持久化到用户工作区设置。

### 3. Agent Host 是全局单模型

`agent-host/server.mjs` 启动时读取一个 `BEEFTV_AGENT_MODEL`；所有用户共用这一进程。仅修改某个用户的设置不会改变模型。

### 4. 全局重启无法满足多用户

`backend/internal/handler/agent_proxy.go` 的模型指纹检查会重启空闲全局宿主。若直接把它接到用户选择上，会让一个用户的选择影响全部用户，并可能反复重启。

### 5. 缺少“模型切换中/忙碌”产品状态

需要区分：

- 设置已保存，下一回合生效；
- 当前回合运行中，暂不能切换；
- 模型路由不可用；
- 用户选择的模型已从目录移除。

不能把 `host_busy`、`provider_rate_limited` 和配置保存失败混成同一种错误。

## 推荐架构：单宿主 + 用户级模型网关

优先级最高，风险低于“每用户一个宿主进程”。

### 核心

保留单个 Agent Host 进程，但不再让它直连固定模型。它把所有模型请求发到 Go 的同源模型网关；网关按当前会话所属用户解析其 `assistantModel`，再选择平台渠道、凭据和上游地址。

### 请求身份

Agent Host 的模型 Fetch 层已经能拿到 `turnId`、`canvasId`、`sessionId`。在 `agent-host/model-fetch-proxy.mjs` 中为网关请求增加内部头：

```text
X-Beeftv-Agent-Token: <宿主服务令牌>
X-Beeftv-Agent-Session: <durable session id>
X-Beeftv-Agent-Turn: <turn id>
```

Go 网关：

1. 验证只接受本机和宿主令牌。
2. 用 turn/session 查 `assistant_turns`，确认用户归属。
3. 读取该用户的 `workspace-preferences.json` 中 `assistantModel`。
4. 只允许解析平台已公开的助手模型，不接受任意 baseUrl、API Key 或上游 endpoint。
5. 用服务端凭据转发请求并透传 SSE。
6. 把实际模型、目标渠道和切换版本写入诊断证据，但不返回凭据。

### 第一版协议范围

建议第一阶段只支持 `openai-completions`：

- 当前 GPT-6.2 与 DeepSeek V4.1 都是该协议。
- 可以立即满足“用户选择 DeepSeek/GPT”。
- Claude、Responses、Gemini 等协议后续按适配器扩展，不能在未验证时显示为可选。

### 为什么优于每用户宿主进程

- 不增加每个用户的 Node 子进程内存。
- 不重构现有宿主端口、令牌、TaskWait 和 session 归属。
- 切换模型不需要重启全局宿主。
- 用户切换只影响自己下一回合。
- 网关可以统一做模型白名单、额度、限流、诊断和凭据隔离。

## 备选架构：每用户 Agent Host

仅为对比，不建议首版采用。

需要改造：

- 把 `assistantruntime.Host` 提升为按用户/模型分组的 HostManager。
- 每用户独立端口、令牌、生命周期、TaskWait、状态汇总和清理策略。
- `/assistant/*` 请求先鉴权，再路由到对应用户宿主。
- 处理同一画布多标签页、重启、断线恢复和闲置回收。

成本和回归面明显高于模型网关。

## 推荐实施顺序

### 阶段 1：用户设置真正持久化

- `workspacesettings.Preferences` 增加 `AssistantModel string`。
- `Patch` 增加 `AssistantModel *string`。
- 校验最大长度、渠道模型格式；空值表示跟随平台默认助手模型。
- `assistant_settings.go` 允许只提交 `assistantModel`，也允许只提交 `videoDefaultAudio`。
- 前端 `workspace-preferences` 类型、store、hydrate 和 update 增加 `assistantModel`。
- 在 hydration 时通过 `withoutModelConfigAutosave` 写入 `useConfigStore.assistantModel`，避免本地配置自动回写覆盖托管设置。

### 阶段 2：恢复用户选择器

- 撤销 `.228` 的托管锁定行为。
- 选择器使用 `resolveAssistantModel(config)` 和当前模型允许列表。
- 选择时先更新用户工作区设置，保存成功后再更新配置 store。
- 当前回合运行中禁用或提示“下一回合生效”；不能把设置写成已切换但实际未生效。

### 阶段 3：Go 模型网关

- 新增 `/api/assistant/model-gateway/*`，仅宿主服务令牌和 loopback 可访问。
- 复用平台渠道解析和凭据注入，不在新代码里重复渠道规则。
- 统一重写 `model` 字段到所选平台模型。
- 透传 streaming、usage、错误体和 request id。
- 对 429、余额不足、模型下线、鉴权失败保持现有分类。

### 阶段 4：Agent Host 改为走网关

- `assistantruntime.Provider` 的 BaseURL 指向本机 Go 网关。
- Agent Host 仍使用一个兼容协议的占位模型配置。
- `model-fetch-proxy.mjs` 添加内部 session/turn 头。
- 模型请求路径继续由宿主统一管理，不新增第二套网络栈。

### 阶段 5：诊断与验收

- 每次模型请求记录 `requestedAssistantModel`、`resolvedAssistantModel`、`channelId`、`fallbackReason`。
- 不记录 API Key。
- 两个用户同时选不同模型时，请求必须分别路由。
- 用户切换后，新回合使用新模型；旧回合保持原模型完成。

## 必测场景

1. 用户 A 选 DeepSeek，用户 B 选 GPT，同时发消息，上游请求模型不串。
2. 用户 A 切换 DeepSeek -> GPT，下一回合使用 GPT，历史不丢。
3. 当前回合运行中切换模型，旧回合不换型，新回合使用新设置。
4. 用户选择已下线模型，返回可操作错误，不静默回退到别家模型。
5. 429 限流、余额不足、模型鉴权失败仍分别归类。
6. 无 UI session、伪造宿主令牌、跨用户 session 头均拒绝。
7. 刷新页面后选择仍在。
8. 本地桌面模式仍可选择任意已声明助手模型。
9. 托管模式只显示宿主实际可执行的模型，不显示伪选项。
10. 完整 `verify:release-guard`、TypeScript、Vite、bundle budget、Go、Agent Host 测试通过。

## 发布策略

- `.228` 不回滚；它是防止误显示的安全补丁。
- 完整用户模型选择完成后再发 `.229`。
- 发布前确认生产 `assistantModel` 默认值、用户偏好迁移和 DeepSeek/GPT 两条真实请求。
- 真实请求至少覆盖：普通回复、一个工具调用、429 错误、用户切换后下一回合。

## 新对话建议开场

```text
继续做 AICYLD Canvas 助手用户级模型选择。先读：
C:\Users\Administrator\Documents\生产环节发布前\.worktrees\smart-film-intelligence-release-20261118\AICYLD-CANVAS-助手模型选择-待办评估-2026-12-05.md

目标不是锁死下拉框，而是像 BeefTV 一样让每个用户选择 assistantModel，并在托管多用户环境按用户/会话路由模型。优先实现单宿主 + Go 模型网关。
```
