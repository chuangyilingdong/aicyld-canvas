import { withAgentUiSessionRetry } from "@/services/api/agent-assistant";
import { http } from "@/services/api/request";

export type AssistantSettings = {
    /** 打开后，助手运行技能里的脚本前不再弹出确认卡片。 */
    skillScriptAutoRun: boolean;
};

// 助手设置与助手入口共用同一套界面会话身份，避免只凭工作区所有者就能写入。


export async function getAssistantSettings() {
    return withAgentUiSessionRetry((sessionConfig) => http.get<AssistantSettings>("/assistant/settings", sessionConfig));
}

export async function updateAssistantSettings(input: AssistantSettings) {
    return withAgentUiSessionRetry((sessionConfig) => http.patch<AssistantSettings>("/assistant/settings", input, sessionConfig));
}
