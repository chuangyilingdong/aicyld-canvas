import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { clipsOverlapRange, projectEntriesToTimelineClip, resolveTranscribableClips } from "@/lib/timeline/timeline-auto-subtitle";
import { DEFAULT_SUBTITLE_TRACK_ID, getSubtitleTracks } from "@/lib/timeline/timeline-tracks";
import { resolveTranscriptionModelSelection, type TranscriptionModelOption } from "@/lib/timeline/transcription-model-selection";
import {
    attachLocalExecutorResult,
    beginLocalExecutorSession,
    isLocalExecutorSessionStop,
    nextLocalExecutorClientOperationId,
    runOwnedTimelineTranscription,
} from "@/lib/plugins/builtin/editor/local-executor-session";
import { BeefAPIConnectionChangedError } from "@/services/api/beefapi-connection";
import { getTranscriptionModels } from "@/services/api/timeline-tasks";
import { ensureBackendMediaResourceId, isNoAudioStreamError } from "@/services/ensure-media-resource";
import type { CanvasNodeData } from "@/types/canvas";
import type { SrtEntry, TimelineClip, TimelineProject } from "@/types/timeline";

type UseTimelineAutoSubtitleOptions = {
    open: boolean;
    projectId: string;
    draft: TimelineProject;
    nodes: CanvasNodeData[];
    selectedClipIds: string[];
    commitDraft: (updater: (current: TimelineProject) => TimelineProject) => void;
    onDone?: (count: number) => void;
};

