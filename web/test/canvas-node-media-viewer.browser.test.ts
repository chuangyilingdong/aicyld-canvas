import { afterAll, beforeAll, expect, test } from "bun:test";
import { chromium, type Browser } from "playwright";

import { productCss } from "./fixtures/product-css";

let browser: Browser;
let server: ReturnType<typeof Bun.serve>;

const discoveredSvg = '<svg xmlns="http://www.w3.org/2000/svg" width="900" height="1600"><rect width="900" height="1600" fill="#246"/></svg>';
const taskHistory = [
    {
        id: "viewer-discovered-task",
        projectId: "viewer-project",
        type: "canvas_image",
        status: "succeeded",
        prompt: "任务历史提示词",
        model: "image-model",
        attempts: 1,
        clientContext: { nodeId: "viewer-node" },
        inputJson: JSON.stringify({ mode: "image", config: { size: "9:16", quality: "2K" } }),
        outputs: [{ outputIndex: 0, mediaType: "image", resourceId: "viewer-discovered" }],
        createdAt: "2026-12-11T00:00:00.000Z",
        updatedAt: "2026-12-11T00:00:01.000Z",
        completedAt: "2026-12-11T00:00:01.000Z",
    },
    {
        id: "viewer-missing-task",
        projectId: "viewer-project",
        type: "canvas_image",
        status: "succeeded",
        prompt: "缺失任务提示词",
        model: "image-model",
        attempts: 1,
        clientContext: { nodeId: "viewer-node" },
        inputJson: JSON.stringify({ mode: "image", config: { size: "1:1", quality: "1K" } }),
        outputs: [{ outputIndex: 0, mediaType: "image", resourceId: "viewer-missing" }],
        createdAt: "2026-12-10T00:00:00.000Z",
        updatedAt: "2026-12-10T00:00:01.000Z",
        completedAt: "2026-12-10T00:00:01.000Z",
    },
];

