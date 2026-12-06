import { describe, expect, it, mock } from "bun:test";
import { ApiError } from "@/services/api/request";
import { retryAgentUiSessionRequest } from "@/services/api/agent-ui-session-retry";

describe("agent UI session recovery", () => {
    it("reissues one token after a 403 and retries the exact request", async () => {
        let issued = 0;
        const reset = mock(() => {});
        const run = mock(async (token: string) => {
            if (token === "expired") throw new ApiError("forbidden", { status: 403, reason: "forbidden" });
            return token;
        });

        const result = await retryAgentUiSessionRequest(
            async () => (++issued === 1 ? "expired" : "fresh"),
            reset,
            run,
        );

        expect(result).toBe("fresh");
        expect(issued).toBe(2);
        expect(reset).toHaveBeenCalledWith("expired");
        expect(run.mock.calls).toEqual([["expired"], ["fresh"]]);
    });

    it("does not retry unrelated failures", async () => {
        let issued = 0;
        let resetCount = 0;
        await expect(retryAgentUiSessionRequest(
            async () => { issued++; return "same"; },
            () => { resetCount++; },
            async () => { throw new ApiError("busy", { status: 409, reason: "session_busy" }); },
        )).rejects.toMatchObject({ status: 409 });
        expect(issued).toBe(1);
        expect(resetCount).toBe(0);
    });

    it("surfaces the second 403 when the refreshed session also fails", async () => {
        let issued = 0;
        let resetCount = 0;
        await expect(retryAgentUiSessionRequest(
            async () => (issued++ === 1 ? "expired" : "fresh"),
            () => { resetCount++; },
            async () => { throw new ApiError("forbidden", { status: 403, reason: "forbidden" }); },
        )).rejects.toMatchObject({ status: 403 });
        expect(issued).toBe(2);
        expect(resetCount).toBe(1);
    });
});