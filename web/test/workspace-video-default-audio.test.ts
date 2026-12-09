import { afterEach, describe, expect, test } from "bun:test";

import { modelCapabilityConfigFor, defaultModelCapabilityConfig } from "../src/lib/model-capabilities";
import { buildCanvasGenerationRequirements, buildGenerationConfig, preferredMediaGeneratorMetadata } from "../src/lib/canvas/canvas-generation-config";
import { createModelChannel, defaultConfig, type AiConfig } from "../src/stores/use-config-store";
import { useCreationPreferencesStore } from "../src/stores/use-creation-preferences-store";
import { useWorkspacePreferencesStore } from "../src/stores/use-workspace-preferences-store";
import { CanvasNodeType, type CanvasNodeData } from "../src/types/canvas";

function configWithVideoModels(): AiConfig {
    const channel = createModelChannel({ id: "fixture", name: "Fixture", baseUrl: "https://example.invalid", apiKey: "fixture", models: ["video-a", "video-b"] });
    channel.modelProfiles = channel.models.map((model) => {
        const capabilityConfig = defaultModelCapabilityConfig("openai-videos");
        capabilityConfig.video!.generateAudio = { supported: true, default: true };
        return { model, displayName: model, capability: "video" as const, protocol: "openai-videos", capabilityConfig };
    });
    return { ...defaultConfig, channels: [channel], videoModel: "fixture::video-a" };
}

function clearPreferences() {
    useCreationPreferencesStore.setState({ preferences: {} });
    useWorkspacePreferencesStore.setState({ videoDefaultAudio: "model", assistantModel: "", canvasAgentFollow: true, revision: 0, loaded: true });
}

afterEach(clearPreferences);

describe("workspace video default audio", () => {
    test("persists the agent follow preference used by the canvas camera", () => {
        useWorkspacePreferencesStore.getState().applySnapshot({
            revision: 3,
            preferences: { videoDefaultAudio: "model", assistantModel: "", canvasAgentFollow: false },
        });
        expect(useWorkspacePreferencesStore.getState().canvasAgentFollow).toBe(false);
        useWorkspacePreferencesStore.getState().applySnapshot({
            revision: 4,
            preferences: { videoDefaultAudio: "model", assistantModel: "", canvasAgentFollow: true },
        });
        expect(useWorkspacePreferencesStore.getState().canvasAgentFollow).toBe(true);
    });

    test("on/off force the generated request while model preserves remembered values", () => {
        const config = configWithVideoModels();
        const node: CanvasNodeData = { id: "video", type: CanvasNodeType.Video, title: "video", position: { x: 0, y: 0 }, width: 320, height: 180, metadata: { model: "fixture::video-a", generateAudio: undefined } };
        useCreationPreferencesStore.setState({ preferences: { video: { model: "fixture::video-a", generateAudio: "false" } } });
        useWorkspacePreferencesStore.setState({ videoDefaultAudio: "model", loaded: true });
        expect(buildGenerationConfig(config, node, "video").videoGenerateAudio).toBe("false");
        useWorkspacePreferencesStore.setState({ videoDefaultAudio: "on", loaded: true });
        expect(buildGenerationConfig(config, node, "video").videoGenerateAudio).toBe("true");
        useWorkspacePreferencesStore.setState({ videoDefaultAudio: "off", loaded: true });
        expect(buildGenerationConfig(config, node, "video").videoGenerateAudio).toBe("false");
    });

    test("an explicit node value wins over the forced default", () => {
        const config = configWithVideoModels();
        const node: CanvasNodeData = { id: "video", type: CanvasNodeType.Video, title: "video", position: { x: 0, y: 0 }, width: 320, height: 180, metadata: { model: "fixture::video-a", generateAudio: "false" } };
        useWorkspacePreferencesStore.setState({ videoDefaultAudio: "on", loaded: true });
        expect(buildGenerationConfig(config, node, "video").videoGenerateAudio).toBe("false");
        expect(buildCanvasGenerationRequirements(config, node, "video", { textCount: 0, imageCount: 0, videoCount: 0, audioCount: 0, characterCount: 0 }).options?.videoGenerateAudio).toBe(false);
    });

    test("new nodes receive the forced value and unsupported models do not", () => {
        const config = configWithVideoModels();
        useWorkspacePreferencesStore.setState({ videoDefaultAudio: "on", loaded: true });
        expect(preferredMediaGeneratorMetadata(config, "video").generateAudio).toBe("true");
        const unsupported = configWithVideoModels();
        unsupported.channels[0].modelProfiles![0].capabilityConfig!.video!.generateAudio = { supported: false, default: false };
        expect(preferredMediaGeneratorMetadata(unsupported, "video", { model: "fixture::video-a" }).generateAudio).toBeUndefined();
    });
});
