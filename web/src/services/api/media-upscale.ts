import { http } from "./request";
import type { GenerationTask } from "./task-center";

export type UpscaleMode = "precision" | "generative" | "transparent";
export type UpscaleModelOption = { id: string; label: string; provider?: "beefapi" | "runninghub"; endpoint?: string; mode?: UpscaleMode; channelId?: string; channelModelKey?: string; billingMode?: string; billingSummary?: string };
export type RunningHubToolModel = { id: string; label: string; endpoint: string; capability: "image" | "video"; mode?: UpscaleMode; channelId: string; channelModelKey: string; protocol: string; billingSummary: string };
export type UpscaleParams = { resourceId: string; channelId: string; channelModelKey?: string; provider?: "beefapi" | "runninghub"; mode: UpscaleMode; model: string; scale: number; enhancementModel?: "max" | "high" | "medium" | "low"; outputFormat?: string; enhancementStrength?: "low" | "medium" | "high" };
export type UpscaleCapability = { mediaType: "image" | "video"; mode: UpscaleMode; models: string[]; modelOptions?: UpscaleModelOption[]; scales: number[]; outputFormats: string[]; fixedScale?: number };
export type UpscaleCapabilities = { modes: UpscaleCapability[]; cloudProcessing: boolean; maxVideoDurationMs: number; runningHubModels?: RunningHubToolModel[]; runningHubVideoModels?: RunningHubToolModel[] };
export type UpscaleEstimate = { mediaType: "image" | "video"; source?: { width: number; height: number; durationMs?: number }; output?: { width: number; height: number; durationMs?: number }; targetResolution?: string; reservation: number; currency: "CNY"; billingMode?: string; billingSummary?: string; points?: number; estimatedCostCny?: number; generationSubmitted: false; cloudProcessing: boolean };
export const UPSCALE_CAPABILITIES_TIMEOUT_MS = 8_000;
export const UPSCALE_CAPABILITIES_CACHE_TTL_MS = 45_000;
export const UPSCALE_ESTIMATE_TIMEOUT_MS = 120_000;
export const UPSCALE_CREATE_TIMEOUT_MS = 30_000;
export const UPSCALE_RECOVER_TIMEOUT_MS = 60_000;
export const RUNNINGHUB_VIDEO_UPSCALER_ENDPOINT = "rhart-video/video-upscaler";
export const RUNNINGHUB_ENHANCE_FRAME_ENDPOINT = "rhart-video/rh-upscale/enhance-frame";
export const RUNNINGHUB_SEEDREAM_IMAGE_ENHANCE_ENDPOINT = "seedream-v5.5/image-to-image";

export function isRunningHubVideoUpscaleEndpoint(endpoint: string | undefined) {
    return endpoint === RUNNINGHUB_VIDEO_UPSCALER_ENDPOINT || endpoint === RUNNINGHUB_ENHANCE_FRAME_ENDPOINT;
}

export function isRunningHubImageEnhanceEndpoint(endpoint: string | undefined) {
    return endpoint === RUNNINGHUB_SEEDREAM_IMAGE_ENHANCE_ENDPOINT;
}

function runningHubToolMode(model: RunningHubToolModel): UpscaleMode {
    if (model.mode) return model.mode;
    return isRunningHubImageEnhanceEndpoint(model.endpoint) ? "generative" : "precision";
}

export function upscaleEstimateOutput(estimate: UpscaleEstimate | undefined) {
    const output = estimate?.output;
    return output && Number.isFinite(output.width) && Number.isFinite(output.height) ? output : undefined;
}

type UpscaleCapabilitiesCacheEntry = { value: UpscaleCapabilities; expiresAt: number };
let upscaleCapabilitiesCache: UpscaleCapabilitiesCacheEntry | undefined;
let upscaleCapabilitiesRequest: Promise<UpscaleCapabilities> | undefined;
let upscaleCapabilitiesGeneration = 0;

function abortError() {
    const error = new Error("请求已取消");
    error.name = "AbortError";
    return error;
}

