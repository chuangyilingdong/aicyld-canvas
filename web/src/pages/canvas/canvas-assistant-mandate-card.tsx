import { App, Button, Checkbox, InputNumber, Popover } from "antd";
import { Coins, ShieldCheck, XCircle } from "lucide-react";
import { useEffect, useMemo, useState } from "react";

import {
    createAssistantMandate,
    getActiveAssistantMandate,
    revokeAssistantMandate,
    type AssistantMandateKind,
    type AssistantProductionMandate,
} from "@/services/api/assistant-mandates";

const KIND_OPTIONS: Array<{ value: AssistantMandateKind; label: string }> = [
    { value: "image", label: "图片" },
    { value: "video", label: "视频" },
    { value: "audio", label: "音频" },
    { value: "media_review", label: "审片" },
    { value: "media_transcribe", label: "转写" },
    { value: "media_upscale", label: "超分" },
    { value: "media_erase", label: "智能擦除" },
];

export function CanvasAssistantMandateCard({ canvasId, sessionId, readOnly }: { canvasId: string; sessionId?: string | null; readOnly: boolean }) {
    const { message } = App.useApp();
    const [mandate, setMandate] = useState<AssistantProductionMandate | null>(null);
    const [loading, setLoading] = useState(false);
    const [saving, setSaving] = useState(false);
    const [open, setOpen] = useState(false);
    const [budgetPoints, setBudgetPoints] = useState(200);
    const [kinds, setKinds] = useState<AssistantMandateKind[]>(["image", "video", "audio", "media_upscale", "media_erase", "media_transcribe", "media_review"]);

    const load = async () => {
        if (!canvasId) return;
        setLoading(true);
        try {
            setMandate(await getActiveAssistantMandate(canvasId, sessionId));
        } catch {
            setMandate(null);
        } finally {
            setLoading(false);
        }
    };

    useEffect(() => {
        void load();
        const timer = window.setInterval(() => { void load(); }, 5000);
        return () => window.clearInterval(timer);
    }, [canvasId, sessionId]);

    const progress = useMemo(() => {
        if (!mandate || mandate.budgetPoints <= 0) return 0;
        return Math.min(100, Math.max(0, ((mandate.spentPoints + mandate.reservedPoints) / mandate.budgetPoints) * 100));
    }, [mandate]);

    const create = async () => {
        if (readOnly || budgetPoints <= 0 || kinds.length === 0) return;
        setSaving(true);
        try {
            const created = await createAssistantMandate({ canvasId, sessionId, budgetPoints, allowedKinds: kinds });
            setMandate(created);
            setOpen(false);
            message.success("本片预算包已开启，助手可在额度内连续制作");
        } catch (error) {
            message.error(error instanceof Error ? error.message : "预算包创建失败");
        } finally {
            setSaving(false);
        }
    };

    const revoke = async () => {
        if (!mandate) return;
        setSaving(true);
        try {
            await revokeAssistantMandate(mandate.id);
            setMandate(null);
            message.success("本片预算包已撤销");
        } catch (error) {
            message.error(error instanceof Error ? error.message : "预算包撤销失败");
        } finally {
            setSaving(false);
        }
    };

    const editor = <div className="w-[320px] space-y-3" data-canvas-no-zoom>
        <div>
            <strong className="block text-sm">本片预算上限</strong>
            <span className="text-xs text-muted-foreground">使用与主站一致的积分，不再另建人民币账本。</span>
        </div>
        <InputNumber min={1} max={1000000} value={budgetPoints} onChange={value => setBudgetPoints(Number(value || 0))} addonAfter="积分" className="w-full" />
        <Checkbox.Group value={kinds} onChange={values => setKinds(values as AssistantMandateKind[])}>
            <div className="grid grid-cols-2 gap-1">
                {KIND_OPTIONS.map(item => <Checkbox key={item.value} value={item.value}>{item.label}</Checkbox>)}
            </div>
        </Checkbox.Group>
        <div className="flex justify-end gap-2">
            <Button size="small" onClick={() => setOpen(false)}>取消</Button>
            <Button size="small" type="primary" loading={saving} onClick={() => void create()}>开启预算包</Button>
        </div>
    </div>;

    if (loading) return <div className="canvas-assistant-meta px-3 py-2">正在读取制作预算…</div>;
    if (mandate) {
        return <div className="canvas-assistant-card mx-3 my-2" aria-label="本片制作预算">
            <div className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-1 text-xs font-medium"><ShieldCheck size={14} /> 本片预算包</span>
                <Button type="text" size="small" danger icon={<XCircle size={14} />} loading={saving} onClick={() => void revoke()}>撤销</Button>
            </div>
            <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-muted"><div className="h-full bg-primary" style={{ width: `${progress}%` }} /></div>
            <p className="canvas-assistant-meta mt-1">{mandate.remainingPoints} / {mandate.budgetPoints} 积分可用 · 已用 {mandate.spentPoints} · 预留 {mandate.reservedPoints}</p>
        </div>;
    }
    return <div className="canvas-assistant-card mx-3 my-2" aria-label="设置本片制作预算">
        <span className="flex items-center gap-1 text-xs font-medium"><Coins size={14} /> 未设置本片预算包</span>
        <p className="canvas-assistant-meta mt-1">开启后，助手可在明确积分上限内连续完成多镜头制作；超出、撤销或过期会立即停止。</p>
        <Popover content={editor} trigger="click" open={open} onOpenChange={setOpen} placement="bottomRight">
            <Button size="small" disabled={readOnly}>设置预算</Button>
        </Popover>
    </div>;
}
