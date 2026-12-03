import { describe, expect, test } from "bun:test";

import type { GenerationFailureMetadata } from "../src/lib/generation-error";
import { canvasGenerationFailureMessage } from "../src/pages/canvas/canvas-generation-failure";
import { canvasConflictSupersededByAcceptedRevision } from "../src/services/canvas-revision-conflict";

describe("canvas save terminal regression", () => {
    test("an accepted revision supersedes stale external candidates at or below it", () => {
        expect(canvasConflictSupersededByAcceptedRevision({ remoteRevision: 31 }, 31)).toBe(true);
        expect(canvasConflictSupersededByAcceptedRevision({ remoteRevision: 31 }, 32)).toBe(true);
        expect(canvasConflictSupersededByAcceptedRevision({ remoteRevision: 33 }, 32)).toBe(false);
        expect(canvasConflictSupersededByAcceptedRevision(undefined, 32)).toBe(false);
    });

    test("the real task failure reason is not replaced by a stale save warning", () => {
        const representativeFailure = {
            errorDetails: "生成结果未通过内容安全审核。请调整提示词或参考素材后重新生成。",
            generationErrorCode: "moderation_output",
            generationErrorSummary: "生成结果未通过内容安全审核。",
        } as GenerationFailureMetadata;

        const message = canvasGenerationFailureMessage({
            representativeFailure,
            saveFailureMessage: "画布保存已暂停，本次未开始生成。",
            hasSuccess: false,
        });

        expect(message).toContain("内容安全审核");
        expect(message).not.toContain("画布保存已暂停");
    });

    test("a save warning remains available when there is no task failure to show", () => {
        expect(canvasGenerationFailureMessage({
            saveFailureMessage: "画布保存已暂停，本次未开始生成。",
            hasSuccess: false,
        })).toContain("画布保存已暂停");
    });
});