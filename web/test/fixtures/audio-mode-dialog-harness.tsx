import { useState } from "react";
import { createRoot } from "react-dom/client";

import { CanvasAudioModeDialog } from "@/components/canvas/canvas-audio-mode-dialog";
import { createModelChannel, defaultConfig, type AiConfig } from "@/stores/use-config-store";
import { CanvasNodeType, type CanvasNodeData } from "@/types/canvas";

function profile(model: string, displayName: string, capability: "audio" | "video", providerModelKey: string) {
    return {
        model,
        displayName,
        capability,
        protocol: capability === "video" ? "runninghub-standard-video" as const : "runninghub-standard-audio" as const,
        providerModelKey,
    };
}

const profiles = [
    profile("speech", "全能配音", "audio", "minimax-speech"),
    profile("generation", "音频生成", "audio", "bytedance/doubao-seed-audio-1.5/audio-generation"),
    profile("separation", "音频分轨", "audio", "bytedance/doubao-seed-audio-1.5/audio-separation"),
    profile("voice-over", "视频配音", "audio", "bytedance/doubao-seed-audio-1.5/video-voice-over"),
    profile("dubbing", "视频翻译", "video", "bytedance/doubao-seed-audio-1.5/video-dubbing"),
];

const config: AiConfig = {
    ...defaultConfig,
    audioModel: "rh::generation",
    channels: [createModelChannel({
        id: "rh",
        name: "RunningHub",
        baseUrl: "https://www.runninghub.cn",
        apiFormat: "openai",
        models: profiles.map((item) => item.model),
        modelProfiles: profiles,
    })],
};

const videoNode: CanvasNodeData = {
    id: "video", type: CanvasNodeType.Video, title: "视频素材", position: { x: 0, y: 0 }, width: 320, height: 180,
    metadata: { content: "resource:video", storageKey: "resource:video" },
};
const audioNode: CanvasNodeData = {
    id: "audio", type: CanvasNodeType.Audio, title: "音频素材", position: { x: 0, y: 0 }, width: 320, height: 120,
    metadata: { content: "resource:audio", storageKey: "resource:audio" },
};

function App() {
    const [node, setNode] = useState(videoNode);
    const [selected, setSelected] = useState("");
    return (
        <main>
            <button type="button" onClick={() => setNode((current) => current.type === CanvasNodeType.Video ? audioNode : videoNode)}>
                切换节点类型
            </button>
            <CanvasAudioModeDialog
                node={node}
                config={config}
                open
                onClose={() => undefined}
                onSelectMode={(mode) => setSelected(mode)}
            />
            <output data-testid="selected">{selected}</output>
        </main>
    );
}

createRoot(document.getElementById("root")!).render(<App />);
