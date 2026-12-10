import { afterAll, beforeAll, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { resolve } from "node:path";
import { chromium, type Browser } from "playwright";

let browser: Browser;
let server: ReturnType<typeof Bun.serve>;
const root = resolve(import.meta.dir, "..");
const directory = resolve(root, ".local/canvas-performance/after");

beforeAll(async () => {
    execFileSync(process.execPath, ["scripts/canvas-render-performance-server.ts", "after", "--build-only"], { cwd: root, stdio: "pipe" });
    server = Bun.serve({
        hostname: "127.0.0.1",
        port: 0,
        async fetch(request) {
            const path = new URL(request.url).pathname;
            if (path.startsWith("/api/")) return Response.json({ code: 0, data: [], msg: "fixture" });
            const target = path.startsWith("/after/") ? path.slice("/after/".length) : path.slice(1);
            if (target.includes("..")) return new Response("Not found", { status: 404 });
            const file = Bun.file(resolve(directory, target || "test/fixtures/canvas-render-performance.html"));
            return await file.exists() ? new Response(file, { headers: { "Cache-Control": "no-store" } }) : new Response("Not found", { status: 404 });
        },
    });
    browser = await chromium.launch({ headless: true });
}, 120_000);

afterAll(async () => {
    await browser?.close();
    server?.stop(true);
});

test("LOD canvas renders at 500, 1,000 and 5,000 nodes", async () => {
    const results: Array<Record<string, unknown>> = [];
    for (const count of [500, 1_000, 5_000]) {
        const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
        const errors: string[] = [];
        page.on("pageerror", (error) => errors.push(error.message));
        page.on("console", (message) => {
            if (message.type() === "error") errors.push(message.text());
        });
        try {
            await page.goto(new URL(`/after/test/fixtures/canvas-render-performance.html?nodes=${count}`, server.url).toString());
            await page.waitForFunction(() => (window as any).__canvasPerf?.ready === true, undefined, { timeout: 90_000 });
            const state = await page.evaluate(() => (window as any).__canvasPerf.state);
            expect(state.nodes).toBe(count);
            expect(state.lodActive).toBe(true);
            expect(state.lodNodes).toBe(count);
            expect(state.visible).toBeLessThan(80);
            const canvas = await page.locator("[data-canvas-lod-layer]").evaluate((element) => ({
                active: element.getAttribute("data-canvas-lod-layer"),
                width: (element as HTMLCanvasElement).width,
                height: (element as HTMLCanvasElement).height,
                paintedSamples: (() => {
                    const canvas = element as HTMLCanvasElement;
                    const context = canvas.getContext("2d");
                    if (!context) return 0;
                    let painted = 0;
                    for (let y = 0; y < canvas.height; y += 24) {
                        for (let x = 0; x < canvas.width; x += 24) {
                            if (context.getImageData(x, y, 1, 1).data[3] > 0) painted += 1;
                        }
                    }
                    return painted;
                })(),
            }));
            expect(canvas.active).toBe("active");
            expect(canvas.width).toBeGreaterThan(0);
            expect(canvas.height).toBeGreaterThan(0);
            expect(canvas.paintedSamples).toBeGreaterThan(0);
            const move = await page.evaluate(() => (window as any).__canvasPerf.run("move", 12));
            const pan = await page.evaluate(() => (window as any).__canvasPerf.run("pan", 12));
            expect(move.update.medianMs).toBeLessThan(50);
            expect(move.update.p95Ms).toBeLessThan(100);
            expect(move.renderModel.medianMs).toBeLessThan(30);
            expect(move.renderModel.p95Ms).toBeLessThan(60);
            expect(move.spatialBuilds).toBeLessThanOrEqual(48);
            expect(pan.update.medianMs).toBeLessThan(30);
            expect(pan.update.p95Ms).toBeLessThan(60);
            expect(pan.spatialBuilds).toBe(0);
            results.push({ count, state, move, pan });
            expect(errors).toEqual([]);
        } finally {
            if (errors.length) console.log("browser-errors", errors);
            await page.close();
        }
    }
    console.log(JSON.stringify({ scope: "LOD render performance", results }, null, 2));
}, 180_000);