function untilAborted<T>(promise: Promise<T>, signal?: AbortSignal) {
    if (!signal) return promise;
    if (signal.aborted) return Promise.reject(abortError());
    return new Promise<T>((resolve, reject) => {
        const onAbort = () => {
            signal.removeEventListener("abort", onAbort);
            reject(abortError());
        };
        signal.addEventListener("abort", onAbort, { once: true });
        promise.then(
            value => { signal.removeEventListener("abort", onAbort); resolve(value); },
            error => { signal.removeEventListener("abort", onAbort); reject(error); },
        );
    });
}

export function clearUpscaleCapabilitiesCache() {
    upscaleCapabilitiesGeneration += 1;
    upscaleCapabilitiesCache = undefined;
    upscaleCapabilitiesRequest = undefined;
}

export const getUpscaleCapabilities = (signal?: AbortSignal) => {
    const now = Date.now();
    if (upscaleCapabilitiesCache && upscaleCapabilitiesCache.expiresAt > now) return untilAborted(Promise.resolve(upscaleCapabilitiesCache.value), signal);
    if (!upscaleCapabilitiesRequest) {
        const generation = upscaleCapabilitiesGeneration;
        upscaleCapabilitiesRequest = http.get<UpscaleCapabilities>("/media-upscale/capabilities", { timeout: UPSCALE_CAPABILITIES_TIMEOUT_MS })
            .then(mergeRunningHubUpscaleCapabilities)
            .then(value => {
                if (generation === upscaleCapabilitiesGeneration) upscaleCapabilitiesCache = { value, expiresAt: Date.now() + UPSCALE_CAPABILITIES_CACHE_TTL_MS };
                return value;
            })
            .finally(() => {
                if (generation === upscaleCapabilitiesGeneration) upscaleCapabilitiesRequest = undefined;
            });
    }
    return untilAborted(upscaleCapabilitiesRequest, signal);
};

export function mergeRunningHubUpscaleCapabilities(capabilities: UpscaleCapabilities): UpscaleCapabilities {
    const runningHubModes: UpscaleCapability[] = [];
    const imageOptions = (capabilities.runningHubModels || []).map(model => ({
        id: `${model.channelId}::${model.channelModelKey}`,
        label: model.label,
        provider: "runninghub" as const,
        endpoint: model.endpoint,
        mode: runningHubToolMode(model),
        channelId: model.channelId,
        channelModelKey: model.channelModelKey,
        billingMode: "per_request",
        billingSummary: model.billingSummary,
    }));
    const videoOptions = (capabilities.runningHubVideoModels || [])
        .filter(model => isRunningHubVideoUpscaleEndpoint(model.endpoint))
        .map(model => ({
            id: `${model.channelId}::${model.channelModelKey}`,
            label: model.label,
            provider: "runninghub" as const,
            endpoint: model.endpoint,
            channelId: model.channelId,
            channelModelKey: model.channelModelKey,
            billingMode: model.endpoint === RUNNINGHUB_VIDEO_UPSCALER_ENDPOINT ? "per_request" : "per_second",
            billingSummary: model.billingSummary,
        }));
    for (const mode of ["precision", "generative"] as const) {
        const options = imageOptions.filter(option => option.mode === mode);
        if (!options.length) continue;
        runningHubModes.push({
            mediaType: "image", mode, models: options.map(option => option.id),
            modelOptions: options,
            scales: mode === "generative" ? [2] : [2, 4],
            outputFormats: ["png", "jpeg"],
            ...(mode === "generative" ? { fixedScale: 2 } : {}),
        });
    }
    if (videoOptions.length) {
        runningHubModes.push({
            mediaType: "video", mode: "precision", models: videoOptions.map(option => option.id),
            modelOptions: videoOptions, scales: [2, 4], outputFormats: ["mp4"],
        });
    }
    return { ...capabilities, modes: [...capabilities.modes, ...runningHubModes] };
}

