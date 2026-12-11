import type { CanvasVideoEditOperation } from "@/types/canvas";

export type CanvasVideoCreativeOperation = Extract<CanvasVideoEditOperation, "extend" | "inpaint" | "replace_element">;

export const canvasVideoGenerationOperations: CanvasVideoEditOperation[] = ["text_to_video", "image_to_video", "first_last_frame", "reference_to_video", "audio_to_video"];

export type CanvasVideoCreativeInput = {
    imageCount: number;
    videoCount: number;
    audioCount: number;
    characterCount: number;
};

export type CanvasVideoCreativeToolOption = {
    label: string;
    value: CanvasVideoCreativeOperation;
    prompt: string;
    title: string;
    input: CanvasVideoCreativeInput;
};

export const canvasVideoCreativeToolOptions: CanvasVideoCreativeToolOption[] = [
    {
        value: "extend",
        label: "视频续写",
        title: "视频续写",
        prompt: "基于 @视频1 自然顺延后续动作、镜头运动与环境氛围，保持人物与画风一致",
        input: { imageCount: 0, videoCount: 1, audioCount: 0, characterCount: 0 },
    },
    {
        value: "inpaint",
        label: "视频局部修改",
        title: "视频局部修改",
        prompt: "基于 @视频1 进行画面修改：保持原有构图与节奏，将主体调整为 ",
        input: { imageCount: 0, videoCount: 1, audioCount: 0, characterCount: 0 },
    },
    {
        value: "replace_element",
        label: "元素替换",
        title: "视频元素替换",
        prompt: "基于 @视频1 替换画面中的目标元素：保持原视频的构图、动作、镜头和节奏不变，使用 @图片1 中的元素替换 ",
        input: { imageCount: 1, videoCount: 1, audioCount: 0, characterCount: 0 },
    },
];

export function isCanvasVideoCreativeOperation(operation?: string): operation is CanvasVideoCreativeOperation {
    return operation === "extend" || operation === "inpaint" || operation === "replace_element";
}

export function canvasVideoCreativeTool(operation?: string) {
    return canvasVideoCreativeToolOptions.find((item) => item.value === operation);
}

export function canvasVideoGenerationOperation(operation?: string): CanvasVideoEditOperation | undefined {
    if (!operation || isCanvasVideoCreativeOperation(operation)) return undefined;
    return operation as CanvasVideoEditOperation;
}

export function canvasVideoCreativeInputSummary(tool: CanvasVideoCreativeToolOption) {
    return { textCount: 1, ...tool.input };
}
