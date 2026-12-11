const CANVAS_UPLOAD_CONCURRENCY = 3;

export async function runCanvasUploadsWithConcurrency<T>(items: T[], worker: (item: T, index: number) => Promise<void>) {
    let nextIndex = 0;
    const workers = Array.from({ length: Math.min(CANVAS_UPLOAD_CONCURRENCY, items.length) }, async () => {
        while (nextIndex < items.length) {
            const index = nextIndex++;
            await worker(items[index], index);
        }
    });
    await Promise.all(workers);
}
