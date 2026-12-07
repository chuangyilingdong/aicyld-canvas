import { afterEach, expect, test } from "bun:test";

import {
    applyPlatformFeatureModels,
    canvasFeatureModel,
    canvasFeatureModelForMode,
    collectCapabilityImageEditModels,
    isImageEditModel,
    planImageReferenceModelRoute,
    setCanvasFeatureModels,
} from "../src/lib/canvas/feature-models";

const models = {
    "text.chat": "text::chat-model",
    "image.t2i": "image::t2i-model",
    "image.edit": "image::edit-model",
    "video.t2v": "video::t2v-model",
    "video.i2v": "video::i2v-model",
    "video.multi": "video::multi-model",
    "audio.tts": "audio::tts-model",
    "audio.music": "audio::music-model",
};

afterEach(() => {
    setCanvasFeatureModels({});
    collectCapabilityImageEditModels(undefined);
});

test("feature models route video by the actual input mode", () => {
    setCanvasFeatureModels(models);

    expect(canvasFeatureModelForMode("video")).toBe(models["video.t2v"]);
    expect(canvasFeatureModelForMode("video", { input: { imageCount: 1, videoCount: 0, audioCount: 0, characterCount: 0 } })).toBe(models["video.i2v"]);
    expect(canvasFeatureModelForMode("video", { input: { imageCount: 2, videoCount: 0, audioCount: 0, characterCount: 0 } })).toBe(models["video.i2v"]);
    expect(canvasFeatureModelForMode("video", { input: { imageCount: 0, videoCount: 1, audioCount: 0, characterCount: 0 } })).toBe(models["video.multi"]);
    expect(canvasFeatureModelForMode("video", { input: { imageCount: 3, videoCount: 0, audioCount: 0, characterCount: 0 } })).toBe(models["video.multi"]);
});

test("platform defaults fill each generation mode field", () => {
    setCanvasFeatureModels(models);
    const config = applyPlatformFeatureModels({ textModel: "mine::text", imageModel: "", videoModel: "", audioModel: "" });

    expect(config).toMatchObject({
        textModel: models["text.chat"],
        imageModel: models["image.t2i"],
        videoModel: models["video.t2v"],
        audioModel: models["audio.tts"],
    });
    expect(canvasFeatureModel("audio.music")).toBe(models["audio.music"]);
});

test("image edit routing keeps capability-declared edit models", () => {
    setCanvasFeatureModels(models);
    collectCapabilityImageEditModels({
        channels: [{
            id: "image",
            modelProfiles: [{
                model: "vendor-image-v2.5",
                capability: "image",
                capabilityConfig: { image: { operations: ["text_to_image", "image_to_image"] } },
            }],
        }],
    });

    expect(isImageEditModel("image::vendor-image-v2.5")).toBe(true);
    expect(isImageEditModel("aicyld-seedance::zhenzhen-image-g-v2.6-lowprice")).toBe(true);
    expect(isImageEditModel("text::plain-model")).toBe(false);
});

test("models that declare reference capacity keep the user's selected family", () => {
    collectCapabilityImageEditModels({
        channels: [{
            id: "aicyld-runninghub-ai-media",
            modelProfiles: [{
                model: "rh-midjourney-v8.2-fast-t2i",
                capability: "image",
                capabilityConfig: { image: { references: { maxImages: 2 } } },
            }],
        }],
    });

    expect(isImageEditModel("aicyld-runninghub-ai-media::rh-midjourney-v8.2-fast-t2i")).toBe(true);
});

test("reference routing requires an explicit switch before changing image families", () => {
    expect(planImageReferenceModelRoute({
        model: "aicyld-runninghub-ai-media::rh-midjourney-v8.2-fast-t2i",
        referenceCount: 2,
        maxImages: 2,
        editModel: false,
    })).toEqual({
        kind: "compatible",
        model: "aicyld-runninghub-ai-media::rh-midjourney-v8.2-fast-t2i",
    });

    expect(planImageReferenceModelRoute({
        model: "image::text-only",
        referenceCount: 1,
        maxImages: 0,
        editModel: false,
        fallbackModel: "image::edit-model",
        fallbackMaxImages: 4,
        fallbackEditModel: true,
    })).toMatchObject({
        kind: "switch",
        fromModel: "image::text-only",
        model: "image::edit-model",
    });

    expect(planImageReferenceModelRoute({
        model: "image::edit-limited",
        referenceCount: 2,
        maxImages: 1,
        editModel: true,
        fallbackModel: "image::edit-model",
        fallbackMaxImages: 4,
        fallbackEditModel: true,
    })).toMatchObject({ kind: "switch", model: "image::edit-model" });

    expect(planImageReferenceModelRoute({
        model: "image::text-only",
        referenceCount: 1,
        maxImages: 0,
        editModel: false,
    })).toMatchObject({
        kind: "blocked",
        message: expect.stringContaining("未提交任务，也未扣费"),
    });

    expect(planImageReferenceModelRoute({
        model: "image::undeclared",
        referenceCount: 4,
        maxImages: 0,
        editModel: false,
        capabilityDeclared: false,
        fallbackModel: "image::edit-model",
        fallbackMaxImages: 4,
        fallbackEditModel: true,
        fallbackCapabilityDeclared: true,
    })).toEqual({ kind: "compatible", model: "image::undeclared" });
});
