import { describe, expect, test } from "bun:test";

import { parseAssetRecord, parseAssetRecordList } from "@/lib/asset-record";

const completeImage = {
    id: "image-1",
    kind: "image",
    title: "完整图片",
    coverUrl: "https://example.com/a.png",
    tags: ["角色"],
    createdAt: "2026-08-29T00:00:00.000Z",
    updatedAt: "2026-08-29T00:00:00.000Z",
    data: { dataUrl: "https://example.com/a.png", width: 1, height: 1, bytes: 1, mimeType: "image/png" },
};

describe("parseAssetRecord", () => {
    test("accepts a complete image asset", () => {
        expect(parseAssetRecord(completeImage).tags).toEqual(["角色"]);
    });

    test("rejects missing or malformed tags", () => {
        expect(() => parseAssetRecord({ ...completeImage, tags: undefined })).toThrow(/tags/);
        expect(() => parseAssetRecord({ ...completeImage, tags: ["角色", 1] })).toThrow(/tags/);
    });

    test("rejects incomplete image data instead of filling zeros", () => {
        expect(() => parseAssetRecord({
            ...completeImage,
            data: undefined,
        })).toThrow(/data/);
        expect(() => parseAssetRecord({
            ...completeImage,
            data: { dataUrl: "", width: 1, height: 1, bytes: 1, mimeType: "image/png" },
        })).toThrow(/dataUrl 或 storageKey/);
        expect(() => parseAssetRecord({
            ...completeImage,
            data: { dataUrl: "https://example.com/a.png", width: 0, height: 1, bytes: 1, mimeType: "image/png" },
        })).toThrow(/width/);
    });

    test("rejects wildcard and cross-kind MIME metadata", () => {
        expect(() => parseAssetRecord({
            ...completeImage,
            data: { ...completeImage.data, mimeType: "image/*" },
        })).toThrow(/具体 MIME/);
        expect(() => parseAssetRecord({
            ...completeImage,
            data: { ...completeImage.data, mimeType: "audio/mpeg" },
        })).toThrow(/不匹配/);
        expect(parseAssetRecord({
            ...completeImage,
            data: { ...completeImage.data, mimeType: "application/octet-stream" },
        }).kind).toBe("image");
    });

    test("parseAssetRecordList names the failing record", () => {
        expect(() => parseAssetRecordList([{ ...completeImage, id: "bad", tags: undefined }])).toThrow(/素材 bad/);
    });
});

const completeVideo = {
    id: "video-1",
    kind: "video",
    title: "生成视频",
    coverUrl: "https://example.com/a.mp4",
    tags: ["生成"],
    createdAt: "2026-08-29T00:00:00.000Z",
    updatedAt: "2026-08-29T00:00:00.000Z",
    data: { url: "https://example.com/a.mp4", width: 720, height: 1280, bytes: 1, mimeType: "video/mp4" },
};

describe("parseAssetRecord 视频尺寸", () => {
    test("宽高未知（0）放行，视频照常入库", () => {
        const parsed = parseAssetRecord({ ...completeVideo, data: { ...completeVideo.data, width: 0, height: 0 } });
        expect(parsed.kind).toBe("video");
        if (parsed.kind === "video") {
            expect(parsed.data.width).toBe(0);
            expect(parsed.data.height).toBe(0);
        }
    });

    test("负数与非法值仍然拒", () => {
        expect(() => parseAssetRecord({ ...completeVideo, data: { ...completeVideo.data, width: -1 } })).toThrow(/width/);
        expect(() => parseAssetRecord({ ...completeVideo, data: { ...completeVideo.data, height: Number.NaN } })).toThrow(/height/);
        expect(() => parseAssetRecord({ ...completeVideo, data: { ...completeVideo.data, width: "720" } })).toThrow(/width/);
    });

    test("图片不受影响：零尺寸仍然拒", () => {
        expect(() => parseAssetRecord({ ...completeImage, data: { ...completeImage.data, width: 0, height: 1 } })).toThrow(/width/);
    });
});

const completeEntity = {
    id: "entity-1",
    kind: "entity",
    title: "林晚",
    coverUrl: "https://example.com/linwan.png",
    tags: ["女主"],
    category: "character",
    createdAt: "2026-12-08T00:00:00.000Z",
    updatedAt: "2026-12-08T00:00:00.000Z",
    data: {
        version: 2,
        locked: true,
        lockedAt: "2026-12-08T01:00:00.000Z",
        definition: { role: "女主" },
        representations: [
            { id: "rep-1", role: "primary", url: "https://example.com/linwan.png", width: 1024, height: 1536 },
            { id: "rep-2", role: "side", storageKey: "resource:res-side" },
        ],
        voice: {
            voiceProfileId: "voice-1",
            voiceName: "清冷女声",
            sampleResourceId: "res-audio",
        },
    },
};

describe("parseAssetRecord 统一主体卡", () => {
    test("保留旧版最小主体卡", () => {
        const parsed = parseAssetRecord({
            ...completeEntity,
            data: { definition: { material: "黄铜" } },
            category: "prop",
        });
        expect(parsed.kind).toBe("entity");
        if (parsed.kind === "entity") {
            expect(parsed.data).toEqual({ definition: { material: "黄铜" } });
        }
    });

    test("保留代表图、音色和版本锁字段，并将 voiceProfileId 归一到 profileId", () => {
        const parsed = parseAssetRecord(completeEntity);
        expect(parsed.kind).toBe("entity");
        if (parsed.kind !== "entity") return;
        expect(parsed.data.version).toBe(2);
        expect(parsed.data.locked).toBe(true);
        expect(parsed.data.representations).toHaveLength(2);
        expect(parsed.data.representations?.[1]).toMatchObject({ id: "rep-2", role: "side", storageKey: "resource:res-side" });
        expect(parsed.data.voice).toMatchObject({ profileId: "voice-1", voiceName: "清冷女声", sampleResourceId: "res-audio" });
        expect(parsed.data.voice).not.toHaveProperty("voiceProfileId");
    });

    test("拒绝无定位信息的代表图与超过八张代表图", () => {
        expect(() => parseAssetRecord({
            ...completeEntity,
            data: { ...completeEntity.data, representations: [{ id: "bad", role: "primary" }] },
        })).toThrow(/缺少 url、storageKey 或 resourceId/);
        expect(() => parseAssetRecord({
            ...completeEntity,
            data: {
                ...completeEntity.data,
                representations: Array.from({ length: 9 }, (_, index) => ({ id: `rep-${index}`, role: "primary", url: `https://example.com/${index}.png` })),
            },
        })).toThrow(/最多保存 8 张/);
    });
});
