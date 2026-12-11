import { getAgentHostStatus, type AgentHostStatus } from "@/services/api/agent-assistant";
import { assistantStatusNotice } from "./canvas-assistant-copy";

/** 单次状态心跳失败不等于宿主已经不可用；连续失败后再向用户降级。 */
export function agentHostStatusAfterRefreshFailure(current: AgentHostStatus | null | undefined, consecutiveFailures: number): AgentHostStatus {
    if (current?.available && consecutiveFailures < 2) return current;
    return { available: false, reason: "host_unreachable" };
}

/** Only wait before dispatch. Never replay a chat whose outcome might already include writes. */
export async function waitForAssistant(signal: AbortSignal, readStatus = getAgentHostStatus, attempts = 20): Promise<AgentHostStatus> {
    for (let attempt = 0; attempt < attempts; attempt++) {
        signal.throwIfAborted();
        const status = await readStatus();
        signal.throwIfAborted();
        if (status.available) return status;
        if (status.reason !== "host_starting") throw new Error(assistantStatusNotice(status.reason).text);
        await new Promise<void>((resolve, reject) => {
            const abort = () => { clearTimeout(timer); reject(new DOMException("Stopped", "AbortError")); };
            const timer = setTimeout(() => { signal.removeEventListener("abort", abort); resolve(); }, 500);
            signal.addEventListener("abort", abort, { once: true });
        });
    }
    throw new Error("连接暂时未就绪，你的消息还在，请稍后重试");
}
