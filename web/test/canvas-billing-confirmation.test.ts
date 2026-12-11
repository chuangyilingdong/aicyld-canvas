import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";

import { aggregateCanvasBillingQuotes, confirmCanvasBillingQuote } from "@/components/canvas/canvas-billing-confirmation";
import { canvasPromptWarningKey, canvasPromptWarningSuggestion } from "@/lib/canvas/canvas-prompt-warning-actions";
import { createCanvasPageUiStore } from "@/stores/canvas/use-canvas-page-ui-store";
import { defaultConfig } from "@/stores/use-config-store";
import { CanvasNodeType, type CanvasNodeData } from "@/types/canvas";

function quote(overrides: Record<string, unknown> = {}) {
    return {
        enabled: true,
        points: 12,
        displayName: "测试模型",
        balance: 100,
        ...overrides,
    } as Parameters<typeof confirmCanvasBillingQuote>[1];
}

describe("confirmCanvasBillingQuote", () => {
    test("积分充足时允许确认生成", async () => {
        let config: any;
        const result = confirmCanvasBillingQuote({ confirm: (next: any) => { config = next; } } as any, quote());
        expect(config.okText).toBe("确认生成");
        expect(config.okButtonProps.disabled).toBe(false);
        config.onOk();
        expect(await result).toBe(true);
    });

    test("余额不足时禁用确认按钮", async () => {
        let config: any;
        const result = confirmCanvasBillingQuote({ confirm: (next: any) => { config = next; } } as any, quote({ points: 30, balance: 10 }));
        expect(config.title).toBe("积分不足");
        expect(config.okText).toBe("积分不足");
        expect(config.okButtonProps.disabled).toBe(true);
        config.onCancel();
        expect(await result).toBe(false);
    });

    test("计费关闭时直接放行", async () => {
        let called = false;
        const result = await confirmCanvasBillingQuote({ confirm: () => { called = true; } } as any, quote({ enabled: false, points: 0 }));
        expect(result).toBe(true);
        expect(called).toBe(false);
    });

    test("业务确认文案与积分信息合并展示", async () => {
        let config: any;
        const result = confirmCanvasBillingQuote(
            { confirm: (next: any) => { config = next; } } as any,
            quote(),
            { title: "确认生成分镜", description: "本次将替换现有分镜行。", okText: "确认生成" },
        );
        expect(config.title).toBe("确认生成分镜");
        expect(config.content).toBeTruthy();
        config.onOk();
        expect(await result).toBe(true);
    });

    test("提交前提示随报价进入费用确认弹窗但仍允许继续", async () => {
        let config: any;
        const result = confirmCanvasBillingQuote(
            { confirm: (next: any) => { config = next; } } as any,
            quote({ promptWarnings: [
                { nodeId: "video-1", code: "seedance20_timestamp_unstable", severity: "high", message: "Seedance 2.0 对整数秒时间戳不稳定", fixHint: "改为镜头1、镜头2" },
            ] }),
        );
        expect(config.title).toBe("确认生成并扣除积分");
        expect(config.okText).toBe("确认生成");
        expect(config.okButtonProps.disabled).toBe(false);
        const markup = renderToStaticMarkup(config.content);
        expect(markup).toContain("提交前提示");
        expect(markup).toContain("Seedance 2.0 对整数秒时间戳不稳定");
        expect(markup).toContain("改为镜头1、镜头2");
        config.onOk();
        expect(await result).toBe(true);
    });

    test("无计费但有预检提醒时仍展示提示并允许继续", async () => {
        let config: any;
        const result = confirmCanvasBillingQuote(
            { confirm: (next: any) => { config = next; } } as any,
            quote({ enabled: false, points: 0, promptWarnings: [{ code: "advisory", message: "建议调整提示词" }] }),
        );
        expect(config.title).toBe("提交前提示");
        expect(config.okText).toBe("仍然生成");
        expect(config.okButtonProps.disabled).toBe(false);
        config.onOk();
        expect(await result).toBe(true);
    });

    test("提交前提醒提供定位与可执行建议入口", () => {
        let config: any;
        const result = confirmCanvasBillingQuote(
            { confirm: (next: any) => { config = next; } } as any,
            quote({ promptWarnings: [{ nodeId: "video-1", code: "wan3_missing_no_bgm", message: "缺少无 BGM 约束", fixHint: "补充声音边界" }] }),
            {
                warningActionAvailability: () => ({ locate: true, apply: true }),
                onLocateWarning: () => {},
                onApplyWarning: () => true,
            },
        );
        const markup = renderToStaticMarkup(config.content);
        expect(markup).toContain("定位节点");
        expect(markup).toContain("应用建议");
        expect(markup).toContain('data-warning-action="locate"');
        expect(markup).toContain('data-warning-action="apply"');
        config.onCancel();
        expect(result).resolves.toBe(false);
    });

    test("助手提案按节点汇总积分并保留最低余额", () => {
        const aggregate = aggregateCanvasBillingQuotes([
            quote({ points: 6, balance: 20, modelKey: "model-a", estimatedCostCny: 0.4 }),
            quote({ points: 113, balance: 20, modelKey: "model-b", estimatedCostCny: 7.2 }),
            quote({ enabled: false, points: 0, balance: 20 }),
        ]);
        expect(aggregate.enabled).toBe(true);
        expect(aggregate.points).toBe(119);
        expect(aggregate.balance).toBe(20);
        expect(aggregate.estimatedCostCny).toBeCloseTo(7.6);
        expect(aggregate.breakdown?.billableTaskCount).toBe(2);
    });

    test("助手整批报价去重合并提交前提示", () => {
        const warning = { nodeId: "node-1", code: "same", message: "同一提醒" };
        const aggregate = aggregateCanvasBillingQuotes([
            quote({ promptWarnings: [warning] }),
            quote({ points: 6, promptWarnings: [warning, { nodeId: "node-2", code: "other", message: "另一条提醒" }] }),
        ]);
        expect(aggregate.promptWarnings).toHaveLength(2);
        expect(aggregate.promptWarnings?.map((item) => item.code)).toEqual(["same", "other"]);
    });
});

