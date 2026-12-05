# RunningHub 标准音频协议

RunningHub 标准音频接口使用 Bearer API Key、异步 `taskId` 和统一查询接口。渠道模型中的 `providerModelKey` 必须是官方相对 endpoint，例如 `rhart-audio/text-to-audio/speech-2.8-hd`、`mureka-ai/mureka-v9/generate-song` 或 `kling-lip-sync/tts`。适配器不会根据显示名称推断音频 endpoint。

## 接口

{{OPERATIONS}}

创建请求发送到 `/openapi/v2/{providerModelKey}`，查询请求发送到 `/openapi/v2/query`，正文为 `{ "taskId": "..." }`。成功结果兼容 `results[].url` 与 `outputUrl`。失败、取消、成功但没有产物、以及提交响应没有任务 ID 都会返回真实错误，不会伪造静音或空音频。

## 模型

MiniMax Speech 2.8 HD 与 Turbo 使用 `text`、`voice_id`、`speed` 等字段；Mureka v9 歌曲生成使用 `prompt`、`lyrics`、`n` 与 `stream`；伴奏生成使用 `prompt`、`n` 与 `stream`；Kling 对口型语音合成使用 `text`、`voiceId`、`voiceLanguage`、`voiceSpeed`。不同端点的字段名不能互相替换。

豆包 Seed Audio 1.5 目前接入四个标准端点：

- `bytedance/doubao-seed-audio-1.5/audio-generation`：音频生成，接收 `prompt`、可选 `audioUrls` 或单张 `imageUrl`，输出音频。
- `bytedance/doubao-seed-audio-1.5/audio-separation`：音频分轨，接收 `prompt` 和 1 条源音频，可返回最多 6 条音轨；任务结果会保留全部 `results[].url`。
- `bytedance/doubao-seed-audio-1.5/video-voice-over`：视频配音，接收 `prompt`、1 条源视频与可选参考音频，输出音频。
- `bytedance/doubao-seed-audio-1.5/video-dubbing`：视频翻配，接收 1 条源视频和目标语言，不接受提示词或参考音频，输出视频。

前三个端点使用音频能力；`video-dubbing` 虽然位于 RunningHub 的 Seed Audio 命名空间下，但产物是视频，因此渠道模型声明为 `video` 并使用 `runninghub-standard-video` 协议。分轨任务的成功结果同时写 `audio`（首条，兼容旧消费方）和 `audios`（全部音轨）。

宿主会在提交前校验提示词长度、媒体数量、已知文件大小、已知时长、音频/视频 MIME 类型和视频像素范围。音频分轨只允许 WAV、MP3；音频生成与视频配音允许 WAV、MP3、PCM、OGG Opus。音频生成按生成时长计费，画布会使用用户选择的预估时长做报价与预扣；该选择不会作为上游生成参数发送。分轨按实际返回轨数累计计费，最多 6 个音频输出，报价按 6 轨保守预扣，结算时使用上游实际消费差额退回。

音频生成和视频配音会把用户选择映射到 RunningHub 的 `sampleRate`、`speechRate`、`loudnessRate` 与 `pitchRate`。画布语速 `0.5～2` 映射为 `speechRate -50～100`，音量 `0.5～2` 映射为 `loudnessRate -50～100`，音调 `-12～12` 原样映射；选择 OGG Opus 时采样率固定为 48000。视频翻配只接收目标语言、对白增强和可选的自定义 SRT 地址，配音随翻配视频输出，不单独声明伴随音轨格式。

## 参数

{{PARAMETERS}}

宿主统一输入中的 prompt 会映射到语音端点的 `text` 或音乐端点的 `prompt`。歌词来自任务配置的 `audioLyrics`，声音标识来自 `audioVoice`，语速来自 `audioSpeed`。模型特有字段可以在 `providerOptions["runninghub-standard-audio"]` 中显式配置，并在标准字段构造完成后合并。

## 官方

- 文档：<https://www.runninghub.cn/runninghub-api-doc-cn/>
- 模型注册表：<https://github.com/HM-RunningHub/ComfyUI_RH_OpenAPI/blob/main/developer-kit/model-registry.public.json>
- API 合同：<https://github.com/HM-RunningHub/ComfyUI_RH_OpenAPI/blob/main/developer-kit/rh-api-contract.md>

参考音频、视频或图片若位于本地/私有资源，宿主先通过 `POST /openapi/v2/media/upload/binary` 上传并以 `data.download_url` 提交；已有稳定公网对象存储链接可以直接使用。上传结果按 `SHA-256 + MIME + 站点` 缓存 12 小时，不替换原资源。音频生成按字符、时长或次数计费的模型需要使用对应的 RunningHub 价格规则。无法从公开结构化价格中还原单次成本的模型必须通过价格预估接口取得实际报价后再开放计费，不能把一个百万 Token 或一千字符单价直接当成本次任务单价。

{{CONTRACT}}
