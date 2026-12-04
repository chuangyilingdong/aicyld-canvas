import { expect, test } from "bun:test";
import { ApiError } from "@/services/api/request";
import { GenerationSubmissionUnknownError, submitGenerationCommand } from "@/services/api/generation-submission";
import { supportDiagnosticIdentity } from "@/lib/support-diagnostics";

test("submission uncertainty keeps the operation identity for diagnostics", async () => {
    let error: unknown;
    try {
        await submitGenerationCommand(
            { prompt: "fixture" },
            "canvas:tWVltxtie5J1WYWvlccsm",
            async () => { throw new ApiError("gateway timeout", { status: 504 }); },
            async () => { throw new ApiError("receipt unavailable", { status: 503 }); },
        );
    } catch (caught) {
        error = caught;
    }
    expect(error).toBeInstanceOf(GenerationSubmissionUnknownError);
    expect((error as GenerationSubmissionUnknownError).operationId).toBe("canvas:tWVltxtie5J1WYWvlccsm");
    const identity = supportDiagnosticIdentity({
        clientOperationId: (error as GenerationSubmissionUnknownError).operationId,
        canvasId: "YcyhRwzxPQ6cB186hVkQY",
        nodeId: "video-1796364557746-0-2p30r",
    });
    expect(identity).toContain("操作 ID：canvas:tWVltxtie5J1WYWvlccsm");
    expect(identity).not.toContain("关联证据未记录：操作 ID");
});
