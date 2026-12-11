import { expect, test } from "bun:test";
import { buildAssetMentionReferences, referencedAssetIdsInPrompt } from "../src/lib/canvas/canvas-resource-references";
import { formatAssistantMentionText } from "../src/pages/canvas/canvas-assistant-copy";
import type { EntityAsset } from "../src/stores/use-asset-store";

test("library mentions grant exact IDs without requiring a canvas node", () => {
    expect(referencedAssetIdsInPrompt("参考 @[asset:library-only]，再看 @[asset:second] 和 @[asset:library-only]"))
        .toEqual(["library-only", "second"]);
});

test("labels, node mentions and incomplete tokens cannot grant library access", () => {
    expect(referencedAssetIdsInPrompt("@图片1 @图片10 @[node:library-only] @[asset:] @[asset:unfinished"))
        .toEqual([]);
});

test("subject cards become character asset references and render readable user labels", () => {
    const entity: EntityAsset = {
        id: "entity-dudu",
        kind: "entity",
        title: "嘟嘟",
        category: "character",
        coverUrl: "/api/resources/res-dudu/file",
        tags: ["主角"],
        createdAt: "",
        updatedAt: "",
        data: { version: 1, definition: { appearance: "短发少女" } },
    };
    const [reference] = buildAssetMentionReferences([entity]);
    expect(reference.kind).toBe("character");
    expect(reference.assetId).toBe("entity-dudu");
    expect(referencedAssetIdsInPrompt("用 @[asset:entity-dudu] 做试样")).toEqual(["entity-dudu"]);
    expect(formatAssistantMentionText("用 @[asset:entity-dudu] 做试样", { references: [reference], assets: [entity] }))
        .toBe("用 @嘟嘟 做试样");
});
