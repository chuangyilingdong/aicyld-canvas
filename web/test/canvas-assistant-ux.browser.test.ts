import { afterAll, beforeAll, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { chromium, type Browser } from "playwright";
import { productCss } from "./fixtures/product-css";

let browser: Browser;
let server: ReturnType<typeof Bun.serve>;
let capsuleDecision: { path: string; body: Record<string, unknown> } | null = null;
let capsuleSignaled = true;

function resetCapsuleFixture() {
    capsuleDecision = null;
    capsuleSignaled = true;
}

async function waitForCondition(check: () => boolean, timeoutMs = 5000) {
    const started = Date.now();
    while (!check()) {
        if (Date.now() - started > timeoutMs) throw new Error("condition timed out");
        await Bun.sleep(25);
    }
}

beforeAll(async () => {
    const bundle = await Bun.build({
        entrypoints: [import.meta.dir + "/fixtures/canvas-assistant-ux-harness.tsx"],
        target: "browser",
        define: {
            "import.meta.env.DEV": "false",
            "import.meta.env.PROD": "true",
            "import.meta.env.MODE": '"production"',
            "import.meta.env.VITE_CANVAS_LOCAL_MODE": '"true"',
            "import.meta.env.VITE_CANVAS_BACKEND_URL": '"/api"',
            "process.env.NODE_ENV": '"production"',
        },
        plugins: [{ name: "source", setup(builder) {
            builder.onResolve({ filter: /^@\/components\/model-logo$/ }, () => ({ path: "model-logo", namespace: "test-icons" }));
            builder.onLoad({ filter: /.*/, namespace: "test-icons" }, () => ({ contents: "export function ModelLogo() { return null; }", loader: "js" }));
            builder.onResolve({ filter: /^@\// }, args => ({ path: Bun.resolveSync("../src/" + args.path.slice(2), import.meta.dir) }));
        } }],
    });
    if (!bundle.success) throw new Error(bundle.logs.join("\n"));
    const js = await bundle.outputs.find(output => output.path.endsWith(".js"))!.text();
    const css = await productCss();
    server = Bun.serve({ port: 0, async fetch(req) {
        const path = new URL(req.url).pathname;
        if (path === "/harness.js") return new Response(js, { headers: { "Content-Type": "application/javascript" } });
        if (path === "/harness.css") return new Response(css, { headers: { "Content-Type": "text/css" } });
        if (path === "/api/assistant/ui-session") return Response.json({ code: 0, data: { token: "ui-token", expiresAt: new Date(Date.now() + 600000).toISOString() } });
        if (path === "/api/assistant/active-summary") {
            return Response.json({
                code: 0,
                data: capsuleDecision ? { hostReachable: true, sessions: [], pendingApprovals: [] } : {
                    hostReachable: true,
                    sessions: [
                        { canvasId: "canvas-running", busy: true, phase: "running" },
                        { canvasId: "canvas-approval", busy: true, phase: "approval", pendingApprovalCount: 1 },
                    ],
                    pendingApprovals: [{
                        proposalId: "ap-capsule-1",
                        canvasId: "canvas-approval",
                        toolName: "canvas_media_upscale",
                        opName: "canvas.media.upscale",
                        kinds: ["media_upscale"],
                        summary: "对「主角定妆」执行 AI 超分（precision · 2x）",
                        estimatedPoints: 18,
                        status: "pending",
                    }],
                },
            });
        }
        if (path === "/api/assistant/approvals/ap-capsule-1/decide" && req.method === "POST") {
            capsuleDecision = { path, body: await req.json() as Record<string, unknown> };
            return Response.json({ code: 0, data: { approval: { proposalId: "ap-capsule-1" }, signaled: capsuleSignaled } });
        }
        if (path.startsWith("/api/")) return Response.json({ code: 0, data: {} });
        return new Response('<!doctype html><html><meta name="viewport" content="width=device-width"><link rel="stylesheet" href="/harness.css"><body><div id="root"></div><script type="module" src="/harness.js"></script></body></html>', { headers: { "Content-Type": "text/html" } });
    } });
    const executablePath = process.platform === "win32" && existsSync("C:/Program Files/Google/Chrome/Application/chrome.exe")
        ? "C:/Program Files/Google/Chrome/Application/chrome.exe"
        : undefined;
    browser = await chromium.launch({ headless: true, executablePath });
}, 60000);

afterAll(async () => { await browser?.close(); server?.stop(true); });

test("/ skill picker mounts a skill with Enter and does not send the message", async () => {
    const page = await browser.newPage({ viewport: { width: 500, height: 700 } });
    const errors: string[] = [];
    page.on("pageerror", error => errors.push(error.message));
    try {
        await page.goto(server.url.toString());
        const textbox = page.getByRole("textbox", { name: "给助手的消息" });
        await textbox.click();
        await page.keyboard.type("/预检");
        const menu = page.getByRole("listbox", { name: "快捷选择技能" });
        await menu.waitFor({ timeout: 5000 });
        await page.keyboard.press("Enter");
        await menu.waitFor({ state: "hidden" });
        expect(await page.getByTestId("selected").textContent()).toBe("微短剧预检");
        expect(await page.getByTestId("sent").textContent()).toBe("0");
        expect(await page.getByTestId("value").textContent()).toBe("");
        expect(errors).toEqual([]);
    } finally { await page.close(); }
}, 30000);

test("turn comparison card locates and picks a version", async () => {
    const page = await browser.newPage({ viewport: { width: 640, height: 900 } });
    const errors: string[] = [];
    page.on("pageerror", error => errors.push(error.message));
    try {
        await page.goto(`${server.url}?mode=compare`);
        await page.getByTestId("assistant-version-compare-card").waitFor();
        await page.getByText("对比并选择定稿（2 版）").waitFor();
        await page.getByRole("button", { name: "定位查看 主角定妆 B" }).click();
        await expect(page.getByTestId("located").textContent()).resolves.toBe("img-b");
        await page.locator('[data-candidate-node-id="img-b"]').getByRole("button", { name: "选中此版继续" }).click();
        await expect(page.getByTestId("picked").textContent()).resolves.toBe("img-b:proceed");
        expect(errors).toEqual([]);
    } finally { await page.close(); }
}, 30000);

test("workspace capsule approves an in-place paid tool exactly once", async () => {
    resetCapsuleFixture();
    capsuleSignaled = false;
    const page = await browser.newPage({ viewport: { width: 720, height: 900 } });
    const errors: string[] = [];
    page.on("pageerror", error => errors.push(error.message));
    try {
        await page.goto(`${server.url}?mode=capsule`);
        const trigger = page.getByRole("button", { name: "进行中的项目" });
        await trigger.waitFor();
        await expect(trigger.textContent()).resolves.toContain("进行中 2");
        await expect(trigger.textContent()).resolves.toContain("待确认 1");
        await trigger.click();
        await page.getByText("待确认（逐条核对确认，不打断当前画布）").waitFor();
        await page.getByText("预计 18 积分").waitFor();
        await page.getByRole("button", { name: "确认放行" }).click();
        await waitForCondition(() => capsuleDecision !== null);
        expect(capsuleDecision?.path).toBe("/api/assistant/approvals/ap-capsule-1/decide");
        expect(capsuleDecision?.body.decision).toBe("approve");
        await expect(page.getByText("预计 18 积分").count()).resolves.toBe(0);
        expect(errors).toEqual([]);
    } finally { await page.close(); }
}, 30000);

test("workspace capsule rejects an in-place paid tool with the same decision contract", async () => {
    resetCapsuleFixture();
    const page = await browser.newPage({ viewport: { width: 720, height: 900 } });
    const errors: string[] = [];
    page.on("pageerror", error => errors.push(error.message));
    try {
        await page.goto(`${server.url}?mode=capsule`);
        await page.getByRole("button", { name: "进行中的项目" }).click();
        await page.getByRole("button", { name: "拒绝" }).click();
        await waitForCondition(() => capsuleDecision !== null);
        expect(capsuleDecision?.path).toBe("/api/assistant/approvals/ap-capsule-1/decide");
        expect(capsuleDecision?.body.decision).toBe("reject");
        expect(errors).toEqual([]);
    } finally { await page.close(); }
}, 30000);

test("sidebar groups running projects by time or status and keeps approvals actionable", async () => {
    const page = await browser.newPage({ viewport: { width: 520, height: 900 } });
    const errors: string[] = [];
    page.on("pageerror", error => errors.push(error.message));
    try {
        await page.goto(`${server.url}?mode=sidebar`);
        await page.getByText("进行中", { exact: true }).first().waitFor();
        await page.getByText("待确认项目").waitFor();
        await page.getByText("进行中画布").waitFor();
        await page.getByText("空闲历史项目").waitFor();
        await page.getByText("全局待确认").waitFor();
        await page.getByRole("button", { name: "切换项目分组方式" }).click();
        await page.getByText("按状态", { exact: true }).click();
        await page.getByText("待确认", { exact: true }).first().waitFor();
        await page.getByRole("button", { name: "切换项目分组方式" }).click();
        await page.getByText("仅看进行中 (2)").click();
        await page.getByText("空闲历史项目").waitFor({ state: "hidden" });
        await page.getByRole("button", { name: /^进行中\d*$/ }).click();
        await page.getByText("进行中画布").waitFor({ state: "hidden" });
        expect(errors).toEqual([]);
    } finally { await page.close(); }
}, 30000);
