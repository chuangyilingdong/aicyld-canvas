import { expect, test } from "bun:test";

import { assistantModelPickerSelection } from "@/lib/assistant-model";
import { defaultConfig, encodeChannelModel, type AiConfig } from "@/stores/use-config-store";

const textProfile = (model: string) => ({ model, capability: "text" as const, protocol: "chat-completion" as const });
const deepseek = encodeChannelModel("llm-cn", "deepseek/deepseek-v4.1-flash");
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

test("hosted assistant picker shows and locks the runtime model instead of a stale local preference", () => {
    const selection = assistantModelPickerSelection(config, { hosted: true, runtimeModel: runtime });
    expect(selection.locked).toBe(true);
    expect(selection.value).toBe(encodeChannelModel("llm-global", "openai/gpt-6.2-sol-saver"));
    expect(selection.values).toEqual([selection.value!]);
});

test("hosted assistant picker never falls back to a stale local model when runtime status is missing", () => {
    const selection = assistantModelPickerSelection(config, { hosted: true, runtimeModel: null });
    expect(selection.locked).toBe(true);
    expect(selection.value).toBeUndefined();
    expect(selection.values).toEqual([]);
});

test("local assistant picker keeps the user-selectable model list", () => {
    const selection = assistantModelPickerSelection(config, { hosted: false, runtimeModel: runtime });
    expect(selection.locked).toBe(false);
    expect(selection.value).toBe(deepseek);
    expect(selection.values).toContain(deepseek);
    expect(selection.values).toContain(encodeChannelModel("llm-global", "openai/gpt-6.2-sol-saver"));
});
