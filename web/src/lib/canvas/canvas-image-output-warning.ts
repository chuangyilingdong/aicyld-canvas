import { nodeSizeFromRatio } from "@/lib/canvas/canvas-node-size";

const RATIO_TOLERANCE = 0.03;

export function requestedImageSizeFromTaskInput(inputJson: string | undefined) {
    if (!inputJson) return "";
    try {
        const input = JSON.parse(inputJson) as {
            metadata?: { requestedImageSize?: unknown };
            imageParameters?: { size?: unknown };
            config?: { size?: unknown };
        };
        return String(input.metadata?.requestedImageSize || input.imageParameters?.size || input.config?.size || "").trim();
    } catch {
        return "";
    }
}

export function imageOutputRatioWarning(
    requestedSize: string | undefined,
    width: number | undefined,
    height: number | undefined,
) {
    const actualWidth = Number(width);
    const actualHeight = Number(height);
    if (!(actualWidth > 0) || !(actualHeight > 0)) return undefined;
    const requested = nodeSizeFromRatio(String(requestedSize || ""), 1000, 1000);
    if (!requested) return undefined;

    const requestedRatio = requested.width / requested.height;
    const actualRatio = actualWidth / actualHeight;
    const relativeDifference = Math.abs(requestedRatio - actualRatio) / Math.max(requestedRatio, actualRatio);
    if (relativeDifference <= RATIO_TOLERANCE) return undefined;

    return `请求画幅 ${requestedSize}，实际输出 ${Math.round(actualWidth)}×${Math.round(actualHeight)}。模型未按所选比例生成；已保留原始构图，未自动裁切。`;
}
