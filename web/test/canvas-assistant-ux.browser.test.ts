import { afterAll, beforeAll, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { chromium, type Browser } from "playwright";
import { productCss } from "./fixtures/product-css";

let browser: Browser;
let server: ReturnType<typeof Bun.serve>;
let capsuleDecision: { path: string; body: Record<string, unknown> } | null = null;
let capsuleSignaled = true;
let inboxBatchDecision: { path: string; body: Record<string, unknown> } | null = null;

function resetCapsuleFixture() {
    capsuleDecision = null;
    capsuleSignaled = true;
    inboxBatchDecision = null;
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
    const bundledCss = (await Promise.all(bundle.outputs.filter(output => output.path.endsWith(".css")).map(output => output.text()))).join("\n");
    const css = `${await productCss()}\n${bundledCss}`;
    server = Bun.serve({ port: 0, async fetch(req) {
        const path = new URL(req.url).pathname;
        if (path === "/harness.js") return new Response(js, { headers: { "Content-Type": "application/javascript" } });
        if (path === "/harness.css") return new Response(css, { headers: { "Content-Type": "text/css" } });
        if (path === "/api/assistant/ui-session") return Response.json({ code: 0, data: { token: "ui-token", expiresAt: new Date(Date.now() + 600000).toISOString() } });
        if (path === "/api/assistant/active-summary") {
            return Response.json({
                code: 0,
                data: capsuleDecision || inboxBatchDecision ? { hostReachable: true, sessions: [], pendingApprovals: [] } : {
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
                        nodeIds: ["node-capsule-1"],
                        targetDigest: "digest-capsule-1",
                        estimatedPoints: 18,
                        estimatedCny: 1.2,
                        unquotedCount: 0,
                        batchApproveEligible: true,
                        details: { modelSummary: "Topaz Precision", models: ["Topaz Precision"], mode: "precision", scale: 2 },
                        status: "pending",
                    }],
                },
            });
        }
        if (path === "/api/assistant/approvals/batch-decide" && req.method === "POST") {
            inboxBatchDecision = { path, body: await req.json() as Record<string, unknown> };
            return Response.json({ code: 0, data: { approvals: [{ proposalId: "ap-capsule-1" }], signaledCount: 1, unsignaledCount: 0 } });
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

test("command palette exposes combobox semantics, traps focus and restores the opener", async () => {
    const page = await browser.newPage({ viewport: { width: 900, height: 700 } });
    const errors: string[] = [];
    page.on("pageerror", error => errors.push(error.message));
    try {
        await page.goto(`${server.url}?mode=palette`);
        await page.getByRole("button", { name: "打开命令面板" }).click();
        const dialog = page.getByRole("dialog", { name: "快速切换项目与设置" });
        await dialog.waitFor();
        const input = page.getByRole("combobox", { name: "搜索命令" });
        await page.waitForFunction(() => document.activeElement?.getAttribute("role") === "combobox");
        await expect(input.getAttribute("aria-activedescendant")).resolves.toBe("workspace-command-option-0");
        const options = page.getByRole("option");
        expect(await options.count()).toBeGreaterThan(0);
        await expect(options.first().getAttribute("aria-selected")).resolves.toBe("true");
        await page.keyboard.press("ArrowDown");
        await expect(input.getAttribute("aria-activedescendant")).resolves.toBe("workspace-command-option-1");
        await expect(options.nth(1).getAttribute("aria-selected")).resolves.toBe("true");
        await page.keyboard.press("Tab");
        await expect(page.evaluate(() => document.activeElement?.getAttribute("aria-label"))).resolves.toBe("关闭搜索");
        await page.keyboard.press("Tab");
        await expect(page.evaluate(() => document.activeElement?.getAttribute("role"))).resolves.toBe("combobox");
        await page.keyboard.press("Escape");
        await dialog.waitFor({ state: "hidden" });
        await page.waitForFunction(() => document.activeElement?.id === "palette-opener");
        expect(errors).toEqual([]);
    } finally { await page.close(); }
}, 30000);

test("agent follow yields immediately to user takeover and can resume", async () => {
    const page = await browser.newPage({ viewport: { width: 980, height: 760 } });
    const errors: string[] = [];
    page.on("pageerror", error => errors.push(error.message));
    try {
        await page.goto(`${server.url}?mode=agent-follow`);
        await page.getByRole("button", { name: "模拟助手活动" }).click();
        await page.getByText("创作助手 · 修改镜 1 首帧").waitFor();
        const toggle = page.getByRole("button", { name: "跟随中" });
        await expect(toggle.getAttribute("aria-pressed")).resolves.toBe("true");
        await page.waitForFunction(() => Number(document.querySelector("#follow-calls")?.textContent || 0) > 0);
        const before = Number(await page.locator("#follow-calls").textContent());
        await page.locator("[data-canvas-viewport]").click({ position: { x: 8, y: 8 } });
        await page.getByRole("button", { name: "回到视角" }).waitFor();
        await page.getByRole("button", { name: "回到视角" }).click();
        await page.getByRole("button", { name: "跟随中" }).waitFor();
        await page.waitForFunction((baseline) => Number(document.querySelector("#follow-calls")?.textContent || 0) > baseline, before);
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

test("approval inbox supports stacked detail and guarded batch approval", async () => {
    resetCapsuleFixture();
    const page = await browser.newPage({ viewport: { width: 1050, height: 900 } });
    const errors: string[] = [];
    page.on("pageerror", error => errors.push(error.message));
    try {
        await page.goto(`${server.url}?mode=capsule`);
        await page.getByRole("button", { name: "进行中的项目" }).click();
        await page.getByRole("button", { name: "打开收件箱" }).click();
        await page.getByRole("heading", { name: "审批收件箱" }).waitFor();
        await page.getByText("Topaz Precision").waitFor();
        await page.keyboard.press("Enter");
        await page.getByText("目标节点", { exact: true }).waitFor();
        await page.locator(".ant-modal-close").last().click();
        await page.getByTitle("列表视图").click();
        await page.locator(".approval-inbox-list-row").waitFor();
        await page.getByTitle("叠卡视图").click();
        await page.keyboard.press("Shift+A");
        await page.getByRole("button", { name: "批量放行", exact: true }).click();
        await page.getByRole("button", { name: "确认放行 1 项", exact: true }).click();
        await waitForCondition(() => inboxBatchDecision !== null);
        expect(inboxBatchDecision?.path).toBe("/api/assistant/approvals/batch-decide");
        expect(inboxBatchDecision?.body.decision).toBe("approve");
        expect(inboxBatchDecision?.body.proposalIds).toEqual(["ap-capsule-1"]);
        expect(errors).toEqual([]);
    } finally { await page.close(); }
}, 30000);

test("sidebar groups running projects by time or status and keeps approvals actionable", async () => {
    resetCapsuleFixture();
    const page = await browser.newPage({ viewport: { width: 900, height: 900 } });
    const errors: string[] = [];
    page.on("pageerror", error => errors.push(error.message));
    try {
        await page.goto(`${server.url}?mode=sidebar`);
        await page.getByText("进行中", { exact: true }).first().waitFor();
        await page.getByText("待确认项目").waitFor();
        await page.getByText("进行中画布").waitFor();
        await page.getByText("空闲历史项目").waitFor();
        const approvalTrigger = page.getByRole("button", { name: "待确认 1 项" });
        await approvalTrigger.waitFor();
        await approvalTrigger.click();
        await page.getByText("待确认 1/1").waitFor();
        expect(await page.getByText(/18 积分/).count()).toBeGreaterThan(0);
        expect(await page.getByText(/¥|人民币/).count()).toBe(0);
        await page.getByRole("button", { name: "关闭待确认浮层" }).click();
        await page.getByRole("button", { name: "切换项目分组方式" }).click();
        await page.getByText("按状态", { exact: true }).click();
        await page.getByText("待确认", { exact: true }).first().waitFor();
        await page.getByRole("button", { name: "切换项目分组方式" }).click();
        await page.getByText("仅看进行中 (2)").click();
        await page.getByText("空闲历史项目").waitFor({ state: "hidden" });
        await page.getByRole("button", { name: /^进行中\s*\d*$/ }).click();
        await page.getByText("进行中画布").waitFor({ state: "hidden" });
        expect(errors).toEqual([]);
    } finally { await page.close(); }
}, 30000);

test("beef-style approval triage keeps stack, split batch and points-only pricing", async () => {
    const page = await browser.newPage({ viewport: { width: 460, height: 900 } });
    const errors: string[] = [];
    page.on("pageerror", error => errors.push(error.message));
    try {
        await page.goto(`${server.url}?mode=triage`);
        await page.getByText("待确认 1/3").waitFor();
        await page.getByText(/18 积分/).waitFor();
        expect(await page.getByText(/¥|人民币/).count()).toBe(0);
        await page.keyboard.press("j");
        await page.getByText("待确认 2/3").waitFor();
        await page.keyboard.press("k");
        await page.getByText("待确认 1/3").waitFor();
        await page.keyboard.press("Shift+A");
        await page.getByRole("menuitem", { name: /全部拒绝/ }).waitFor();
        await page.getByRole("button", { name: "下一条 ›" }).click();
        await page.getByText("待确认 2/3").waitFor();
        await page.getByRole("button", { name: "批量审批选项" }).click();
        await page.getByRole("menuitem", { name: /全部拒绝/ }).waitFor();
        const batchApprove = page.getByRole("menuitem", { name: /全部放行/ });
        await expect(batchApprove.isDisabled()).resolves.toBe(true);
        await page.getByRole("button", { name: "展开全部列表" }).click();
        await page.getByText("3 项 · 52 积分 + 2 项无报价").waitFor();
        await page.getByRole("button", { name: "切换为叠卡视图" }).click();
        await page.getByText("待确认 2/3").waitFor();
        expect(errors).toEqual([]);
    } finally { await page.close(); }
}, 30000);
