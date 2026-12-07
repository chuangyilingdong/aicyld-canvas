import { describe, expect, test } from "bun:test";

import type { ImageCapabilityConfig } from "@/lib/model-capabilities";
import { imageSizePresets, imageSizeRatioChoices } from "@/lib/image-size-presets";
import { imageOutputRatioWarning, requestedImageSizeFromTaskInput } from "@/lib/canvas/canvas-image-output-warning";

const seedream = {
    references: {
        promptMaxChars: 5000,
        maxImages: 0,
        maxImageBytes: 31_457_280,
        maskSupported: false,
    },
    size: {
        parameter: "size",
        values: ["auto", "1024x1024", "1536x1024", "1024x1536", "2048x2048", "2048x1152", "1152x2048"],
        default: "auto",
        allowCustom: true,
    },
    quality: { supported: false, values: [], default: "auto" },
    transparentBackground: { supported: false, default: false },
    responseFormat: { supported: false },
    outputFormat: { supported: true },
    maxOutputs: 1,
} satisfies ImageCapabilityConfig;

describe("image size ratio choices", () => {
    test("keeps landscape and portrait ratios discoverable across resolution tiers", () => {
        expect(imageSizeRatioChoices(seedream, "1k").map((item) => item.ratio)).toEqual(["1:1", "3:2", "2:3", "16:9", "9:16"]);
        expect(imageSizeRatioChoices(seedream, "2k").map((item) => item.ratio)).toEqual(["1:1", "3:2", "2:3", "16:9", "9:16"]);
    });

    test("selects the declared 2K pixel size for 16:9 and 9:16", () => {
        const choices = imageSizeRatioChoices(seedream, "1k");
        expect(choices.find((item) => item.ratio === "16:9")?.size).toBe("2048x1152");
        expect(choices.find((item) => item.ratio === "9:16")?.size).toBe("1152x2048");
    });
});

describe("declared ratio contracts", () => {
    test("keeps named ratios instead of reducing 9:21 to an unsupported alias", () => {
        const profile = {
            ...seedream,
            size: { parameter: "aspect_ratio", values: ["1:1", "9:21", "16:9", "9:16"], default: "1:1", allowCustom: false },
            quality: { supported: true, values: ["low", "medium"], default: "medium" },
        } satisfies ImageCapabilityConfig;
        const ratios = imageSizePresets(profile).map((item) => item.ratio);
        expect(ratios).toContain("9:21");
        expect(ratios).not.toContain("3:7");
    });

    test("shows extreme ratios that are explicitly supported by the model", () => {
        const profile = {
            ...seedream,
            size: { parameter: "aspect_ratio", values: ["1:1", "16:9", "9:16", "1:8", "8:1"], default: "1:1", allowCustom: false },
        } satisfies ImageCapabilityConfig;
        expect(imageSizePresets(profile).map((item) => item.ratio)).toEqual(["1:1", "16:9", "9:16", "1:8", "8:1"]);
    });
});

describe("image output ratio verification", () => {
    test("marks a requested portrait output that comes back as landscape", () => {
        expect(imageOutputRatioWarning("9:16", 1424, 800)).toContain("模型未按所选比例生成");
        expect(imageOutputRatioWarning("4:3", 800, 1424)).toContain("实际输出 800×1424");
    });

    test("accepts matching ratios and leaves auto sizing unverified", () => {
        expect(imageOutputRatioWarning("16:9", 1424, 800)).toBeUndefined();
        expect(imageOutputRatioWarning("9:16", 800, 1424)).toBeUndefined();
        expect(imageOutputRatioWarning("auto", 1424, 800)).toBeUndefined();
    });

    test("reads the frozen requested size from task input metadata", () => {
        expect(requestedImageSizeFromTaskInput(JSON.stringify({ metadata: { requestedImageSize: "4:3" } }))).toBe("4:3");
        expect(requestedImageSizeFromTaskInput(JSON.stringify({ imageParameters: { size: "9:16" } }))).toBe("9:16");
        expect(requestedImageSizeFromTaskInput("invalid")).toBe("");
    });
});
