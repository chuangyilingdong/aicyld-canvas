import { useEffect, useLayoutEffect, useRef, type ReactNode } from "react";
import { useLocation } from "react-router";
import { ConfigProvider } from "antd";

import { AppWorkspaceShell } from "@/components/layout/app-top-nav";
import { FirstCreationGuide } from "@/components/onboarding/first-creation-guide";
import { WorkspaceOperationProgress } from "@/components/layout/workspace-operation-progress";
import { resolveActiveCanvasId, useWorkspaceMultiProjectStore } from "@/stores/use-workspace-multi-project-store";
import { cn } from "@/lib/utils";
import { isSpatialWorkbenchPath } from "@/lib/workspace-routes";
import { getWorkspaceAntThemeConfig } from "@/lib/app-theme";
import { useWorkspaceButtonFeedback } from "@/hooks/use-workspace-button-feedback";
import "@/styles/workspace-product.css";
import "@/styles/project-library-ui.css";

const workspaceTheme = getWorkspaceAntThemeConfig();

export default function UserLayout({ children }: { children: ReactNode }) {
    const { pathname } = useLocation();
    const spatialWorkbench = isSpatialWorkbenchPath(pathname);
    const productWorkspace = !/^\/canvas\/[^/]+(?:\/|$)/.test(pathname);
    useWorkspaceButtonFeedback(productWorkspace);

    const locationRef = useRef({ pathname });
    locationRef.current = { pathname };

    useEffect(() => {
        const currentCanvasId = resolveActiveCanvasId(pathname, "");
        if (currentCanvasId) useWorkspaceMultiProjectStore.getState().markCanvasVisited(currentCanvasId);
    }, [pathname]);

    useEffect(() => {
        let cancelled = false;
        let inFlight = false;
        let timer = 0;
        let controller: AbortController | null = null;
        const scheduleNext = () => {
            if (cancelled) return;
            window.clearTimeout(timer);
            const state = useWorkspaceMultiProjectStore.getState();
            const hasActive = state.pendingApprovals.length > 0 || Object.values(state.sessionsByCanvas).some((session) => session.busy) || Object.values(state.activeTasksByCanvas).some((tasks) => tasks.totalCount > 0);
            timer = window.setTimeout(() => void poll(), hasActive ? 3000 : 10000);
        };
        const poll = async () => {
            if (cancelled || inFlight) return;
            window.clearTimeout(timer);
            inFlight = true;
            controller = new AbortController();
            try {
                if (!document.hidden) {
                    await useWorkspaceMultiProjectStore.getState().refreshSummary({
                        activeCanvasId: resolveActiveCanvasId(locationRef.current.pathname, ""),
                        signal: controller.signal,
                    });
                }
            } finally {
                inFlight = false;
                controller = null;
                scheduleNext();
            }
        };
        void poll();
        const resume = () => {
            if (document.hidden || inFlight) return;
            window.clearTimeout(timer);
            void poll();
        };
        document.addEventListener("visibilitychange", resume);
        return () => {
            cancelled = true;
            window.clearTimeout(timer);
            controller?.abort();
            document.removeEventListener("visibilitychange", resume);
        };
    }, []);

    useLayoutEffect(() => {
        // Ant Design 浮层挂载在 body，必须用路由级标记隔离用户工作台与画布编辑器、运营后台。
        document.body.classList.add("app-user-overlays");
        document.body.classList.toggle("app-spatial-overlays", spatialWorkbench);
        document.body.classList.toggle("app-product-overlays", productWorkspace);
        return () => {
            document.body.classList.remove("app-user-overlays");
            document.body.classList.remove("app-spatial-overlays");
            document.body.classList.remove("app-product-overlays");
        };
    }, [spatialWorkbench, productWorkspace]);

    return (
        <ConfigProvider theme={productWorkspace ? workspaceTheme : undefined}>
            <div className={cn("app-user-workspace h-dvh overflow-hidden text-foreground", spatialWorkbench && "app-spatial-workspace", productWorkspace && "app-product-workspace", pathname === "/" && "app-home-route")}>
                <AppWorkspaceShell>{children}</AppWorkspaceShell>
                <FirstCreationGuide />
                <WorkspaceOperationProgress />
            </div>
        </ConfigProvider>
    );
}
