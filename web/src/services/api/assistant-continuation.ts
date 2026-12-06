import { http } from "./request";
import { withAgentUiSessionRetry, type AssistantGenerationProposal, type AssistantPermissionMode } from "./agent-assistant";

export type AssistantContinuation = { id: string; canvasId: string; sessionId: string; proposalId: string; sourceTurnId: string; requestId: string; turnId: string; message: string; permissionMode: AssistantPermissionMode; state: "waiting" | "claimed" | "running" | "done" | "cancelled"; taskIds: string[]; nodeIds: string[] };
export type AssistantSubmissionManifest = { sourceNodeId: string; submissions: { operationId: string; outputNodeIds: string[] }[] };

export async function armAssistantContinuation(canvasId: string, sessionId: string, sourceTurnId: string, proposal: AssistantGenerationProposal) {
    return withAgentUiSessionRetry((sessionConfig) => http.post<AssistantContinuation>("/assistant/continuations", { canvasId, sessionId, sourceTurnId, proposalId: proposal.proposalId, kind: proposal.kind, nodeIds: proposal.nodeIds }, sessionConfig));
}
export async function registerAssistantSubmission(id: string, manifest: AssistantSubmissionManifest) {
    return withAgentUiSessionRetry((sessionConfig) => http.post(`/assistant/continuations/${encodeURIComponent(id)}/manifest`, manifest, sessionConfig));
}
export async function listAssistantContinuations(canvasId: string, sessionId: string) {
    return withAgentUiSessionRetry((sessionConfig) => http.get<AssistantContinuation[]>("/assistant/continuations", { ...sessionConfig, params: { canvasId, sessionId } }));
}
export async function cancelAssistantContinuations(canvasId: string, sessionId: string) {
    return withAgentUiSessionRetry((sessionConfig) => http.post("/assistant/continuations/cancel", { canvasId, sessionId }, sessionConfig));
}
