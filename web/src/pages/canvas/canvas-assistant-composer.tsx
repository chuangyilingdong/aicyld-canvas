import { Button, Select, Tooltip } from "antd";
import { ArrowUp, Square, X, Paperclip, Sparkles } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { CanvasResourceMentionTextarea } from "@/components/canvas/canvas-resource-mention-textarea";
import type { CanvasResourceReference } from "@/lib/canvas/canvas-resource-references";
import type { AssistantModelInfo, AssistantPermissionMode, AssistantSkillSelection } from "@/services/api/agent-assistant";
import type { Skill } from "@/services/api/skills";
import { CanvasAssistantModelPicker } from "./canvas-assistant-model-picker";
import { CanvasAssistantSlashMenu, useAssistantSlashSkill } from "./canvas-assistant-slash-menu";

const LINE_HEIGHT = 21;
const MIN_LINES = 3;
const MAX_LINES = 8;

type Props = {
    value: string;
    onChange: (value: string) => void;
    onSend: () => void;
    onStop: () => void;
    streaming: boolean;
    disabled: boolean;
    disabledReason?: string;
    references: CanvasResourceReference[];
    selectedCount: number;
    selectionAttached: boolean;
    onDetachSelection: () => void;
    focusRequest?: number;
    modelBusy?: boolean;
    runtimeModel?: AssistantModelInfo | null;
    canSupplement?: boolean;
    supplementBusy?: boolean;
    hasAttachments?: boolean;
    inputBusy?: boolean;
    onFiles?: (files: File[]) => void;
    onOpenSkills?: () => void;
    onOpenReferences?: () => void;
    skillsOpen?: boolean;
    referencesOpen?: boolean;
    selectedSkillCount?: number;
    availableSkills?: Skill[];
    selectedSkills?: AssistantSkillSelection[];
    skillsLoading?: boolean;
    skillsError?: string;
    onSelectSlashSkill?: (skill: Skill) => void;
    onRequestSkills?: () => void;
    onInstallSkill?: () => void;
    inputContent?: React.ReactNode;
    permissionMode?: AssistantPermissionMode;
    permissionLocked?: boolean;
    onPermissionChange?: (mode: AssistantPermissionMode) => void;
};

