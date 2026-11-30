import { http } from "@/services/api/request";

export type AssistantMandateKind = "image" | "video" | "audio" | "media_review" | "media_transcribe" | "media_upscale" | "media_erase";

export type AssistantProductionMandate = {
    id: string;
    canvasId: string;
    sessionId: string;
    budgetPoints: number;
    reservedPoints: number;
    spentPoints: number;
    remainingPoints: number;
    allowedKinds: AssistantMandateKind[];
    status: "active" | "exhausted" | "revoked" | "expired";
    approvedBy: string;
    expiresAt?: string;
    createdAt: string;
    updatedAt: string;
};

export async function getActiveAssistantMandate(canvasId: string, sessionId?: string | null) {
    const result = await http.get<{ mandate?: AssistantProductionMandate }>("/assistant/mandates/active", {
        params: { canvasId, sessionId: sessionId || undefined },
    });
    return result.mandate || null;
}

export async function createAssistantMandate(input: {
    canvasId: string;
    sessionId?: string | null;
    budgetPoints: number;
    allowedKinds: AssistantMandateKind[];
    expiresAt?: string;
}) {
    const result = await http.post<{ mandate: AssistantProductionMandate }>("/assistant/mandates", input);
    return result.mandate;
}

export async function revokeAssistantMandate(id: string) {
    const result = await http.post<{ mandate: AssistantProductionMandate }>(`/assistant/mandates/${encodeURIComponent(id)}/revoke`, {});
    return result.mandate;
}
