import { expect, test } from "bun:test";

import { assistantModelPickerSelection } from "@/lib/assistant-model";
import { agentAssistantFailureText } from "@/services/api/agent-assistant";
import { defaultConfig, encodeChannelModel, type AiConfig } from "@/stores/use-config-store";

const textProfile = (model: string, protocol: "chat-completion" | "claude-api" | "responses" = "chat-completion") => ({ model, capability: "text" as const, protocol });
const deepseek = encodeChannelModel("llm-cn", "deepseek/deepseek-v4.1-flash");
const gpt = encodeChannelModel("llm-global", "openai/gpt-6.2-sol-saver");
const runtime = { id: "openai/gpt-6.2-sol-saver", channelId: "llm-global", channelName: "RunningHub LLM · 全球站" };
const config: AiConfig = {
    ...defaultConfig,
    assistantModel: deepseek,
    textModel: deepseek,
    channels: [
        { id: "llm-cn", name: "RunningHub LLM · 中国站", baseUrl: "fixture", apiKey: "", apiFormat: "openai", models: ["deepseek/deepseek-v4.1-flash"], modelProfiles: [textProfile("deepseek/deepseek-v4.1-flash")] },
        { id: "llm-global", name: "RunningHub LLM · 全球站", baseUrl: "fixture", apiKey: "", apiFormat: "openai", models: ["openai/gpt-6.2-sol-saver"], modelProfiles: [textProfile("openai/gpt-6.2-sol-saver")] },
    ],
};

test("hosted assistant picker keeps the user-selected model instead of the runtime default", () => {
    const selection = assistantModelPickerSelection(config, { hosted: true, runtimeModel: runtime });
    expect(selection.locked).toBe(false);
    expect(selection.value).toBe(deepseek);
    expect(selection.values).toContain(deepseek);
    expect(selection.values).toContain(gpt);
});

test("hosted assistant picker remains selectable when runtime status is missing", () => {
    const selection = assistantModelPickerSelection(config, { hosted: true, runtimeModel: null });
    expect(selection.locked).toBe(false);
    expect(selection.value).toBe(deepseek);
    expect(selection.values).toContain(gpt);
});

test("hosted gateway only offers openai chat-completion models", () => {
    const mixed: AiConfig = {
        ...config,
        channels: [{
            id: "mixed", name: "Mixed", baseUrl: "fixture", apiKey: "", apiFormat: "openai",
            models: ["chat", "claude", "responses"],
            modelProfiles: [textProfile("chat"), textProfile("claude", "claude-api"), textProfile("responses", "responses")],
        }],
    };
    expect(assistantModelPickerSelection(mixed, { hosted: true }).values).toEqual([encodeChannelModel("mixed", "chat")]);
    expect(assistantModelPickerSelection(mixed, { hosted: false }).values).toContain(encodeChannelModel("mixed", "claude"));
});

test("local assistant picker keeps the full user-selectable model list", () => {
    const selection = assistantModelPickerSelection(config, { hosted: false, runtimeModel: runtime });
    expect(selection.locked).toBe(false);
    expect(selection.value).toBe(deepseek);
    expect(selection.values).toContain(deepseek);
    expect(selection.values).toContain(gpt);
});

test("model routing failures keep actionable user-facing copy", () => {
    expect(agentAssistantFailureText("model_not_configured")).toContain("已下线或不可用");
    expect(agentAssistantFailureText("credential_missing")).toContain("尚未配置可用凭据");
    expect(agentAssistantFailureText("assistant_model_changed")).toContain("新回合重新选择");
});
