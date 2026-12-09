import { applyPlatformFeatureModels } from "@/lib/canvas/feature-models";
import { localWorkspaceConfig } from "@/lib/user-session";
import {
    commitModelConfig,
    hydrateModelConfig,
    rememberModelConfigAssistantModelBaseline,
} from "@/services/model-config-repository";
import { isLocalWorkspaceMode } from "@/services/workspace-mode";
import { normalizeConfigSnapshot, useConfigStore } from "@/stores/use-config-store";

/** Reload the durable model config without overwriting unsaved editor state. */
export async function hydrateLocalModelConfig() {
    const result = await hydrateModelConfig();
    const normalized = normalizeConfigSnapshot({ config: result.config }).config;
    const normalizedConfig = applyPlatformFeatureModels(isLocalWorkspaceMode() ? localWorkspaceConfig(normalized) : normalized);
    rememberModelConfigAssistantModelBaseline(normalizedConfig.assistantModel);
    useConfigStore.getState().replaceConfig(normalizedConfig);
    if (isLocalWorkspaceMode() && (result.health === "migrated" || result.health === "recovered")) {
        await commitModelConfig(normalizedConfig);
    }
}
