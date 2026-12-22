import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DescriptionStore, SEED_DESCRIPTIONS } from '../server/description-store.mjs';
import { analyzeImage, buildDescribeRequest, parseDescribeResult } from '../server/describe-provider.mjs';
import { createServer as createViteServer } from 'vite';

const vite = await createViteServer({
  server: { middlewareMode: true, hmr: false, ws: false },
  optimizeDeps: { noDiscovery: true, include: [] },
  appType: 'custom',
});
const { filterDescriptions } = await vite.ssrLoadModule('/src/description-library.ts');
after(() => vite.close());

const sharp = (await import('sharp')).default;
const pngBytes = await sharp({
  create: { width: 16, height: 24, channels: 3, background: { r: 200, g: 120, b: 40 } },
}).png().toBuffer();

test('description store seeds, CRUD and soft delete', () => {
  const dir = mkdtempSync(join(tmpdir(), 'opc-desc-'));
  const store = new DescriptionStore({ dataDir: dir });
  assert.equal(store.list().length, SEED_DESCRIPTIONS.length);
  assert.ok(store.list({ category: '身材' }).length >= 10);
  assert.ok(store.list({ keyword: 'curvy' }).length >= 1);
  const added = store.add({
    title: '测试描述', keywords: '测试 身材', category: '身材', tags: ['测试'],
    text: '身材匀称，腰线明显。',
  });
  assert.match(added.id, /^desc-/);
  assert.equal(store.update(added.id, { text: '身材丰满，曲线明显。' }).text, '身材丰满，曲线明显。');
  assert.equal(store.remove(added.id).enabled, false);
  assert.equal(store.list({ includeDisabled: false }).some((d) => d.id === added.id), false);
  assert.equal(store.update(added.id, { enabled: true }).enabled, true);
  assert.throws(() => store.add({ title: '', text: 'x' }), /title_required/);
  assert.throws(() => store.add({ title: 'x', text: '' }), /text_required/);
  store.close();
  // 删光种子后重开不复活（meta 标记）
  const reopened = new DescriptionStore({ dataDir: dir });
  for (const item of reopened.list()) reopened.remove(item.id);
  reopened.close();
  const again = new DescriptionStore({ dataDir: dir });
  assert.equal(again.list({ includeDisabled: false }).length, 0);
  again.close();
});

