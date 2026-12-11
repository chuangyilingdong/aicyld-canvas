# AICYLD Canvas v2.1.3-aicyld.230 P0 模型路由验收

## 验收结论

P0 核心链路通过。两个独立测试账号在生产环境分别选择 DeepSeek 和 GPT，真实文本回合均成功；并发切换、用户隔离、刷新持久化、回合级模型固定、模型下线错误分类均已验证。

验收过程中发现一个错误分类问题：模型下线时 `.229` 只返回泛化 `conflict`，前端显示“创作助手暂时不可用”。该问题已修复并发布为 `v2.1.3-aicyld.230`。

## 测试账号

凭证仅保存在本机未提交文件 `.local/p0-accounts-20261206.json`，不在本报告或 Git 中记录密码/Token。

- 账号 A：`codex-p0-20261206-a`
  - 主站用户：`cmxbdgymr0ainb841p9yv51jo`
  - 画布用户：`sso_cmxbdgymr0ainb841p9yv51jo`
  - 画布：`/canvas/kc2FOyaNHTNJ6lrd2upqH`
- 账号 B：`codex-p0-20261206-b`
  - 主站用户：`cmxbdgyt20aiob841clmm7qvb`
  - 画布用户：`sso_cmxbdgyt20aiob841clmm7qvb`
  - 画布：`/canvas/gDRn5CF7vRg_LknZKS_w6`

## 真实回合证据

| 场景 | 用户 | turnId | 请求/解析模型 | 渠道 | 网关结果 |
|---|---|---|---|---|---|
| A 首次 DeepSeek | A | `89393533ae6044e46a244e5e` | `deepseek/deepseek-v4.1-flash` | `aicyld-runninghub-llm-cn` | 200 |
| B 首次 GPT | B | `fee0e75fdd63d20f88c86768` | `openai/gpt-6.2-sol-saver` | `aicyld-runninghub-llm-global` | 200 |
| A 切换 GPT | A | `a02743b741603b0cbd13fb61` | `openai/gpt-6.2-sol-saver` | `aicyld-runninghub-llm-global` | 200 |
| B 切换 DeepSeek | B | `574e4e40149f8b7d2383be87` | `deepseek/deepseek-v4.1-flash` | `aicyld-runninghub-llm-cn` | 200 |
| A 运行中固定 GPT | A | `f37d52f35accdffab0c64a23` | `openai/gpt-6.2-sol-saver` | `aicyld-runninghub-llm-global` | 200 |
| A 下一回合 DeepSeek | A | `50124bae71e20c67c859b658` | `deepseek/deepseek-v4.1-flash` | `aicyld-runninghub-llm-cn` | 200 |

A/B 的第二轮切换在 2026-12-06 05:11:45 UTC 同时创建，分别解析到 GPT 和 DeepSeek，证明不同用户请求没有串线。

## 回合级固定

- A 的偏好先为 GPT。
- 长回合 `f37d52...` 开始后，通过工作区偏好接口把 A 切到 DeepSeek。
- 活跃回合仍固定 GPT，并在 6.989 秒后成功返回。
- 偏好文件已变为 DeepSeek。
- A 的下一回合 `50124b...` 使用 DeepSeek，网关 200。
- 因此“当前回合不换型，下一回合应用新选择”通过。

## 持久化

服务端偏好文件：

- A：`aicyld-runninghub-llm-global::openai/gpt-6.2-sol-saver`（切换过程中），最终恢复为 `aicyld-runninghub-llm-cn::deepseek/deepseek-v4.1-flash`
- B：`aicyld-runninghub-llm-cn::deepseek/deepseek-v4.1-flash`

页面刷新后模型选择仍保留，浏览器截图：

- `release-artifacts/canvas-v2.1.3-aicyld.229-20261206/account-a-selected-model.png`
- `release-artifacts/canvas-v2.1.3-aicyld.229-20261206/account-b-selected-model.png`

## 错误分类

在 `.229` 中把 A 的偏好指向 `removed-model` 后：

- 后端返回 409，但 reason 为 `conflict`。
- 前端显示泛化的“创作助手暂时不可用”。

`.230` 修复后重新验证：

```json
{"code":409,"msg":"所选助手模型已下线或不可用，请重新选择","reason":"model_not_configured"}
```

前端现在显示“所选助手模型已下线或不可用，请重新选择模型”。

## .230 发布信息

- 提交：`aa112e8b5691f25d894d01dc67a7a70187b41cb2`
- Bundle SHA-256：`3ba3cb33421949c4313ef2382645c27857497ccfede082fe82d86cd3173987da`
- 前端入口：`/static/index-CzdcFdbm.js`
- 前端入口 SHA-256：`32e41c15b1e3b0530a039a4eb58a25d7b7824aaf5b43692536761025e56ce3a5`
- 前端 Bundle SHA-256：`f8a60f19dc432711018cababc20f476ed5d66c2b0f8fe2b2e7e414b8398b27ba`
- 公网 `version.json`：`.230`
- 897 个前端资源：全部可用，失败 0
- 数据库：`integrity_check=ok`，外键违规 0，`assistant_model_routes` 6 条
- 服务：`aicyld-canvas`、`aicyld-main`、`aicyld-admin`、`nginx` 全部 active

## 回滚点

- 完整备份：`/srv/aicyld/canvas/backups/pre-release-v2.1.3-aicyld.230-20261206-054314`
- 前一版前端：`/srv/aicyld/canvas/.web-dist.prev-v2.1.3-aicyld.230-20261206-054314`
- 前一版前端压缩包：`/srv/aicyld/canvas/backups/web-dist.pre-v2.1.3-aicyld.230-20261206-054314.tar.gz`

## 备注

- 本次只触发文本模型请求，没有创建图片、视频或音频生成任务。
- 两个测试账号和测试画布目前保留用于审计；如不需要可下一步清理。
