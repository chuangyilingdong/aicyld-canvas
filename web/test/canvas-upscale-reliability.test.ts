import { afterEach, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { apiClient } from "../src/services/api/request";
import { totalUpscaleQuotePoints } from "../src/lib/canvas/canvas-upscale";
import { clearUpscaleCapabilitiesCache, estimateUpscale, getUpscaleCapabilities, UPSCALE_CAPABILITIES_CACHE_TTL_MS, type UpscaleCapabilities } from "../src/services/api/media-upscale";

const capabilities: UpscaleCapabilities = {
    cloudProcessing: true,
    maxVideoDurationMs: 300_000,
    modes: [
        {
            mediaType: "video",
            mode: "precision",
            models: ["rh-upscale"],
            modelOptions: [{ id: "rh-upscale", label: "RH Upscale", provider: "runninghub", channelId: "rh-cn", channelModelKey: "rh-upscale" }],
            scales: [2, 4],
            outputFormats: ["mp4"],
        },
    ],
};

const originalRequest = apiClient.request;

afterEach(() => {
    apiClient.request = originalRequest;
    clearUpscaleCapabilitiesCache();
});

describe("canvas upscale reliability", () => {
    test("coalesces concurrent capabilities calls and serves a short shared cache", async () => {
        let calls = 0;
        let release!: () => void;
        const gate = new Promise<void>((resolve) => {
            release = resolve;
        });
        apiClient.request = (async () => {
            calls += 1;
            await gate;
            return { status: 200, data: { code: 0, data: capabilities } };
        }) as typeof apiClient.request;

        const first = getUpscaleCapabilities();
        const second = getUpscaleCapabilities();
        await Bun.sleep(0);
        expect(calls).toBe(1);
        release();
        const [a, b] = await Promise.all([first, second]);
        expect(a).toBe(b);
        expect(a.modes.some((mode) => mode.modelOptions?.some((option) => option.provider === "runninghub"))).toBe(true);

        const cached = await getUpscaleCapabilities();
        expect(cached).toBe(a);
        expect(calls).toBe(1);
        expect(UPSCALE_CAPABILITIES_CACHE_TTL_MS).toBeGreaterThanOrEqual(30_000);
    });

    test("aborting one caller does not cancel the shared capabilities request", async () => {
        let release!: () => void;
        const gate = new Promise<void>((resolve) => {
            release = resolve;
        });
        let calls = 0;
        apiClient.request = (async () => {
            calls += 1;
            await gate;
            return { status: 200, data: { code: 0, data: capabilities } };
        }) as typeof apiClient.request;

        const controller = new AbortController();
        const aborted = getUpscaleCapabilities(controller.signal);
        controller.abort();
        await expect(aborted).rejects.toMatchObject({ name: "AbortError" });
        const shared = getUpscaleCapabilities();
        release();
        await expect(shared).resolves.toMatchObject({ maxVideoDurationMs: 300_000 });
        expect(calls).toBe(1);
    });

    test("estimate forwards AbortSignal so stale quotes can be cancelled", async () => {
        const controller = new AbortController();
        let receivedSignal: AbortSignal | undefined;
        apiClient.request = (async (config) => {
            receivedSignal = config.signal as AbortSignal;
            return {
                status: 200,
                data: {
                    code: 0,
                    data: {
                        mediaType: "video",
                        source: { width: 1920, height: 1080 },
                        output: { width: 3840, height: 2160 },
                        reservation: 4.9,
                        currency: "CNY",
                        generationSubmitted: false,
                        cloudProcessing: true,
                    },
                },
            };
        }) as typeof apiClient.request;

        await estimateUpscale({ resourceId: "resource", channelId: "rh-cn", provider: "runninghub", mode: "precision", model: "rh-upscale", scale: 2 }, controller.signal);
        expect(receivedSignal).toBe(controller.signal);
    });

    test("shows points only when every upscale quote returned a positive point price", () => {
        expect(totalUpscaleQuotePoints([{ points: 49 }, { points: 49 }])).toBe(98);
        expect(totalUpscaleQuotePoints([{ points: 98 }, {}])).toBeUndefined();
        expect(totalUpscaleQuotePoints([{ points: 98 }, { points: 0 }])).toBeUndefined();
        expect(totalUpscaleQuotePoints([])).toBeUndefined();
    });
    test("keeps the node failure isolated and stale estimate cancellation wired in source", () => {
        const content = readFileSync(new URL("../src/components/canvas/canvas-node-content.tsx", import.meta.url), "utf8");
        const node = readFileSync(new URL("../src/components/canvas/nodes/upscale-node.tsx", import.meta.url), "utf8");
        expect(content).toContain("CanvasNodeErrorBoundary");
        expect(content).toContain('nodeLabel="超分节点"');
        expect(node).toContain("controller.abort()");
        expect(node).toContain("}, controller.signal)");
    });
});
