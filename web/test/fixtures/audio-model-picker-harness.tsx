import { useState } from "react";
import { createRoot } from "react-dom/client";
import { ModelPicker } from "@/components/model-picker";
import { defaultConfig, createModelChannel, type AiConfig } from "@/stores/use-config-store";
import type { ModelRequirements } from "@/lib/model-selection";

const baseReferences = {
    promptMaxChars: 5000,
    minImages: 0,
    maxImages: 0,
    maxImageBytes: 0,
    minVideos: 0,
    maxVideos: 0,
    maxVideoBytes: 0,
    minVideoDurationSeconds: 0,
    maxVideoDurationSeconds: 0,
    maxVideoTotalDurationSeconds: 0,
    minAudios: 0,
    maxAudios: 0,
    maxAudioBytes: 0,
    minAudioDurationSeconds: 0,
    maxAudioDurationSeconds: 0,
    maxAudioTotalDurationSeconds: 0,
};

const profile = (model: string, displayName: string, references: typeof baseReferences) => ({
    model,
    displayName,
    capability: "audio" as const,
    protocol: "runninghub-standard-audio" as const,
    providerModelKey: `bytedance/doubao-seed-audio-1.5/${model}`,
    capabilityConfig: { version: 1, audio: { promptRequired: true, references } },
});

const models = [
    profile("rh-doubao-seed-audio-1.5-generation", "豆包 Seed Audio 1.5 · 音频生成", { ...baseReferences, maxImages: 1, maxAudios: 6 }),
    profile("rh-doubao-seed-audio-1.5-separation", "豆包 Seed Audio 1.5 · 音频分轨", { ...baseReferences, minAudios: 1, maxAudios: 1 }),
    profile("rh-doubao-seed-audio-1.5-voice-over", "豆包 Seed Audio 1.5 · 视频配音", { ...baseReferences, minVideos: 1, maxVideos: 1, minVideoDurationSeconds: 4, maxVideoDurationSeconds: 360, maxAudios: 6 }),
];

const config: AiConfig = {
    ...defaultConfig,
    audioModel: "rh::rh-doubao-seed-audio-1.5-separation",
    channels: [createModelChannel({
        id: "rh",
        name: "RunningHub",
        baseUrl: "https://www.runninghub.cn",
        apiFormat: "openai",
        models: models.map((item) => item.model),
        modelProfiles: models,
    })],
};

const requirements: ModelRequirements = {
    capability: "audio",
    input: { textCount: 1, imageCount: 0, videoCount: 0, audioCount: 0, characterCount: 0 },
};

function App() {
    const [selected, setSelected] = useState("rh::rh-doubao-seed-audio-1.5-separation");
    return (
        <main style={{ minHeight: "100vh", padding: 24, background: "#111", color: "white" }}>
            <ModelPicker config={config} value={selected} onChange={setSelected} capability="audio" variant="canvas" requirements={requirements} />
            <output data-testid="selected">{selected}</output>
        </main>
    );
}

createRoot(document.getElementById("root")!).render(<App />);