export function CanvasAssistantComposer({
    value,
    onChange,
    onSend,
    onStop,
    streaming,
    disabled,
    disabledReason,
    references,
    selectedCount,
    selectionAttached,
    onDetachSelection,
    focusRequest,
    modelBusy,
    runtimeModel,
    canSupplement,
    supplementBusy,
    hasAttachments,
    inputBusy,
    onFiles,
    onOpenSkills,
    onOpenReferences,
    skillsOpen,
    referencesOpen,
    selectedSkillCount = 0,
    availableSkills = [],
    selectedSkills = [],
    skillsLoading = false,
    skillsError = "",
    onSelectSlashSkill,
    onRequestSkills,
    onInstallSkill,
    inputContent,
    permissionMode = "canvas",
    permissionLocked,
    onPermissionChange,
}: Props) {
    const [contentHeight, setContentHeight] = useState(LINE_HEIGHT);
    const fileInput = useRef<HTMLInputElement>(null);
    const messageInput = useRef<HTMLTextAreaElement>(null);
    const inputHostRef = useRef<HTMLDivElement>(null);
    const [selectionRange, setSelectionRange] = useState({ start: 0, end: 0 });
    const [caretRequest, setCaretRequest] = useState<{ offset: number; key: number } | null>(null);
    const caretSeqRef = useRef(0);
    const height = Math.min(MAX_LINES * LINE_HEIGHT, Math.max(MIN_LINES * LINE_HEIGHT, contentHeight));
    const canSend = !disabled && (!streaming || canSupplement) && !supplementBusy && !inputBusy && (Boolean(value.trim()) || Boolean(hasAttachments));
    const effectiveSelectionStart = Math.min(selectionRange.start, value.length);
    const effectiveSelectionEnd = Math.min(selectionRange.end, value.length);
    const requestCaretOffset = (offset: number) => {
        setSelectionRange({ start: offset, end: offset });
        setCaretRequest({ offset, key: ++caretSeqRef.current });
    };
    const slash = useAssistantSlashSkill({
        value,
        selectionStart: effectiveSelectionStart,
        selectionEnd: effectiveSelectionEnd,
        disabled: disabled || streaming,
        availableSkills,
        skillsLoading,
        skillsError,
        onChange,
        onSelectSkill: onSelectSlashSkill,
        onRequestSkills,
        onCaretMove: requestCaretOffset,
    });

    useEffect(() => {
        if (!focusRequest) return;
        requestAnimationFrame(() => messageInput.current?.focus());
    }, [focusRequest]);

    return (
        <footer className="canvas-assistant-composer" onDragOver={event => { if (onFiles && !disabled && event.dataTransfer.types.includes("Files")) { event.preventDefault(); event.stopPropagation(); } }}
            onDrop={event => { if (onFiles && !disabled && event.dataTransfer.files.length) { event.preventDefault(); event.stopPropagation(); onFiles([...event.dataTransfer.files]); } }}
            onPasteCapture={event => { const files = [...event.clipboardData.files]; if (onFiles && !disabled && files.length) { event.preventDefault(); event.stopPropagation(); onFiles(files); const text = event.clipboardData.getData("text/plain"); if (text) onChange(value + text); } }}>
            <input ref={fileInput} type="file" accept="image/*,video/*,audio/*" multiple hidden aria-label="添加参考素材文件" onChange={event => { onFiles?.([...event.target.files || []]); event.target.value = ""; }} />
            {!streaming && selectionAttached && selectedCount > 0 ? <div className="canvas-assistant-chips">
                    <span className="canvas-assistant-chip">
                        已选 {selectedCount} 个节点
                        <button type="button" aria-label="这条消息不带已选节点" onClick={onDetachSelection}>
                            <X className="size-3" />
                        </button>
                    </span>
            </div> : null}

            {inputContent}

            <div ref={inputHostRef} className="canvas-assistant-input" style={{ height: height + 14 }}>
                <CanvasResourceMentionTextarea
                    ref={messageInput}
                    value={value}
                    references={references}
                    onChange={onChange}
                    onSubmit={() => { if (canSend) onSend(); }}
                    onSelectionRangeChange={setSelectionRange}
                    caretRequest={caretRequest}
                    onBeforeKeyDown={slash.handleBeforeKeyDown}
                    onBlur={() => slash.dismiss()}
                    includeAssetLibrary
                    containerClassName="h-full min-h-0"
                    className="thin-scrollbar h-full w-full resize-none overflow-y-auto border-none bg-transparent px-3 py-1.5 text-[var(--fs-caption)] leading-[21px] !shadow-none !outline-none !ring-0 focus:!shadow-none focus:!outline-none focus:!ring-0 placeholder:text-[var(--muted-foreground)]"
                    onContentSizeChange={setContentHeight}
                    disabled={disabled}
                    placeholder={streaming ? "补充这次创作的要求" : "描述你的想法，输入 @ 引用素材，/ 选择技能"}
                    aria-label="给助手的消息"
                />
                <CanvasAssistantSlashMenu
                    open={slash.open}
                    anchor={inputHostRef.current?.querySelector<HTMLElement>('[role="textbox"], textarea') || inputHostRef.current}
                    cursorOffset={effectiveSelectionEnd}
                    query={slash.query}
                    skills={slash.skills}
                    selectedSkills={selectedSkills}
                    loading={skillsLoading}
                    error={skillsError}
                    activeIndex={slash.activeIndex}
                    onActiveIndexChange={slash.setActiveIndex}
                    onSelect={slash.selectSkill}
                    onClose={slash.dismiss}
                    onInstall={onInstallSkill}
                    onRetry={onRequestSkills}
                />
            </div>

            {disabled && disabledReason ? <span className="canvas-assistant-meta">{disabledReason}</span> : null}

            <div className="canvas-assistant-composer-tools">
                {onFiles ? <Tooltip title="添加参考素材"><Button type="text" size="small" aria-label="添加参考素材" disabled={disabled || inputBusy} icon={<Paperclip size={15} />} onClick={() => fileInput.current?.click()} /></Tooltip> : null}
                {onOpenSkills ? <Tooltip title={selectedSkillCount ? `选择技能（本轮已启用 ${selectedSkillCount} 个）` : "选择技能"}><Button type="text" size="small" aria-label="选择技能" aria-expanded={skillsOpen} aria-haspopup="true" data-canvas-assistant-popover-trigger="skills" disabled={disabled} icon={<Sparkles size={15} />} onClick={onOpenSkills} /></Tooltip> : null}
                {onOpenReferences ? <Button type="text" size="small" aria-expanded={referencesOpen} aria-haspopup="true" data-canvas-assistant-popover-trigger="references" disabled={disabled} onClick={onOpenReferences}>画布素材</Button> : null}
            </div>
            <div className="canvas-assistant-composer-footer">
                <div className="canvas-assistant-composer-settings">
                <CanvasAssistantModelPicker busy={disabled || streaming || Boolean(modelBusy)} runtimeModel={runtimeModel} />
                {onPermissionChange ? <Tooltip title={permissionLocked ? "本轮权限已固定，结束后可更改" : "选择助手可访问和修改的范围"}>
                    <Select className="canvas-assistant-permission" size="small" variant="borderless" aria-label="助手权限" value={permissionMode} disabled={disabled || permissionLocked}
                        placement="topRight" popupMatchSelectWidth={false} onChange={onPermissionChange} options={[
                            { value: "read-only", label: "只读", title: "查看和分析，不修改内容" },
                            { value: "canvas", label: "当前画布", title: "查看素材并修改当前画布" },
                            { value: "full-access", label: "完全访问", title: "查看素材，可修改所有画布" },
                        ]} />
                </Tooltip> : null}
                </div>
                <div className="canvas-assistant-composer-actions">
                {streaming ? (
                    <>
                        <Button size="small" disabled={!canSend} loading={supplementBusy} onClick={onSend}>补充</Button>
                        <Button size="small" icon={<Square className="size-3" />} onClick={onStop}>停止</Button>
                    </>
                ) : (
                    <Tooltip title="Enter 发送 · Shift + Enter 换行" placement="topRight">
                        <Button className="canvas-assistant-send" shape="circle" type="primary" aria-label="发送" disabled={!canSend} icon={<ArrowUp className="size-4" />} onClick={onSend} />
                    </Tooltip>
                )}
                </div>
            </div>
        </footer>
    );
}