describe("canvas prompt warning actions", () => {
    const node: CanvasNodeData = {
        id: "video-1",
        type: CanvasNodeType.Video,
        title: "镜头 1",
        position: { x: 0, y: 0 },
        width: 320,
        height: 220,
        metadata: { model: "test-video", seconds: "20", prompt: "人物走进房间" },
    };

    test("applies deterministic model and prompt fixes", () => {
        expect(canvasPromptWarningSuggestion({ code: "video_duration_exceeded", message: "too long" }, node, defaultConfig)?.metadataPatch).toEqual({ seconds: "15" });
        expect(canvasPromptWarningSuggestion({ code: "video_duration_below_min", message: "too short" }, { ...node, metadata: { ...node.metadata, seconds: "0.5" } }, defaultConfig)?.metadataPatch).toEqual({ seconds: "1" });
        expect(canvasPromptWarningSuggestion({ code: "seed_audio_forbidden_voice_field", message: "voice" }, node, defaultConfig)?.metadataPatch).toEqual({ audioVoice: "" });
        expect(canvasPromptWarningSuggestion({ code: "seedream50_transparent_requires_alpha", message: "alpha" }, node, defaultConfig)?.metadataPatch).toEqual({ transparentBackground: "false" });
        const noBgm = canvasPromptWarningSuggestion({ code: "wan3_missing_no_bgm", message: "bgm" }, node, defaultConfig)?.metadataPatch;
        expect(noBgm?.prompt).toContain("无背景音乐（无BGM）");
        expect(noBgm?.composerContent).toBe(noBgm?.prompt);
        const breath = canvasPromptWarningSuggestion({ code: "seedance20_literal_breath_risk", message: "breath" }, { ...node, metadata: { ...node.metadata, prompt: "人物轻叹一口气后抬眼" } }, defaultConfig)?.metadataPatch;
        expect(breath?.prompt).toBe("人物肩线微沉，停顿半秒后抬眼");
        expect(canvasPromptWarningSuggestion({ code: "manual_review", message: "manual" }, node, defaultConfig)).toBeNull();
    });

    test("retains warnings by node until dismissed or replaced", () => {
        const store = createCanvasPageUiStore();
        const warning = { nodeId: "video-1", code: "wan3_missing_no_bgm", message: "缺少无 BGM 约束" };
        store.getState().recordPromptWarnings("video-1", [warning]);
        expect(store.getState().promptWarnings).toHaveLength(1);
        expect(store.getState().promptWarnings[0].key).toBe(canvasPromptWarningKey(warning));

        store.getState().recordPromptWarnings("video-2", [{ nodeId: "video-2", code: "manual", message: "另一条" }]);
        expect(store.getState().promptWarnings).toHaveLength(2);
        store.getState().recordPromptWarnings("video-1", []);
        expect(store.getState().promptWarnings.map((item) => item.nodeId)).toEqual(["video-2"]);

        const key = store.getState().promptWarnings[0].key;
        store.getState().dismissPromptWarning(key);
        expect(store.getState().promptWarnings).toHaveLength(0);
    });
});
