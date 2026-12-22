import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'vite';
import { createReferenceLoader } from '../server/reference-loader.mjs';

const dist = mkdtempSync(join(tmpdir(), 'opc-dist-'));
mkdirSync(join(dist, 'custom/pose/originals'), { recursive: true });
writeFileSync(join(dist, 'custom/pose/originals/a_1.png'), Buffer.from([1, 2, 3]));
writeFileSync(join(dist, 'secret.png'), Buffer.from([9]));

const logs = [];
const load = createReferenceLoader({
  hosts: ['ai-pose-gallery.pages.dev', 'hongye007.github.io'],
  distDir: dist,
  fetchImpl: async () => new Response(Buffer.from([7, 7])),
  log: (entry) => logs.push(entry),
});
const signal = new AbortController().signal;

test('custom reference on same-origin http IP loads from local dist', async () => {
  const buf = await load('http://210.126.232.128:38001/custom/pose/originals/a_1.png', signal);
  assert.deepEqual([...buf], [1, 2, 3]);
});

test('traversal and non-custom same-origin paths are rejected', async () => {
  for (const url of [
    'http://210.126.232.128:38001/custom/pose/originals/../../secret.png',
    'http://210.126.232.128:38001/custom/pose/originals/%2e%2e%2fsecret.png',
    'http://210.126.232.128:38001/secret.png',
    'http://210.126.232.128:38001/custom/pose/originals/a_1.png?x=1',
    'http://210.126.232.128:38001/custom/other/originals/a_1.png',
  ])
    await assert.rejects(load(url, signal), (e) => e.code === 'reference_host_not_allowed');
});

test('non-allowlisted host still rejected and logged without query', async () => {
  await assert.rejects(
    load('https://evil.example/img/a.png?token=abc', signal),
    (e) => e.code === 'reference_host_not_allowed',
  );
  const entry = logs.at(-1);
  assert.equal(entry.event, 'reference_host_rejected');
  assert.equal(entry.hostname, 'evil.example');
  assert.equal(entry.pathname, '/img/a.png');
  assert.ok(!JSON.stringify(entry).includes('abc'));
});

test('allowlisted https host fetches remotely', async () => {
  const buf = await load('https://hongye007.github.io/custom/pose/originals/a_1.png', signal);
  // custom 路径优先本地读；换非 custom 路径验证远程抓取
  assert.deepEqual([...buf], [1, 2, 3]);
  const remote = await load('https://ai-pose-gallery.pages.dev/img/a.png', signal);
  assert.deepEqual([...remote], [7, 7]);
});

const vite = await createServer({
  server: { middlewareMode: true, hmr: false, ws: false },
  optimizeDeps: { noDiscovery: true, include: [] },
  appType: 'custom',
});
after(() => vite.close());
const api = await vite.ssrLoadModule('/src/generation.ts');
const copy = await vite.ssrLoadModule('/src/generation-copy.ts');

test('frontend maps reference_host_not_allowed to its own message, not safety review', () => {
  assert.equal(
    api.generationErrorCodeForStatus(400, 'HTTP 400 · reference_host_not_allowed'),
    'referenceHostNotAllowed',
  );
  assert.equal(api.generationErrorCodeForStatus(400, 'safety rejected'), 'upstreamFailed');
  assert.match(copy.generationCopy.zh.referenceHostNotAllowed, /参考图来源不被本站后端允许/);
  assert.ok(copy.generationCopy.en.referenceHostNotAllowed);
});

test('frontend maps upstream errors to upstreamFailed (raw passthrough), not networkFailed', () => {
  assert.equal(api.generationErrorCodeForStatus(500, 'Flow RPC no media'), 'upstreamFailed');
  assert.equal(api.generationErrorCodeForStatus(503, ''), 'upstreamFailed');
  assert.equal(api.generationErrorCodeForStatus(401, ''), 'upstreamFailed');
  assert.equal(api.generationErrorCodeForStatus(403, ''), 'upstreamFailed');
});