export function useTimelineAutoSubtitle({
    open,
    projectId,
    draft,
    nodes,
    selectedClipIds,
    commitDraft,
    onDone,
}: UseTimelineAutoSubtitleOptions) {
    const [models, setModels] = useState<TranscriptionModelOption[]>([]);
    const [model, setModelState] = useState("");
    const [loadingModels, setLoadingModels] = useState(false);
    const [running, setRunning] = useState(false);
    const [status, setStatus] = useState("");
    const modelRef = useRef(model);
    modelRef.current = model;
    const userSelectedRef = useRef(false);
    const requestSeqRef = useRef(0);
    const catalogControllerRef = useRef<AbortController | null>(null);
    const runControllerRef = useRef<AbortController | null>(null);
    const mountedRef = useRef(true);
    const projectRef = useRef(projectId);
    projectRef.current = projectId;
    const draftRef = useRef(draft);
    draftRef.current = draft;

    useEffect(() => {
        mountedRef.current = true;
        return () => {
            mountedRef.current = false;
            requestSeqRef.current += 1;
            catalogControllerRef.current?.abort();
            runControllerRef.current?.abort();
        };
    }, []);

    const refreshModels = useCallback(async (explicit = true) => {
        const request = ++requestSeqRef.current;
        catalogControllerRef.current?.abort();
        const controller = new AbortController();
        catalogControllerRef.current = controller;
        setLoadingModels(true);
        if (explicit) setStatus("");
        try {
            const catalog = await getTranscriptionModels({ signal: controller.signal });
            if (!mountedRef.current || request !== requestSeqRef.current) return;
            const options = catalog.map((item) => ({ value: item.id, label: `${item.displayName || item.id} · 灵动TV` }));
            const resolved = resolveTranscriptionModelSelection({
                currentModel: modelRef.current,
                userSelected: userSelectedRef.current,
                models: options,
                explicitRefresh: explicit,
            });
            setModels(options);
            setModelState(resolved.model);
            if (resolved.status) setStatus(resolved.status);
        } catch (error) {
            if (!mountedRef.current || request !== requestSeqRef.current || controller.signal.aborted || error instanceof BeefAPIConnectionChangedError) return;
            if (explicit) setStatus(error instanceof Error ? error.message : "读取转写模型失败");
        } finally {
            if (mountedRef.current && request === requestSeqRef.current) setLoadingModels(false);
        }
    }, []);

    const setModel = useCallback((next: string) => {
        userSelectedRef.current = true;
        setModelState(next);
        setStatus("");
    }, []);

    const { targets, fromSelection } = useMemo(
        () => resolveTranscribableClips(draft, nodes, selectedClipIds),
        [draft, nodes, selectedClipIds],
    );

    useEffect(() => {
        if (!open) {
            requestSeqRef.current += 1;
            catalogControllerRef.current?.abort();
            runControllerRef.current?.abort();
            setRunning(false);
            setStatus("");
            return;
        }
        void refreshModels(false);
    }, [open, projectId, refreshModels]);

    const cancel = useCallback(() => {
        runControllerRef.current?.abort();
        setRunning(false);
        setStatus("已取消自动字幕，任务中心仍会保留已提交的转写记录。");
    }, []);

    const run = useCallback(async () => {
        const ownedProjectId = projectRef.current.trim();
        if (!ownedProjectId) {
            setStatus("请先保存项目后再使用自动字幕");
            return;
        }
        if (!targets.length) {
            setStatus("时间线上暂无可识别的音视频片段");
            return;
        }
        if (!model) {
            setStatus(models.length ? "请选择转写模型" : "当前连接没有可用的云端转写模型");
            return;
        }
        if (running) return;

        const clipSourceMap = new Map(targets.map((item) => [item.clip.id, item]));
        const uniqueSources: typeof targets = [];
        const seenSourceKeys = new Set<string>();
        let skippedSilentCount = 0;
        for (const target of targets) {
            if (seenSourceKeys.has(target.sourceKey)) continue;
            seenSourceKeys.add(target.sourceKey);
            if (target.knownSilent) {
                skippedSilentCount += 1;
                continue;
            }
            uniqueSources.push(target);
        }
        if (!uniqueSources.length) {
            setStatus("所选视频均不包含音轨，无法识别语音字幕");
            return;
        }
        const controller = new AbortController();
        runControllerRef.current = controller;
        setRunning(true);
        setStatus(`正在准备识别 ${uniqueSources.length} 段素材…`);
        const session = beginLocalExecutorSession(ownedProjectId, {
            controller,
            getLiveProjectId: () => projectRef.current.trim(),
        });

        try {
            const segmentsBySourceKey = new Map<string, SrtEntry[]>();
            for (let index = 0; index < uniqueSources.length; index += 1) {
                const target = uniqueSources[index];
                if (controller.signal.aborted) break;
                let resourceId = target.resourceId;
                if (!resourceId) {
                    setStatus(`正在准备第 ${index + 1}/${uniqueSources.length} 段本地素材…`);
                    const node = nodes.find((item) => item.id === target.clip.nodeId);
                    const resolved = await ensureBackendMediaResourceId({
                        storageKey: target.clip.directMedia?.storageKey ?? node?.metadata?.storageKey,
                        content: target.clip.directMedia?.url ?? target.clip.directMedia?.content ?? target.clip.directMedia?.dataUrl ?? node?.metadata?.content,
                        kind: target.clip.kind === "audio" ? "audio" : "video",
                        fileName: target.clip.title || node?.title || undefined,
                        width: node?.metadata?.naturalWidth,
                        height: node?.metadata?.naturalHeight,
                        durationMs: target.clip.sourceDurationMs ?? node?.metadata?.durationMs,
                        signal: controller.signal,
                    });
                    resourceId = resolved.resourceId;
                }
                setStatus(`正在识别第 ${index + 1}/${uniqueSources.length} 段素材…`);
                try {
                    const { result } = await runOwnedTimelineTranscription({
                        session,
                        resourceId,
                        projectId: ownedProjectId,
                        model,
                        clientOperationId: nextLocalExecutorClientOperationId(null),
                        onTaskUpdate: (task) => {
                            if (mountedRef.current) setStatus(`第 ${index + 1}/${uniqueSources.length} 段：${task.stage || "正在转写…"}`);
                        },
                    });
                    segmentsBySourceKey.set(target.sourceKey, (result.segments || [])
                        .filter((segment) => segment.text.trim() && segment.endMs > segment.startMs)
                        .map((segment, segmentIndex) => ({ ...segment, index: segmentIndex + 1 })));
                } catch (clipError) {
                    if (isLocalExecutorSessionStop(clipError)) throw clipError;
                    if (isNoAudioStreamError(clipError)) {
                        skippedSilentCount += 1;
                        continue;
                    }
                    throw clipError;
                }
            }
            if (controller.signal.aborted) return;

            await attachLocalExecutorResult(session, () => {
                if (!mountedRef.current) return;
                const liveDraft = draftRef.current;
                const liveTargets = liveDraft.clips
                    .filter((item) => {
                        const target = clipSourceMap.get(item.id);
                        return Boolean(target && segmentsBySourceKey.has(target.sourceKey));
                    })
                    .map((item) => ({ clip: item, sourceKey: clipSourceMap.get(item.id)!.sourceKey }));
                if (!liveTargets.length) {
                    setStatus(
                        segmentsBySourceKey.size === 0 && skippedSilentCount > 0
                            ? "所选视频均不包含音轨，无法识别语音字幕"
                            : "原目标片段已从时间线移除，未写入字幕",
                    );
                    return;
                }
                const currentSubtitleTrack = getSubtitleTracks(liveDraft.tracks)[0];
                const subtitleTrackId = currentSubtitleTrack?.id ?? DEFAULT_SUBTITLE_TRACK_ID;
                const stamp = Date.now();
                const newSubtitleClips: TimelineClip[] = [];
                liveTargets.forEach(({ clip, sourceKey }, clipIndex) => {
                    newSubtitleClips.push(...projectEntriesToTimelineClip(
                        segmentsBySourceKey.get(sourceKey) || [],
                        clip,
                        subtitleTrackId,
                        `sub-asr-${stamp}-${clipIndex}`,
                    ));
                });
                if (!newSubtitleClips.length) {
                    setStatus(skippedSilentCount > 0 ? `未识别到有效语音台词（已跳过 ${skippedSilentCount} 段无音轨视频）` : "未识别到有效语音台词");
                    return;
                }
                const rangesByNode = new Map<string, Array<{ startMs: number; endMs: number }>>();
                for (const { clip } of liveTargets) {
                    const ranges = rangesByNode.get(clip.nodeId) || [];
                    ranges.push({ startMs: clip.startMs, endMs: clip.startMs + clip.durationMs });
                    rangesByNode.set(clip.nodeId, ranges);
                }
                commitDraft((current) => {
                    const existingTrack = getSubtitleTracks(current.tracks)[0];
                    const resolvedTrackId = existingTrack?.id ?? subtitleTrackId;
                    const tracks = existingTrack
                        ? current.tracks
                        : [...current.tracks, { id: resolvedTrackId, kind: "subtitle" as const, label: "字幕轨", order: current.tracks.length, locked: true }];
                    const kept = current.clips.filter((item) => {
                        if (item.kind !== "subtitle") return true;
                        const ranges = rangesByNode.get(item.nodeId);
                        return !ranges?.some((range) => clipsOverlapRange(item, range.startMs, range.endMs));
                    });
                    const occupiedSubtitleClips = kept.filter((item) => item.kind === "subtitle" && item.trackId === resolvedTrackId);
                    const positioned = newSubtitleClips
                        .filter((item) => !occupiedSubtitleClips.some((occupied) => clipsOverlapRange(occupied, item.startMs, item.startMs + item.durationMs)))
                        .map((item) => ({ ...item, trackId: resolvedTrackId }));
                    return {
                        ...current,
                        tracks,
                        clips: [...kept, ...positioned],
                    };
                });
                const silentSuffix = skippedSilentCount > 0 ? `（已跳过 ${skippedSilentCount} 段无音轨视频）` : "";
                setStatus(`已自动生成 ${newSubtitleClips.length} 条字幕${silentSuffix}，可继续调整样式或撤销`);
                onDone?.(newSubtitleClips.length);
            });
        } catch (error) {
            if (mountedRef.current && !isLocalExecutorSessionStop(error)) {
                setStatus(isNoAudioStreamError(error) ? "所选视频不含音轨，无法识别语音字幕" : (error instanceof Error ? error.message : "自动识别字幕失败"));
            }
        } finally {
            if (runControllerRef.current === controller) runControllerRef.current = null;
            if (mountedRef.current) setRunning(false);
        }
    }, [commitDraft, model, models.length, nodes, onDone, running, targets]);

    return {
        models,
        model,
        setModel,
        loadingModels,
        refreshModels,
        running,
        status,
        targetsCount: targets.length,
        fromSelection,
        run,
        cancel,
    };
}
