import { Component, type ErrorInfo, type ReactNode } from "react";
import { Button } from "antd";
import { AlertTriangle } from "lucide-react";
import type { CanvasTheme } from "@/lib/canvas-theme";
import { recordDiagnosticEvent } from "@/services/diagnostics/client-diagnostics";

type Props = {
    nodeId: string;
    nodeLabel: string;
    theme: CanvasTheme;
    children: ReactNode;
};

type State = { failed: boolean; error?: Error };

/** Keeps one canvas node failure from unmounting the whole canvas route. */
export class CanvasNodeErrorBoundary extends Component<Props, State> {
    state: State = { failed: false };

    static getDerivedStateFromError(error: Error): State {
        return { failed: true, error };
    }

    componentDidCatch(error: Error, info: ErrorInfo) {
        recordDiagnosticEvent({
            level: "error",
            category: "runtime",
            code: "canvas_node_render_failed",
            message: `${this.props.nodeLabel}渲染失败`,
            nodeId: this.props.nodeId,
            stack: `${error.stack || error.message}\n${info.componentStack || ""}`,
        });
    }

    private retry = () => this.setState({ failed: false, error: undefined });

    private copyDiagnostics = () => {
        const text = [`节点：${this.props.nodeId}`, `类型：${this.props.nodeLabel}`, `错误：${this.state.error?.message || "未知渲染错误"}`, this.state.error?.stack || ""].filter(Boolean).join("\n");
        void navigator.clipboard?.writeText(text).catch(() => undefined);
    };

    render() {
        if (!this.state.failed) return this.props.children;
        const { theme } = this.props;
        return (
            <div className="flex h-full w-full min-h-0 flex-col items-center justify-center gap-3 p-4 text-center" style={{ background: theme.node.fill, color: theme.node.text }} role="alert">
                <AlertTriangle className="size-6" style={{ color: theme.accent.danger }} />
                <div className="space-y-1">
                    <div className="font-medium">该节点渲染失败</div>
                    <div className="text-[var(--fs-tiny)]" style={{ color: theme.node.muted }}>
                        其他画布内容仍可继续使用。请重试节点；若持续失败，可复制诊断信息。
                    </div>
                </div>
                <div className="flex flex-wrap items-center justify-center gap-2">
                    <Button size="small" type="primary" onClick={this.retry}>
                        重新加载节点
                    </Button>
                    <Button size="small" onClick={this.copyDiagnostics}>
                        复制诊断信息
                    </Button>
                </div>
            </div>
        );
    }
}
