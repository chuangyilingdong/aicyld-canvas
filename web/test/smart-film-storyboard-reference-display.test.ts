import { describe, expect, test } from "bun:test";
import { storyboardReferenceAssetIds } from "../src/pages/projects/detail/smart-film-storyboard-prompt";

describe("分镜参考图展示", () => {
    test("图片提示词丢失绑定标记时，沿用同一镜头视频提示词中的真实资产绑定", () => {
        const imagePrompt = "图片1=苏悦。9:16 竖屏，苏悦绕着车缓步转圈。";
        const videoPrompt = "镜头环绕，@[asset:character-su-yue] 苏悦从车头左侧绕向侧面。";
        expect(storyboardReferenceAssetIds(imagePrompt, videoPrompt)).toEqual(["character-su-yue"]);
        expect(storyboardReferenceAssetIds("图片1=陈木阳", "")).toEqual([]);
    });
});