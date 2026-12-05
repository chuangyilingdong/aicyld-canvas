import { Alert, App, Button, Select, Switch } from "antd";
import { Volume2 } from "lucide-react";
import { useEffect, useState } from "react";

import { getAssistantSettings, updateAssistantSettings } from "@/services/api/assistant-settings";
import { useWorkspacePreferencesStore } from "@/stores/use-workspace-preferences-store";

import {
    getTaskCompletionSoundEnabled,
    getTaskCompletionSoundPreset,
    normalizeTaskCompletionSoundPreset,
    onTaskCompletionSoundChange,
    playTaskCompletionChime,
    setTaskCompletionSoundEnabled,
    setTaskCompletionSoundPreset,
    TASK_COMPLETION_SOUND_PRESETS,
    type TaskCompletionSoundPreset,
} from "@/lib/task-completion-sound";
export function AssistantSettingsPane() {
    const { message } = App.useApp();
    const [enabled, setEnabled] = useState(false);
    const [loadState, setLoadState] = useState<"loading" | "ready" | "error">("loading");
    const [loadError, setLoadError] = useState("");
    const [reloadKey, setReloadKey] = useState(0);
    const [saving, setSaving] = useState(false);
    const videoDefaultAudio = useWorkspacePreferencesStore((state) => state.videoDefaultAudio);
    const workspacePreferencesLoaded = useWorkspacePreferencesStore((state) => state.loaded);
    const [savingVideoAudio, setSavingVideoAudio] = useState(false);
    const updateVideoDefaultAudio = useWorkspacePreferencesStore((state) => state.updateVideoDefaultAudio);
    useEffect(() => {
        if (!workspacePreferencesLoaded) void useWorkspacePreferencesStore.getState().hydrate();
    }, [workspacePreferencesLoaded]);

    const [soundEnabled, setSoundEnabled] = useState(() => getTaskCompletionSoundEnabled());
    const [soundPreset, setSoundPreset] = useState<TaskCompletionSoundPreset>(() => normalizeTaskCompletionSoundPreset(getTaskCompletionSoundPreset()));
    useEffect(() => onTaskCompletionSoundChange(() => {
        setSoundEnabled(getTaskCompletionSoundEnabled());
        setSoundPreset(normalizeTaskCompletionSoundPreset(getTaskCompletionSoundPreset()));
    }), []);
    useEffect(() => {
        let cancelled = false;
        setLoadState("loading");
        setLoadError("");
        getAssistantSettings()
            .then((settings) => {
                if (cancelled) return;
                setEnabled(settings.skillScriptAutoRun);
                setLoadState("ready");
            })
            .catch((error) => {
                if (cancelled) return;
                // 读取失败时不能沿用默认 OFF，否则会把实际已开启的设置显示成需要确认。
                setLoadState("error");
                setLoadError(error instanceof Error ? error.message : "读取助手设置失败");
            });
        return () => { cancelled = true; };
    }, [reloadKey]);

    const toggle = async (checked: boolean) => {
        setSaving(true);
        try {
            const settings = await updateAssistantSettings({ skillScriptAutoRun: checked });
            setEnabled(settings.skillScriptAutoRun);
            message.success(settings.skillScriptAutoRun ? "已开启自动运行技能脚本" : "已关闭自动运行技能脚本");
        } catch (error) {
            message.error(error instanceof Error ? error.message : "保存助手设置失败");
        } finally {
            setSaving(false);
        }
    };

    return (
        <div className="space-y-4">
        <section className="settings-section storage-settings-block space-y-4" aria-label="技能脚本设置">
            <div className="settings-pane-header">
                <div className="min-w-0">
                    <h2>技能脚本</h2>
                </div>
            </div>
            {loadState === "error" ? (
                <Alert
                    type="error"
                    showIcon
                    title="读取助手设置失败，暂时无法修改。"
                    description={loadError}
                    action={<Button onClick={() => setReloadKey((key) => key + 1)}>重试</Button>}
                />
            ) : null}
            <div className="flex items-center justify-between gap-4">
                <div className="min-w-0 space-y-1">
                    <div className="text-sm font-medium">自动运行技能脚本</div>
                    <p className="text-sm leading-6 text-foreground/60">
                        打开后，助手运行技能里的脚本前不再询问。脚本在技能副本里运行，拿不到你的 API Key。
                    </p>
                </div>
                <Switch
                    checked={enabled}
                    loading={loadState === "loading" || saving}
                    disabled={loadState !== "ready" || saving}
                    aria-label="自动运行技能脚本"
                    onChange={(checked) => void toggle(checked)}
                />
            </div>
        </section>
        <section className="settings-section storage-settings-block space-y-4" aria-label="提示音设置">
            <div className="settings-pane-header"><div className="min-w-0"><h2>任务完成提示音</h2></div></div>
            <div className="flex flex-wrap items-center justify-between gap-4">
                <div className="min-w-0 space-y-1">
                    <div className="text-sm font-medium">画布或创作任务完成后播放</div>
                    <p className="text-sm leading-6 text-foreground/60">可选 6 款合成提示音；多任务同时完成时自动合并提醒</p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                    <Select className="min-w-32" aria-label="任务完成提示音样式" value={soundPreset} options={TASK_COMPLETION_SOUND_PRESETS.map((item) => ({ value: item.value, label: item.label }))} onChange={(value) => { const next = normalizeTaskCompletionSoundPreset(value); setTaskCompletionSoundPreset(next); setSoundPreset(next); playTaskCompletionChime({ force: true, preset: next }); }} />
                    <Button aria-label="试听提示音" icon={<Volume2 size={14} strokeWidth={1.8} aria-hidden="true" />} onClick={() => playTaskCompletionChime({ force: true, preset: soundPreset })}>试听</Button>
                    <Switch checked={soundEnabled} aria-label="任务完成提示音" onChange={(checked) => { setTaskCompletionSoundEnabled(checked); setSoundEnabled(checked); if (checked) playTaskCompletionChime({ force: true, preset: soundPreset }); message.success(checked ? "已开启任务完成提示音" : "已关闭任务完成提示音"); }} />
                </div>
            </div>
        </section>
        <section className="settings-section storage-settings-block space-y-4" aria-label="视频默认声音设置">
            <div className="settings-pane-header"><div className="min-w-0"><h2>视频默认声音</h2></div></div>
            <div className="flex flex-wrap items-center justify-between gap-4">
                <div className="min-w-0 space-y-1">
                    <div className="text-sm font-medium">新建视频的默认声音</div>
                    <p className="text-sm leading-6 text-foreground/60">跟随模型时使用模型默认和最近选择；始终开启或关闭会覆盖新建视频，节点上手动切换仍然优先</p>
                </div>
                <Select
                    className="min-w-36"
                    aria-label="视频默认声音"
                    value={videoDefaultAudio}
                    disabled={!workspacePreferencesLoaded || savingVideoAudio}
                    options={[
                        { value: "model", label: "跟随模型" },
                        { value: "on", label: "始终开启" },
                        { value: "off", label: "始终关闭" },
                    ]}
                    onChange={(value) => {
                        setSavingVideoAudio(true);
                        void updateVideoDefaultAudio(value).then((saved) => {
                            if (saved) message.success("视频默认声音已保存");
                            else message.error("视频默认声音保存失败，请重试");
                        }).finally(() => setSavingVideoAudio(false));
                    }}
                />
            </div>
        </section>
        </div>
    );
}
