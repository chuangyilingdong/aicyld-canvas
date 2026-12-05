import { App, Select } from "antd";
import { useState } from "react";

import { assistantModelPickerSelection } from "@/lib/assistant-model";
import { modelDisplayName, resolveModelChannel, useConfigStore } from "@/stores/use-config-store";
import { useWorkspacePreferencesStore } from "@/stores/use-workspace-preferences-store";
import { workspaceCapabilities } from "@/services/workspace-mode";
import type { AssistantModelInfo } from "@/services/api/agent-assistant";

export function CanvasAssistantModelPicker({ busy, runtimeModel }: { busy: boolean; runtimeModel?: AssistantModelInfo | null }) {
    const { message } = App.useApp();
    const config = useConfigStore((state) => state.config);
    const [saving, setSaving] = useState(false);
    const hosted = !workspaceCapabilities().local;
    const selection = assistantModelPickerSelection(config, { hosted, runtimeModel });
    const options = selection.values.map((value) => ({
        value,
        label: modelDisplayName(config, value),
        title: `${modelDisplayName(config, value)} · ${resolveModelChannel(config, value).name}`,
    }));
    const changeModel = async (value: string) => {
        if (busy || saving || !selection.values.includes(value)) return;
        if (!hosted) {
            useConfigStore.getState().updateConfig("assistantModel", value);
            return;
        }
        setSaving(true);
        const saved = await useWorkspacePreferencesStore.getState().updateAssistantModel(value);
        setSaving(false);
        if (saved) message.success("助手模型已保存，下一回合生效");
        else message.error("助手模型保存失败，请重试");
    };
    return (
        <Select
            className="canvas-assistant-model"
            aria-label="助手模型"
            size="small"
            variant="borderless"
            value={selection.value}
            placeholder={options.length ? "选择助手模型" : "暂无可用模型"}
            options={options}
            disabled={busy || saving || options.length === 0}
            placement="topLeft"
            popupMatchSelectWidth={false}
            onChange={(value) => { void changeModel(value); }}
        />
    );
}
