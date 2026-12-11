import { describe, expect, test } from "bun:test";
import { ApiError } from "@/services/api/request";
import { GenerationSubmissionUnknownError } from "@/services/api/generation-submission";
import { canvasGenerationFailureMetadata } from "@/pages/canvas/canvas-generation-failure";

describe("canvas submission uncertainty metadata", () => {
    test("keeps the operation guard and diagnostic identity after a lost admission response", () => {
        const unknown = new GenerationSubmissionUnknownError("canvas:tWVltxtie5J1WYWvlccsm", new ApiError("gateway timeout", { status: 504 }));
        const metadata = canvasGenerationFailureMetadata(unknown, { prompt: "fixture", mode: "video" });
        expect(metadata.generationErrorCode).toBe("submission_uncertain");
        expect(metadata.taskClientOperationId).toBe("canvas:tWVltxtie5J1WYWvlccsm");
        expect(metadata.taskOutcome).toEqual({ phase: "retrievable", regenerate: "blocked", reason: "submission_unknown" });
    });
});
