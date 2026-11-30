import { expect, test } from 'bun:test';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { runtimeModules } from '../scripts/package-agent-host.mjs';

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