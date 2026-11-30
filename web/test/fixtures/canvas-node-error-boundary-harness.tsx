import { useState } from "react";
import { createRoot } from "react-dom/client";
import { CanvasNodeErrorBoundary } from "../../src/components/canvas/canvas-node-error-boundary";
import { canvasThemes } from "../../src/lib/canvas-theme";

function FlakyNode({ fail }: { fail: boolean }) {
    if (fail) throw new Error("simulated upscale node failure");
    return <div>正常节点</div>;
}

function Harness() {
    const [fail, setFail] = useState(false);
    return (
        <div>
            <div id="sibling">画布其他节点</div>
            <button type="button" onClick={() => setFail(true)}>
                触发节点错误
            </button>
            <button type="button" onClick={() => setFail(false)}>
                停止节点错误
            </button>
            <div style={{ width: 320, height: 240 }}>
                <CanvasNodeErrorBoundary nodeId="upscale-1" nodeLabel="超分节点" theme={canvasThemes.light}>
                    <FlakyNode fail={fail} />
                </CanvasNodeErrorBoundary>
            </div>
        </div>
    );
}

createRoot(document.getElementById("root")!).render(<Harness />);
