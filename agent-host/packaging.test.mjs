import { expect, test } from 'bun:test';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { copyAgentHostSourceFiles, runtimeModules } from '../scripts/package-agent-host.mjs';

const agentDir = path.dirname(fileURLToPath(import.meta.url));
const packaged = new Set(['server.mjs', ...runtimeModules, 'package.json', 'bun.lock']);

function relativeImports(file) {
  const source = readFileSync(path.join(agentDir, file), 'utf8');
  return [...source.matchAll(/(?:from\s+|import\s*\()['"](\.[^'"]+)['"]/g)].map((match) => match[1]);
}

function resolveLocal(file, specifier) {
  const target = path.resolve(agentDir, path.dirname(file), specifier);
  if (path.extname(target)) return path.relative(agentDir, target).replaceAll('\\', '/');
  if (existsSync(`${target}.mjs`)) return path.relative(agentDir, `${target}.mjs`).replaceAll('\\', '/');
  if (existsSync(path.join(target, 'index.mjs'))) return path.relative(agentDir, path.join(target, 'index.mjs')).replaceAll('\\', '/');
  return path.relative(agentDir, target).replaceAll('\\', '/');
}

test('agent-host package carries the model outcome reason catalog', () => {
  const local = JSON.parse(readFileSync(path.join(agentDir, 'model-outcome-reasons.json'), 'utf8'));
  const backend = JSON.parse(readFileSync(path.join(agentDir, '../backend/internal/assistantdiagnostics/model_outcome_reasons.json'), 'utf8'));
  expect(local).toEqual(backend);
});
test('agent-host release staging creates nested runtime directories', () => {
  const destination = mkdtempSync(path.join(tmpdir(), 'beeftv-package-test-'));
  try {
    copyAgentHostSourceFiles(agentDir, destination);
    expect(existsSync(path.join(destination, 'server.mjs'))).toBe(true);
    expect(existsSync(path.join(destination, 'extensions/pi-creative-media/compaction.mjs'))).toBe(true);
  } finally {
    rmSync(destination, { recursive: true, force: true });
  }
});
test('agent-host release package includes the full server import closure', () => {
  const seen = new Set();
  const visit = (file) => {
    if (seen.has(file)) return;
    seen.add(file);
    for (const specifier of relativeImports(file)) visit(resolveLocal(file, specifier));
  };
  visit('server.mjs');
  const missing = [...seen].filter((file) => !packaged.has(file)).sort();
  expect(missing).toEqual([]);
  expect(new Set(runtimeModules).size).toBe(runtimeModules.length);
});