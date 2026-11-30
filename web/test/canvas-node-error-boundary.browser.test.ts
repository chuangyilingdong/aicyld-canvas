import { afterAll, beforeAll, expect, test } from "bun:test";
import { chromium, type Browser, type Page } from "playwright";

let browser: Browser;
let page: Page;
let server: ReturnType<typeof Bun.serve>;

beforeAll(async () => {
    const build = await Bun.build({
        entrypoints: [import.meta.dir + "/fixtures/canvas-node-error-boundary-harness.tsx"],
        target: "browser",
        define: { "import.meta.env": "{}", "process.env.NODE_ENV": '"production"' },
        plugins: [
            {
                name: "source-alias",
                setup(builder) {
                    builder.onResolve({ filter: /^@\// }, (args) => ({ path: Bun.resolveSync("../src/" + args.path.slice(2), import.meta.dir) }));
                },
            },
        ],
    });
    if (!build.success) throw new Error(build.logs.join("\n"));
    const script = await build.outputs[0].text();
    server = Bun.serve({
        port: 0,
        fetch(request) {
            if (new URL(request.url).pathname === "/harness.js") return new Response(script, { headers: { "Content-Type": "text/javascript" } });
            return new Response('<div id="root"></div><script type="module" src="/harness.js"></script>', { headers: { "Content-Type": "text/html" } });
        },
    });
    browser = await chromium.launch({ headless: true });
    page = await browser.newPage();
}, 30_000);

afterAll(async () => {
    await browser?.close();
    server?.stop(true);
});

test("a node render failure stays inside the node and can be retried", async () => {
    await page.goto(server.url.toString());
    await page.getByText("正常节点").waitFor();
    await page.getByRole("button", { name: "触发节点错误" }).click();
    await page.getByRole("alert").getByText("该节点渲染失败").waitFor();
    await expect(page.locator("#sibling").textContent()).resolves.toBe("画布其他节点");
    await page.getByRole("button", { name: "停止节点错误" }).click();
    await page.getByRole("button", { name: "重新加载节点" }).click();
    await page.getByText("正常节点").waitFor();
    await expect(page.locator("#sibling").textContent()).resolves.toBe("画布其他节点");
});
