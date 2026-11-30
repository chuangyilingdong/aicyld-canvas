import { describe, expect, test } from "bun:test";
import { mergeRunningHubUpscaleCapabilities, selectedUpscaleModelOption, upscaleEstimateOutput, type UpscaleEstimate } from "@/services/api/media-upscale";
import { createDefaultUpscaleSettings, upscaleParamsForNode } from "@/lib/canvas/canvas-upscale";
import { CanvasNodeType, type CanvasNodeData } from "@/types/canvas";

describe("RunningHub canvas media tools", () => {
    test("registers only the supported RunningHub upscale endpoints", () => {
        const capabilities = mergeRunningHubUpscaleCapabilities({
            modes: [],
            cloudProcessing: true,
            maxVideoDurationMs: 300_000,
            runningHubModels: [
                {
                    id: "topaz-standard",
                    label: "Topaz Standard V2",
                    endpoint: "topazlabs/image-upscale-standard-v2",
                    capability: "image",
                    mode: "precision",
                    channelId: "rh-ai",
                    channelModelKey: "topaz-standard",
                    protocol: "runninghub-standard-image",
                    billingSummary: "按输出像素计费",
                },
                {
                    id: "rh-seedream-v5.5-i2i",
                    label: "Seedream v5.5 细节重建",
                    endpoint: "seedream-v5.5/image-to-image",
                    capability: "image",
                    mode: "generative",
                    channelId: "rh-cn",
                    channelModelKey: "rh-seedream-v5.5-i2i",
                    protocol: "runninghub-standard-image",
                    billingSummary: "按图片细节重建请求计费",
                },
            ],
            runningHubVideoModels: [
                {
                    id: "rh-upscale",
                    label: "RH Upscale",
                    endpoint: "rhart-video/rh-upscale/enhance-frame",
                    capability: "video",
                    channelId: "rh-cn",
                    channelModelKey: "rh-upscale",
                    protocol: "runninghub-standard-video",
                    billingSummary: "按视频时长和增强档位计费",
                },
                {
                    id: "subtitle",
                    label: "字幕擦除",
                    endpoint: "volc-subtitle-erase/video",
                    capability: "video",
                    channelId: "rh-cn",
                    channelModelKey: "subtitle",
                    protocol: "runninghub-standard-video",
                    billingSummary: "按视频时长计费",
                },
                {
                    id: "video-upscaler",
                    label: "RH Video Upscaler",
                    endpoint: "rhart-video/video-upscaler",
                    capability: "video",
                    channelId: "rh-cn",
                    channelModelKey: "rh-video-upscale",
                    protocol: "runninghub-standard-video",
                    billingSummary: "按视频处理请求计费",
                },
            ],
        });
        expect(capabilities.modes).toHaveLength(3);
        const imageOption = selectedUpscaleModelOption(capabilities, "image", "precision", "rh-ai::topaz-standard");
        const generativeImageOption = selectedUpscaleModelOption(capabilities, "image", "generative", "rh-cn::rh-seedream-v5.5-i2i");
        const generativeCapability = capabilities.modes.find(item => item.mediaType === "image" && item.mode === "generative");
        const videoOption = selectedUpscaleModelOption(capabilities, "video", "precision", "rh-cn::rh-upscale");
        const legacyVideoOption = selectedUpscaleModelOption(capabilities, "video", "precision", "rh-cn::rh-video-upscale");
        expect(imageOption).toMatchObject({ provider: "runninghub", channelId: "rh-ai", channelModelKey: "topaz-standard" });
        expect(generativeImageOption).toMatchObject({ provider: "runninghub", endpoint: "seedream-v5.5/image-to-image", channelId: "rh-cn", channelModelKey: "rh-seedream-v5.5-i2i" });
        expect(generativeCapability).toMatchObject({ mediaType: "image", mode: "generative", scales: [2], fixedScale: 2 });
        expect(videoOption).toMatchObject({ provider: "runninghub", endpoint: "rhart-video/rh-upscale/enhance-frame", channelId: "rh-cn", channelModelKey: "rh-upscale" });
        expect(legacyVideoOption).toMatchObject({ provider: "runninghub", endpoint: "rhart-video/video-upscaler", channelId: "rh-cn", channelModelKey: "rh-video-upscale", billingMode: "per_request" });
    });

    test("video estimates without output geometry do not crash resolution details", () => {
        const videoEstimate = {
            mediaType: "video",
            source: { width: 1920, height: 1080 },
            reservation: 9.8,
            currency: "CNY",
            generationSubmitted: false,
            cloudProcessing: true,
        } as unknown as UpscaleEstimate;
        expect(upscaleEstimateOutput(videoEstimate)).toBeUndefined();
        expect(upscaleEstimateOutput({
            ...videoEstimate,
            output: { width: 3840, height: 2160 },
        })).toEqual({ width: 3840, height: 2160 });
    });

    test("preserves the official channel when normalizing upscale parameters", () => {
        const node = {
            id: "image-source",
            type: CanvasNodeType.Image,
            title: "source",
            position: { x: 0, y: 0 },
            width: 640,
            height: 360,
        } as CanvasNodeData;
        expect(upscaleParamsForNode(createDefaultUpscaleSettings(), node, "resource-1")).toMatchObject({
            resourceId: "resource-1",
            channelId: "beefapi",
            model: "Standard V2",
            scale: 2,
        });
    });

    test("normalizes invalid legacy RunningHub scales before batch submission", () => {
        const node = {
            id: "video-source",
            type: CanvasNodeType.Video,
            title: "source",
            position: { x: 0, y: 0 },
            width: 640,
            height: 360,
        } as CanvasNodeData;
        const settings = {
            ...createDefaultUpscaleSettings(),
            scale: 1,
            video: {
                mode: "precision" as const,
                model: "rh-cn::rh-video-upscale",
                provider: "runninghub" as const,
                channelId: "rh-cn",
                channelModelKey: "rh-video-upscale",
            },
        };
        expect(upscaleParamsForNode(settings, node, "resource-1")).toMatchObject({
            provider: "runninghub",
            channelId: "rh-cn",
            channelModelKey: "rh-video-upscale",
            scale: 2,
        });
    });

    test("freezes the selected RunningHub channel and model in batch parameters", () => {
        const node = {
            id: "video-source",
            type: CanvasNodeType.Video,
            title: "source",
            position: { x: 0, y: 0 },
            width: 640,
            height: 360,
        } as CanvasNodeData;
        const settings = {
            ...createDefaultUpscaleSettings(),
            video: {
                mode: "precision" as const,
                model: "rh-cn::rh-upscale",
                provider: "runninghub" as const,
                channelId: "rh-cn",
                channelModelKey: "rh-upscale",
                enhancementModel: "high" as const,
            },
        };
        expect(upscaleParamsForNode(settings, node, "resource-1")).toMatchObject({
            resourceId: "resource-1",
            provider: "runninghub",
            channelId: "rh-cn",
            channelModelKey: "rh-upscale",
            enhancementModel: "high",
        });
    });
});
