import { afterAll, beforeAll, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { chromium, type Browser, type Page } from "playwright";
import { productCss } from "./fixtures/product-css";

let browser: Browser;
let page: Page;
let server: ReturnType<typeof Bun.serve>;

beforeAll(async () => {
    const bundle = await Bun.build({
        entrypoints: [import.meta.dir + "/fixtures/audio-mode-dialog-harness.tsx"],
        target: "browser",
        define: {
            "import.meta.env.DEV": "false",
            "import.meta.env.PROD": "true",
            "import.meta.env.MODE": '"production"',
            "process.env.NODE_ENV": '"production"',
        },
        plugins: [{
            name: "source",
            setup(builder) {
                builder.onResolve({ filter: /^@\/components\/model-logo$/ }, () => ({ path: "model-logo", namespace: "test-icons" }));
                builder.onLoad({ filter: /.*/, namespace: "test-icons" }, () => ({ contents: "export function ModelLogo() { return null; }", loader: "js" }));
                builder.onResolve({ filter: /^@\// }, (args) => ({ path: Bun.resolveSync("../src/" + args.path.slice(2), import.meta.dir) }));
            },
        }],
    });
    if (!bundle.success) throw new Error(bundle.logs.join("\n"));
    const js = await bundle.outputs.find((output) => output.path.endsWith(".js"))!.text();
    const css = await productCss();
    server = Bun.serve({
        port: 0,
        fetch(request) {
            const path = new URL(request.url).pathname;
            if (path === "/harness.js") return new Response(js, { headers: { "Content-Type": "application/javascript" } });
            if (path === "/harness.css") return new Response(css, { headers: { "Content-Type": "text/css" } });
            return new Response('<!doctype html><html><meta name="viewport" content="width=device-width"><link rel="stylesheet" href="/harness.css"><body><div id="root"></div><script type="module" src="/harness.js"></script></body></html>', { headers: { "Content-Type": "text/html" } });
        },
    });
    const executablePath = process.platform === "win32" && existsSync("C:/Program Files/Google/Chrome/Application/chrome.exe")
        ? "C:/Program Files/Google/Chrome/Application/chrome.exe"
        : undefined;
    browser = await chromium.launch({ headless: true, executablePath });
    page = await browser.newPage({ viewport: { width: 980, height: 820 } });
}, 60_000);

afterAll(async () => {
    await browser?.close();
    server?.stop(true);
});

test("unified audio mode dialog routes video and audio capabilities with disabled reasons", async () => {
    await page.goto(server.url.toString());
    await page.getByText("视频素材", { exact: true }).waitFor();
    const voiceover = page.getByRole("button", { name: /^全能配音：仅音频节点可用$/ });
    expect(await voiceover.isDisabled()).toBe(true);
    await page.getByRole("button", { name: "视频配音" }).click();
    await expect(page.getByTestId("selected").textContent()).resolves.toBe("video_dubbing");

    await page.getByRole("button", { name: "切换节点类型" }).evaluate((button) => (button as HTMLButtonElement).click());
    await page.getByText("音频素材", { exact: true }).waitFor();
    await page.getByRole("button", { name: "全能配音" }).click();
    await expect(page.getByTestId("selected").textContent()).resolves.toBe("voiceover");
    expect(await page.getByRole("button", { name: /^视频翻译：仅视频节点可用$/ }).isDisabled()).toBe(true);
}, 30_000);
