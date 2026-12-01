import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { friendlyModelDisplayName } from "../src/lib/model-display-names";

function source(path: string) {
    return readFileSync(new URL(`../src/${path}`, import.meta.url), "utf8");
}

describe("smart film production UI regressions", () => {
    test("maps internal production model ids to user-facing names", () => {
        expect(friendlyModelDisplayName("deepseek/deepseek-v4.1-flash")).toBe("DeepSeek V4.1 Flash");
        expect(friendlyModelDisplayName("seedance2.5")).toBe("Seedance 2.5");
        expect(friendlyModelDisplayName("aicyld-runninghub:rh-wan-3-t2v")).toBe("万相 3.0");
        expect(friendlyModelDisplayName("rh-wan-3-t2v")).toBe("万相 3.0");
    });

    test("removes creation-only panels after scripts have been generated", () => {
        const detail = source("pages/smart-film/batch-detail.tsx");
        const config = source("pages/smart-film/smart-film-batch-production-config.tsx");
        expect(detail).toContain("{!batch.scripts.length ? <section className=\"smart-film-batch-summary\">");
        expect(config).toContain("{!batch.scripts.length ? <section className=\"smart-film-production-config smart-film-skill-edit\">");
        expect(config).toContain("视频模型（必填）");
        expect(detail).toContain("Boolean(resolvedProductionVideoModel)");
    });

    test("waits for every storyboard image before generating the whole-film prompt", () => {
        const hook = source("pages/projects/detail/use-smart-film-whole-film.ts");
        const board = source("pages/projects/detail/smart-film-production-board.tsx");
        expect(hook).toContain("readyStoryboardCount !== shots.length");
        expect(hook).toContain("请先生成全部分镜图，再生成整片视频");
        expect(hook).toContain("resolveCompatibleModel(effectiveConfig, smartFilmModel, modelRequirements)");
        expect(board).toContain("const storyboardReady = shots.length > 0 && readyCount === shots.length");
        expect(board).toContain("等待全部分镜图生成");
        expect(board).toContain("生成分镜图");
        expect(board).toContain("disabled={busy || !allReady}");
    });
});