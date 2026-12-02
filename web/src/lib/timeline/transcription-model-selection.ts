export type TranscriptionModelOption = {
    value: string;
    label: string;
};

/** 云端目录刷新后保留用户选择；未选择时默认第一条可用模型。 */
export function resolveTranscriptionModelSelection(input: {
    currentModel: string;
    userSelected: boolean;
    models: ReadonlyArray<TranscriptionModelOption>;
    explicitRefresh?: boolean;
}): { model: string; status: string } {
    if (input.models.some((item) => item.value === input.currentModel)) {
        return { model: input.currentModel, status: "" };
    }
    if (input.userSelected && input.currentModel) {
        return { model: input.models[0]?.value || "", status: input.models.length ? "原转写模型已不可用，已切换到可用模型" : "当前连接没有可用的云端转写模型" };
    }
    if (input.models.length) return { model: input.models[0].value, status: "" };
    return { model: "", status: input.explicitRefresh ? "当前连接没有可用的云端转写模型" : "" };
}
