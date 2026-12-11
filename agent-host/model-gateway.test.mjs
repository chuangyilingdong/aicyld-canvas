import { expect, test } from 'bun:test';
import { AsyncLocalStorage } from 'node:async_hooks';
import { createModelFetchProxy } from './model-fetch-proxy.mjs';

function proxyFor(gatewayMode) {
  const turnBudgetContext = new AsyncLocalStorage();
  let captured = null;
  const proxy = createModelFetchProxy({
    baseUrl: 'http://127.0.0.1:8080/api/assistant/model-gateway/v1',
    isRawBaseUrl: false,
    modelApi: 'openai-completions',
    modelId: 'synthetic-placeholder',
    customHeaders: [],
    turnBudgetContext,
    nativePartStore: null,
    lifetimeBudget: { reserve: () => ({ allowed: true }) },
    dispatchDiagnostics: { record: () => {} },
    getOps: () => ({ opsRequest: async () => ({}) }),
    gatewayMode,
    gatewayToken: 'host-token',
    baseFetch: async (input, options) => {
      captured = { input: String(input), options };
      return new Response('data: {"choices":[]}\n\n', {
        status: 200,
        headers: { 'Content-Type': 'text/event-stream' },
      });
    },
  });
  return { proxy, turnBudgetContext, captured: () => captured };
}

test('gateway model fetch adds the authenticated turn and durable session headers', async () => {
  const { proxy, turnBudgetContext, captured } = proxyFor(true);
  await turnBudgetContext.run({ turnId: 'turn-1', sessionId: 'durable:session-1', canvasId: 'canvas-1', requests: 0 }, async () => {
    const response = await proxy.fetch('http://127.0.0.1:8080/api/assistant/model-gateway/v1/chat/completions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: 'synthetic-placeholder', messages: [] }),
    });
    expect(response.status).toBe(200);
  });
  const request = captured();
  const headers = new Headers(request.options.headers);
  expect(headers.get('X-Beeftv-Agent-Token')).toBe('host-token');
  expect(headers.get('X-Beeftv-Agent-Turn')).toBe('turn-1');
  expect(headers.get('X-Beeftv-Agent-Session')).toBe('durable:session-1');
  expect(headers.get('X-Beeftv-Agent-Canvas')).toBe('canvas-1');
});

test('direct local model fetch never leaks the host token to the upstream', async () => {
  const { proxy, turnBudgetContext, captured } = proxyFor(false);
  await turnBudgetContext.run({ turnId: 'turn-1', sessionId: 'durable:session-1', canvasId: 'canvas-1', requests: 0 }, async () => {
    await proxy.fetch('http://127.0.0.1:8080/api/assistant/model-gateway/v1/chat/completions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: 'synthetic-placeholder', messages: [] }),
    });
  });
  const headers = new Headers(captured().options.headers ?? undefined);
  expect(headers.get('X-Beeftv-Agent-Token')).toBeNull();
  expect(headers.get('X-Beeftv-Agent-Turn')).toBeNull();
});