export function selectedUpscaleModelOption(
    capabilities: UpscaleCapabilities | undefined,
    mediaType: "image" | "video",
    mode: UpscaleMode,
    selectedId: string,
) {
    const capability = capabilities?.modes.find(item => item.mediaType === mediaType && item.mode === mode);
    const options: UpscaleModelOption[] = capability?.modelOptions?.length
        ? capability.modelOptions
        : (capability?.models || []).map(id => ({ id, label: id }));
    return options.find(option => option.id === selectedId) || options[0];
}
export const estimateUpscale = (params: UpscaleParams, signal?: AbortSignal) => http.post<UpscaleEstimate>("/media-upscale/estimate", params, { timeout: UPSCALE_ESTIMATE_TIMEOUT_MS, signal }).then(quote => {
    if (quote.currency !== "CNY" || !Number.isFinite(quote.reservation) || quote.reservation <= 0 || quote.generationSubmitted !== false) throw new Error("超分费用未能确认，请重新获取");
    return quote;
});
export function createUpscaleTask(params: UpscaleParams & { clientOperationId: string; projectId: string; nodeId: string }) {
    return http.post<GenerationTask>("/media-upscale/tasks", params, { timeout: UPSCALE_CREATE_TIMEOUT_MS }).then(task => {
        window.dispatchEvent(new CustomEvent("canvas:task-created", { detail: { task } }));
        return task;
    });
}
export function recoverUpscaleTask(taskId: string) {
    return http.post<GenerationTask>(`/media-upscale/tasks/${encodeURIComponent(taskId)}/recover`, {}, { timeout: UPSCALE_RECOVER_TIMEOUT_MS }).then(task => {
        if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent("canvas:task-updated", { detail: { task } }));
        return task;
    });
}
export function validUpscaleScale(scale: number, fixedScale?: number) {
    return Number.isInteger(scale) && scale >= 1 && scale <= 4 && (!fixedScale || scale === fixedScale);
}
export function availableUpscaleModesForMedia(capabilities: UpscaleCapabilities | undefined, mediaType: "image" | "video") {
    return capabilities?.modes.filter(item => item.mediaType === mediaType && item.mode !== "transparent") || [];
}
export function resolveUpscaleCapabilityModel(capabilities: UpscaleCapabilities | undefined, mediaType: "image" | "video", mode: UpscaleMode, desired: string) {
    const capability = availableUpscaleModesForMedia(capabilities, mediaType).find(item => item.mode === mode);
    if (!capability) return undefined;
    const options = capability.modelOptions?.length
        ? capability.modelOptions
        : capability.models.map(item => ({ id: item, label: item }));
    const matched = options.find(opt => opt.id === desired || opt.label === desired);
    return matched ? matched.id : options[0]?.id || capability.models[0];
}
export function isUpscaleMediaSelectionAvailable(capabilities: UpscaleCapabilities | undefined, mediaType: "image" | "video", selected: { mode: UpscaleMode; model: string }) {
    return Boolean(resolveUpscaleCapabilityModel(capabilities, mediaType, selected.mode, selected.model));
}
export function normalizeUpscaleMediaSelection<T extends { mode: UpscaleMode; model: string; outputFormat?: string }>(capabilities: UpscaleCapabilities | undefined, mediaType: "image" | "video", selected: T): T {
    if (!capabilities) return selected;
    const currentModel = resolveUpscaleCapabilityModel(capabilities, mediaType, selected.mode, selected.model);
    if (currentModel) return currentModel === selected.model ? selected : { ...selected, model: currentModel };
    const fallback = availableUpscaleModesForMedia(capabilities, mediaType).find(item => Boolean(resolveUpscaleCapabilityModel(capabilities, mediaType, item.mode, "")));
    if (!fallback) return selected;
    const firstModel = resolveUpscaleCapabilityModel(capabilities, mediaType, fallback.mode, "") || "";
    return {
        ...selected,
        mode: fallback.mode,
        model: firstModel,
        ...(mediaType === "image" && fallback.outputFormats.length ? { outputFormat: selected.outputFormat && fallback.outputFormats.includes(selected.outputFormat) ? selected.outputFormat : fallback.outputFormats[0] } : {}),
    };
}
