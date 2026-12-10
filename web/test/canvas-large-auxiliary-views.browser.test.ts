import { afterAll, beforeAll, expect, test } from "bun:test";
import { chromium, type Browser } from "playwright";

import { productCss } from "./fixtures/product-css";

let browser: Browser;
let server: ReturnType<typeof Bun.serve>;

beforeAll(async () => {
    const bundle = await Bun.build({
        entrypoints: [import.meta.dir + "/fixtures/canvas-large-auxiliary-views-harness.tsx"],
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
                builder.onResolve({ filter: /^@\// }, (args) => ({ path: Bun.resolveSync("../src/" + args.path.slice(2), import.meta.dir) }));
            },
        }],
    });
    if (!bundle.success) throw new Error(bundle.logs.join("\n"));
    const js = await bundle.outputs.find((output) => output.path.endsWith(".js"))!.text();
    const bundledCss = (await Promise.all(bundle.outputs.filter((output) => output.path.endsWith(".css")).map((output) => output.text()))).join("\n");
    const css = `${await productCss()}\n${bundledCss}`;
    server = Bun.serve({
        port: 0,
        fetch(request) {
            const path = new URL(request.url).pathname;
            if (path === "/harness.js") return new Response(js, { headers: { "Content-Type": "application/javascript" } });
            if (path === "/harness.css") return new Response(css, { headers: { "Content-Type": "text/css" } });
            return new Response('<!doctype html><html class="dark"><link rel="stylesheet" href="/harness.css"><body><div id="root"></div><script type="module" src="/harness.js"></script></body></html>', { headers: { "Content-Type": "text/html" } });
        },
    });
    browser = await chromium.launch({ headless: true });
}, 60_000);

afterAll(async () => {
    await browser?.close();
    server?.stop(true);
});

test("large minimap, outline and asset tray keep auxiliary DOM bounded", async () => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    page.on("console", (message) => {
        if (message.type() === "error") errors.push(message.text());
    });
    try {
        await page.goto(server.url.toString());
        await page.locator("[data-canvas-minimap] canvas").waitFor();
        expect(await page.locator("[data-canvas-minimap] canvas").count()).toBe(1);
        expect(await page.locator("[data-canvas-minimap] [title]").count()).toBe(0);

        const outlineRows = page.locator("[data-outline-node-id]");
        await outlineRows.first().waitFor();
        expect(await outlineRows.count()).toBeLessThan(80);
        await page.waitForFunction(() => document.querySelectorAll("[data-outline-node-id]").length < 80);
        const initialOutlineCount = await outlineRows.count();
        expect(initialOutlineCount).toBeGreaterThan(0);
        expect(initialOutlineCount).toBeLessThan(80);

        const outlineList = page.locator(".canvas-outline-list");
        const initialOutlineId = await outlineRows.first().getAttribute("data-outline-node-id");
        const outlineMetrics = await outlineList.evaluate((element) => ({ clientHeight: element.clientHeight, scrollHeight: element.scrollHeight }));
        await outlineList.evaluate((element) => { element.scrollTop = element.scrollHeight; });
        await page.waitForFunction((previous) => document.querySelector("[data-outline-node-id]")?.getAttribute("data-outline-node-id") !== previous, initialOutlineId);
        const outlineAfter = await outlineList.evaluate((element) => ({ scrollTop: element.scrollTop, first: document.querySelector("[data-outline-node-id]")?.getAttribute("data-outline-node-id") }));
        expect(outlineMetrics.clientHeight).toBeGreaterThan(0);
        expect(outlineMetrics.scrollHeight).toBeGreaterThan(outlineMetrics.clientHeight);
        expect(outlineAfter.scrollTop).toBeGreaterThan(0);
        expect(outlineAfter.first).not.toBe(initialOutlineId);
        expect(await outlineRows.count()).toBeLessThan(80);

        await page.getByRole("button", { name: /打开素材空间/ }).click();
        const tray = page.locator("[data-canvas-asset-tray]");
        await tray.waitFor();
        const assetRows = tray.locator("[data-canvas-asset-row]");
        await assetRows.first().waitFor();
        expect(await assetRows.count()).toBeLessThan(80);
        await page.waitForFunction(() => document.querySelectorAll("[data-canvas-asset-tray] [data-canvas-asset-row]").length < 80);
        const initialAssetCount = await assetRows.count();
        expect(initialAssetCount).toBeGreaterThan(0);
        expect(initialAssetCount).toBeLessThan(80);

        const trayList = tray.locator(".thin-scrollbar");
        const initialAssetTitle = await assetRows.first().textContent();
        await trayList.hover();
        await page.mouse.wheel(0, 100_000);
        await page.waitForFunction((previous) => document.querySelector("[data-canvas-asset-tray] [data-canvas-asset-row]")?.textContent !== previous, initialAssetTitle);
        expect(await assetRows.count()).toBeLessThan(80);
        expect(errors).toEqual([]);
    } finally {
        if (errors.length) console.log("browser-errors", errors);
        await page.close();
    }
}, 90_000);