beforeAll(async () => {
    const bundle = await Bun.build({
        entrypoints: [import.meta.dir + "/fixtures/canvas-node-media-viewer-harness.tsx"],
        target: "browser",
        define: {
            "import.meta.env.DEV": "false",
            "import.meta.env.PROD": "true",
            "import.meta.env.MODE": '"production"',
            "import.meta.env.VITE_CANVAS_LOCAL_MODE": '"true"',
            "import.meta.env.VITE_CANVAS_BACKEND_URL": '"/api"',
            "process.env.NODE_ENV": '"production"',
        },
        plugins: [
            {
                name: "source",
                setup(builder) {
                    builder.onResolve({ filter: /^@\// }, (args) => ({ path: Bun.resolveSync("../src/" + args.path.slice(2), import.meta.dir) }));
                },
            },
        ],
    });
    if (!bundle.success) throw new Error(bundle.logs.join("\n"));
    const js = await bundle.outputs.find((output) => output.path.endsWith(".js"))!.text();
    const css = await productCss();
    server = Bun.serve({
        port: 0,
        fetch(req) {
            const path = new URL(req.url).pathname;
            if (path === "/harness.js") return new Response(js, { headers: { "Content-Type": "application/javascript" } });
            if (path === "/harness.css") return new Response(css, { headers: { "Content-Type": "text/css" } });
            if (path === "/api/tasks") return Response.json({ code: 0, data: taskHistory, msg: "ok" });
            if (path === "/api/resources/viewer-discovered") {
                return Response.json({
                    code: 0,
                    data: {
                        resource: {
                            id: "viewer-discovered",
                            userId: "viewer-user",
                            kind: "image",
                            status: "ready",
                            provider: "local",
                            endpoint: "",
                            bucket: "",
                            objectKey: "viewer-discovered",
                            publicUrl: "",
                            mimeType: "image/png",
                            size: 8192,
                            width: 2048,
                            height: 3641,
                            createdAt: "2026-12-11T00:00:00.000Z",
                            updatedAt: "2026-12-11T00:00:00.000Z",
                        },
                    },
                    msg: "ok",
                });
            }
            if (path === "/api/resources/viewer-discovered/file") {
                return new Response(discoveredSvg, { headers: { "Content-Type": "image/svg+xml" } });
            }
            if (path === "/api/resources/viewer-missing") {
                return Response.json({ code: 404, data: null, msg: "资源不存在" }, { status: 404 });
            }
            return new Response('<!doctype html><html><link rel="stylesheet" href="/harness.css"><body><div id="root"></div><script type="module" src="/harness.js"></script></body></html>', { headers: { "Content-Type": "text/html" } });
        },
    });
    browser = await chromium.launch({ headless: true });
}, 60_000);

afterAll(async () => {
    await browser?.close();
    server?.stop(true);
});

test("image and video share the media viewer shell, information sidebar and node info handoff", async () => {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.route("**/*", (route) => (new URL(route.request().url()).origin === server.url.origin ? route.continue() : route.abort()));
    try {
        await page.goto(server.url.toString());
        const viewer = page.getByRole("dialog", { name: "图片预览：统一预览图片" });
        await viewer.waitFor();
        const sidebar = viewer.getByRole("complementary", { name: "生成信息面板" });
        await sidebar.waitFor();
        expect(await sidebar.innerText()).toContain("统一的图片预览提示词");
        const stageBox = await viewer.getByTestId("canvas-media-stage").boundingBox();
        const imageBox = await viewer.getByAltText("统一预览图片").boundingBox();
        expect(stageBox).not.toBeNull();
        expect(imageBox).not.toBeNull();
        expect(imageBox!.x).toBeGreaterThanOrEqual(stageBox!.x - 1);
        expect(imageBox!.y).toBeGreaterThanOrEqual(stageBox!.y - 1);
        expect(imageBox!.x + imageBox!.width).toBeLessThanOrEqual(stageBox!.x + stageBox!.width + 1);
        expect(imageBox!.y + imageBox!.height).toBeLessThanOrEqual(stageBox!.y + stageBox!.height + 1);
        expect(await viewer.getByAltText("统一预览图片").evaluate((element) => getComputedStyle(element).objectFit)).toBe("contain");

        await viewer.locator('[data-version-id="previous"]').click();
        await sidebar.getByText("历史版本提示词", { exact: true }).waitFor();
        await viewer.locator('[data-version-id="viewer-discovered-task:0"]').click();
        await sidebar.getByText("任务历史提示词", { exact: true }).waitFor();
        await sidebar.getByText("2048 × 3641 px", { exact: true }).waitFor();
        await sidebar.getByText("8.0 KB", { exact: true }).waitFor();
        await sidebar.getByText("image/png", { exact: true }).waitFor();
        expect(await viewer.getByRole("button", { name: /^版本 \d+$/ }).count()).toBe(2);
        expect(await viewer.getByText("缺失任务提示词", { exact: true }).count()).toBe(0);
        await viewer.locator('[data-version-id="previous"]').click();
        await sidebar.getByText("历史版本提示词", { exact: true }).waitFor();
        await viewer.getByRole("button", { name: "对比", exact: true }).click();
        await viewer.getByText("A · 版本 1", { exact: true }).waitFor();
        await viewer.getByText("B · 当前", { exact: true }).waitFor();
        const slider = viewer.getByRole("slider", { name: "版本对比滑杆" });
        expect(await slider.getAttribute("aria-valuenow")).toBe("50");
        await slider.focus();
        await page.keyboard.press("ArrowRight");
        expect(await slider.getAttribute("aria-valuenow")).toBe("52");
        const compareBox = await viewer.getByTestId("canvas-media-compare-slider").boundingBox();
        expect(compareBox).not.toBeNull();
        await page.mouse.move(compareBox!.x + compareBox!.width * 0.25, compareBox!.y + compareBox!.height / 2);
        await page.mouse.down();
        await page.mouse.move(compareBox!.x + compareBox!.width * 0.75, compareBox!.y + compareBox!.height / 2, { steps: 5 });
        await page.mouse.up();
        expect(Number(await slider.getAttribute("aria-valuenow"))).toBeGreaterThan(60);

        await viewer.getByRole("button", { name: "收起生成信息栏" }).click();
        expect(await sidebar.count()).toBe(0);
        await viewer.getByRole("button", { name: "展开生成信息栏" }).click();
        await sidebar.waitFor();

        await viewer.getByRole("button", { name: "节点信息", exact: true }).click();
        expect(await page.getByTestId("info-node").textContent()).toBe("viewer-node");
        expect(await viewer.count()).toBe(0);

        await page.getByRole("button", { name: "重新打开", exact: true }).click();
        await page.keyboard.press("Escape");
        expect(await page.getByTestId("canvas-node-media-viewer").count()).toBe(0);
        expect(errors).toEqual([]);
    } finally {
        await page.close();
    }
}, 30_000);
