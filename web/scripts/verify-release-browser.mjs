import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const files = [
    "test/video-reference-mode-switch.browser.test.ts",
    "test/canvas-video-creative-toolbar.browser.test.ts",
    "test/upscale-confirmation.browser.test.ts",
    "test/canvas-node-error-boundary.browser.test.ts",
    "test/audio-model-picker.browser.test.ts",
    "test/audio-mode-dialog.browser.test.ts",
    "test/canvas-assistant-ux.browser.test.ts",
    "test/canvas-creation-preferences.browser.test.tsx",
    "test/canvas-node-media-viewer.browser.test.ts",
    "test/asset-view-scope.browser.test.ts",
    "test/canvas-large-auxiliary-views.browser.test.ts",
];

for (const file of files) {
    console.log(`[release-browser] ${file}`);
    const result = spawnSync(process.execPath, ["test", "--isolate", "--max-concurrency=1", "--timeout=30000", file], {
        cwd: root,
        env: process.env,
        stdio: "inherit",
    });
    if (result.error) throw result.error;
    if (result.status !== 0) process.exit(result.status ?? 1);
}