test('describe provider request/parse and upstream error verbatim', async () => {
  const request = buildDescribeRequest({ model: 'workbuddy/glm-5.3', imageBytes: pngBytes, mime: 'image/png' });
  assert.equal(request.model, 'workbuddy/glm-5.3');
  assert.match(request.messages[0].content[0].text, /身材/);
  assert.match(request.messages[0].content[1].image_url.url, /^data:image\/png;base64,/);
  assert.equal(parseDescribeResult({ choices: [{ message: { content: '  描述正文  ' } }] }), '描述正文');
  const ok = await analyzeImage({
    imageBytes: pngBytes, mime: 'image/png', baseUrl: 'http://vision.test/v1',
    apiKey: 'test-key', model: 'm',
    fetchImpl: async () => new Response(
      JSON.stringify({ choices: [{ message: { content: '身材高挑修长。' } }] }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    ),
  });
  assert.equal(ok, '身材高挑修长。');
  await assert.rejects(
    analyzeImage({
      imageBytes: pngBytes, baseUrl: 'http://vision.test/v1', apiKey: 'test-key', model: 'm',
      fetchImpl: async () => new Response(
        JSON.stringify({ error: { message: 'vision upstream exploded' } }),
        { status: 500, headers: { 'Content-Type': 'application/json' } },
      ),
    }),
    (error) => error.status === 500 && error.source === 'magpie' && /vision upstream exploded/.test(error.detail),
  );
});

test('frontend filterDescriptions search and category', () => {
  const items = [
    { id: 'a', title: '丰满', keywords: 'curvy', category: '身材', tags: [], text: '曲线明显', enabled: true },
    { id: 'b', title: '海边', keywords: '背景', category: '场景', tags: [], text: '沙滩', enabled: true },
    { id: 'c', title: '停用', keywords: '', category: '身材', tags: [], text: 'x', enabled: false },
  ];
  assert.equal(filterDescriptions(items, {}).length, 2);
  assert.equal(filterDescriptions(items, { keyword: 'curvy' }).length, 1);
  assert.equal(filterDescriptions(items, { category: '场景' }).length, 1);
});

// --- integration: mock vision + backend descriptions REST ---
let visionMode = 'ok';
const vision = createServer(async (req, res) => {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  res.setHeader('Content-Type', 'application/json');
  if (visionMode === 'fail') {
    res.statusCode = 500;
    res.end(JSON.stringify({ error: { message: 'mock vision down' } }));
    return;
  }
  res.end(JSON.stringify({
    choices: [{ message: { content: '身材高挑修长，肩线平直，腰肢细窄，双腿笔直修长。' } }],
  }));
});
await new Promise((r) => vision.listen(0, '127.0.0.1', r));
const visionPort = vision.address().port;

const dataDir = mkdtempSync(join(tmpdir(), 'opc-desc-data-'));
const serverPort = 18791;
const child = spawn(process.execPath, ['server/index.mjs'], {
  cwd: new URL('..', import.meta.url).pathname,
  env: {
    ...process.env,
    PORT: String(serverPort),
    FLOW2API_BASE_URL: 'http://127.0.0.1:9',
    GEMINI_API_KEY: 'test-gemini-key',
    OPC_SITE_PASSWORD: 'test-password',
    OPC_AUTH_SECRET: 'test-auth-secret',
    OPC_MCP_TOKEN: 'test-mcp-token',
    OPC_DATA_DIR: dataDir,
    OPC_DIST_DIR: dataDir,
    OPC_VISION_BASE_URL: `http://127.0.0.1:${visionPort}/v1`,
    OPC_VISION_API_KEY: 'test-vision-key',
    OPC_VISION_MODEL: 'workbuddy/glm-5.3',
  },
  stdio: ['ignore', 'pipe', 'pipe'],
});
after(() => { child.kill('SIGTERM'); vision.close(); });
const base = `http://127.0.0.1:${serverPort}`;
for (let i = 0; i < 50; i++) {
  try { if ((await fetch(`${base}/api/healthz`)).ok) break; } catch { /* wait */ }
  await new Promise((r) => setTimeout(r, 200));
}

test('descriptions REST auth, CRUD, analyze quota and refund', async () => {
  assert.equal((await fetch(`${base}/api/descriptions`)).status, 401);
  const login = await (await fetch(`${base}/api/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password: 'test-password' }),
  })).json();
  const auth = { Authorization: `Bearer ${login.token}`, 'Content-Type': 'application/json' };
  const list = await (await fetch(`${base}/api/descriptions`, { headers: auth })).json();
  assert.ok(list.items.length >= 10);
  assert.ok(list.categories.some((c) => c.category === '身材'));
  const created = await fetch(`${base}/api/descriptions`, {
    method: 'POST', headers: auth,
    body: JSON.stringify({ title: '集成描述', category: '身材', text: '身材匀称。' }),
  });
  assert.equal(created.status, 201);
  const item = await created.json();
  const patched = await (await fetch(`${base}/api/descriptions/${item.id}`, {
    method: 'PATCH', headers: auth, body: JSON.stringify({ title: '集成描述改' }),
  })).json();
  assert.equal(patched.title, '集成描述改');

  const form = new FormData();
  form.set('image', new Blob([pngBytes], { type: 'image/png' }), 'body.png');
  const analyzed = await fetch(`${base}/api/descriptions/analyze`, {
    method: 'POST', headers: { Authorization: auth.Authorization }, body: form,
  });
  assert.equal(analyzed.status, 200);
  const analyzedBody = await analyzed.json();
  assert.match(analyzedBody.text, /高挑修长/);
  assert.equal(analyzedBody.remaining, login.remaining - 1);

  visionMode = 'fail';
  const form2 = new FormData();
  form2.set('image', new Blob([pngBytes], { type: 'image/png' }), 'body.png');
  const failed = await fetch(`${base}/api/descriptions/analyze`, {
    method: 'POST', headers: { Authorization: auth.Authorization }, body: form2,
  });
  assert.equal(failed.status, 500);
  const failedBody = await failed.json();
  assert.equal(failedBody.error.source, 'magpie');
  assert.match(failedBody.error.detail, /mock vision down/);
  const stats = await (await fetch(`${base}/api/stats`, { headers: auth })).json();
  assert.equal(stats.remaining, login.remaining - 1, 'analyze failure refunds quota');
  visionMode = 'ok';

  const removed = await (await fetch(`${base}/api/descriptions/${item.id}`, {
    method: 'DELETE', headers: auth,
  })).json();
  assert.equal(removed.enabled, false);
});
