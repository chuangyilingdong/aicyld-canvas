import { ApiError } from "./request";

/**
 * Retry one UI-session request after a 403 by issuing a fresh short-lived token.
 * Backend restarts intentionally invalidate the previous UI session; a page that
 * is already open must recover without a full refresh or losing unsaved input.
 */
export async function retryAgentUiSessionRequest<T>(
    getToken: () => Promise<string>,
    resetToken: (token: string) => void,
    run: (token: string) => Promise<T>,
): Promise<T> {
    const token = await getToken();
    try {
        return await run(token);
    } catch (error) {
        if (!(error instanceof ApiError) || error.status !== 403) throw error;
        resetToken(token);
        return run(await getToken());
    }
}