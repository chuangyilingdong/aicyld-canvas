import { Select } from "antd";
import { assistantModelPickerSelection } from "@/lib/assistant-model";
import { modelDisplayName, resolveModelChannel, useConfigStore } from "@/stores/use-config-store";
import { workspaceCapabilities } from "@/services/workspace-mode";
import type { AssistantModelInfo } from "@/services/api/agent-assistant";

export function CanvasAssistantModelPicker({ busy, runtimeModel }: { busy: boolean; runtimeModel?: AssistantModelInfo | null }) {
    const config = useConfigStore((state) => state.config);
    const selection = assistantModelPickerSelection(config, { hosted: !workspaceCapabilities().local, runtimeModel });
    const options = selection.values.map((value) => ({
        value,
        label: modelDisplayName(config, value),
        title: `${modelDisplayName(config, value)} · ${resolveModelChannel(config, value).name}`,
    }));
    return (
        <Select
            className="canvas-assistant-model"
            aria-label="助手模型"
            size="small"
            variant="borderless"
            value={selection.value}
            placeholder={options.length ? "选择助手模型" : "暂无可用模型"}
            options={options}
            disabled={busy || selection.locked || options.length === 0}
            placement="topLeft"
            popupMatchSelectWidth={false}
            onChange={(value) => {
                if (!busy && !selection.locked && assistantModelPickerSelection(useConfigStore.getState().config, { hosted: false }).values.includes(value)) {
                    useConfigStore.getState().updateConfig("assistantModel", value);
                }
            }}
        />
    );
}
