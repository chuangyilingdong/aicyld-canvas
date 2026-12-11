import { CanvasNodeType, type CanvasNodeData } from "@/types/canvas";
import { buildCanvasNodeOutlineGroups } from "@/lib/canvas/canvas-node-outline";

function node(id: string, type: CanvasNodeType, title: string, x = 0, y = 0, patch: Partial<CanvasNodeData> = {}): CanvasNodeData {
    return { id, type, title, position: { x, y }, width: 320, height: 180, metadata: { status: "success" }, ...patch };
}

describe("canvas node outline", () => {
    test("orders frames by reading position and keeps batch children on their root", () => {
        const batchRoot = node("root", CanvasNodeType.Image, "批图", 0, 0, { metadata: { batchChildIds: ["child"] } });
        const child = node("child", CanvasNodeType.Image, "批图 2", 400, 0, { metadata: { batchRootId: "root" } });
        const loose = node("loose", CanvasNodeType.Script, "剧本", 0, 400);
        const frame = node("frame", CanvasNodeType.Frame, "第一幕", 0, 0);
        const inside = node("inside", CanvasNodeType.Video, "镜头 1", 20, 80, { parentId: "frame" });
        const groups = buildCanvasNodeOutlineGroups([child, loose, inside, frame, batchRoot], { mode: "group" });
        expect(groups.map((group) => group.label)).toEqual(["第一幕", "画布散落节点"]);
        expect(groups[0]!.items[0]!.node.id).toBe("inside");
        expect(groups[1]!.items.find((item) => item.node.id === "root")?.batchChildren.map((item) => item.id)).toEqual(["child"]);
        expect(groups[1]!.items.some((item) => item.node.id === "child")).toBe(false);
    });

    test("reads chapter, shot and prompt fields in search", () => {
        const video = node("video", CanvasNodeType.Video, "成片", 0, 0, { metadata: { chapterTitle: "第一幕", shotIndex: 2, prompt: "雨夜追逐" } });
        const audio = node("audio", CanvasNodeType.Audio, "音轨", 0, 200);
        expect(buildCanvasNodeOutlineGroups([video, audio], { mode: "group", query: "第一幕" })[0]!.items.map((item) => item.node.id)).toEqual(["video"]);
        expect(buildCanvasNodeOutlineGroups([video, audio], { mode: "type", query: "音轨" })[0]!.items.map((item) => item.node.id)).toEqual(["audio"]);
    });

    test("empty queries return an empty result that is safe for the panel", () => {
        expect(buildCanvasNodeOutlineGroups([], { mode: "group" })).toEqual([]);
    });
});
