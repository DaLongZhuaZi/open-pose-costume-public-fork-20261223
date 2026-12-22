import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { HistoryStore, shanghaiDayStart } from '../server/history-store.mjs';

const pngDataUrl = `data:image/png;base64,${Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]).toString('base64')}`;
const tmp = () => mkdtempSync(join(tmpdir(), 'opc-history-test-'));
let seq = 0;
const meta = (over = {}) => ({
  id: `00000000-0000-4000-8000-${String(++seq).padStart(12, '0')}`,
  route: 'site',
  model: 'nano-banana-3',
  prompt: 'p',
  refs: [{ kind: 'costume', id: 'SPR-0001', type: 'url' }],
  size: '1024x1536',
  quality: 'auto',
  createdAt: Date.now(),
  ...over,
});

test('store: insert/status/result file/list/stats/delete/export', async () => {
  const store = new HistoryStore({ dataDir: tmp(), dailyLimit: 10 });
  const a = meta();
  store.insert(a);
  assert.equal(store.remaining(), 9); // 进行中计额度
  store.updateStatus(a.id, 'generating', { attempt: 1 });
  await store.saveResult(a.id, pngDataUrl);
  store.updateStatus(a.id, 'succeeded');
  const listed = store.list({ page: 1, limit: 20 });
  assert.equal(listed.total, 1);
  assert.equal(listed.items[0].status, 'succeeded');
  assert.equal(listed.items[0].hasImage, true);
  assert.deepEqual(listed.items[0].references, a.refs);
  assert.ok(listed.items[0].expiresAt > listed.items[0].createdAt);
  const image = store.image(a.id);
  assert.equal(image.mime, 'image/png');
  assert.ok(image.bytes.length > 0);
  const stats = store.stats();
  assert.equal(stats.today, 1);
  assert.equal(stats.succeeded, 1);
  assert.equal(stats.remaining, 9);
  assert.equal(stats.routes.site, 1);
  assert.equal(store.exportAll().total, 1);
  // 终态不被取消覆盖
  assert.equal(store.updateStatus(a.id, 'cancelled'), false);
  assert.equal(store.list({}).items[0].status, 'succeeded');
  assert.equal(store.delete(a.id), true);
  assert.equal(store.list({}).total, 0);
  assert.equal(store.image(a.id), null);
  store.close();
});

test('quota: failed/cancelled refund, atomflow not counted', () => {
  const store = new HistoryStore({ dataDir: tmp(), dailyLimit: 2 });
  const a = meta(); store.insert(a);
  const b = meta(); store.insert(b);
  assert.equal(store.remaining(), 0);
  store.updateStatus(a.id, 'failed', { errorCode: 'provider_failed', errorDetail: 'x' });
  assert.equal(store.remaining(), 1); // 失败回补
  store.updateStatus(b.id, 'cancelled');
  assert.equal(store.remaining(), 2); // 取消回补
  const c = meta({ route: 'atomflow' }); store.insert(c);
  assert.equal(store.remaining(), 2); // 非 site 不计
  const stats = store.stats();
  assert.equal(stats.failed, 1);
  assert.equal(stats.cancelled, 1);
  store.close();
});

test('restart: unfinished jobs marked interrupted, quota refunded', () => {
  const dir = tmp();
  const first = new HistoryStore({ dataDir: dir, dailyLimit: 5 });
  const a = meta(); first.insert(a);
  first.updateStatus(a.id, 'generating');
  first.close();
  const second = new HistoryStore({ dataDir: dir, dailyLimit: 5 });
  const item = second.list({}).items[0];
  assert.equal(item.status, 'failed');
  assert.equal(item.error.message, 'interrupted');
  assert.equal(second.remaining(), 5);
  second.close();
});

test('cleanup: retention, max records, max bytes delete oldest finished', async () => {
  const dir = tmp();
  const store = new HistoryStore({ dataDir: tmp(), maxRecords: 2, maxBytes: 10 });
  const old = meta({ createdAt: Date.now() - 100 * 24 * 3600 * 1000 });
  store.insert(old); store.updateStatus(old.id, 'failed');
  assert.equal(store.cleanup(), 1); // 超 90 天
  for (let i = 0; i < 3; i++) {
    const m = meta({ createdAt: Date.now() + i });
    store.insert(m);
    await store.saveResult(m.id, pngDataUrl); // 7 字节
    store.updateStatus(m.id, 'succeeded');
  }
  store.cleanup();
  assert.ok(store.list({}).total <= 2);
  assert.ok(store.stats().totalBytes <= 10);
  store.close();
  assert.ok(existsSync(dir));
});

test('shanghai day start is +08 midnight', () => {
  const start = shanghaiDayStart(Date.parse('2026-12-22T20:00:00+08:00'));
  assert.equal(new Date(start).toISOString(), '2026-12-21T16:00:00.000Z');
});

// --- integration: quota 429 + history/stats API auth ---
const sharp = (await import('sharp')).default;
const pngBytes = await sharp({ create: { width: 8, height: 8, channels: 3, background: { r: 1, g: 2, b: 3 } } }).png().toBuffer();
let mockMode = 'fail';
const mock = createServer(async (req, res) => {
  for await (const _ of req) { /* drain */ }
  res.setHeader('Content-Type', 'application/json');
  if (mockMode === 'fail') {
    res.statusCode = 503;
    res.end(JSON.stringify({ error: { message: 'no token' } }));
  } else {
    res.end(JSON.stringify({ candidates: [{ content: { parts: [{ inlineData: { mimeType: 'image/png', data: pngBytes.toString('base64') } }] } }] }));
  }
});
await new Promise((r) => mock.listen(0, '127.0.0.1', r));
const serverPort = 18789;
const child = spawn(process.execPath, ['server/index.mjs'], {
  cwd: new URL('..', import.meta.url).pathname,
  env: {
    ...process.env,
    PORT: String(serverPort),
    FLOW2API_BASE_URL: `http://127.0.0.1:${mock.address().port}`,
    GEMINI_API_KEY: 'test-key',
    OPC_SITE_PASSWORD: 'test-password',
    OPC_AUTH_SECRET: 'test-secret',
    OPC_DATA_DIR: tmp(),
    OPC_DAILY_LIMIT: '1',
  },
  stdio: ['ignore', 'pipe', 'pipe'],
});
after(() => { child.kill('SIGTERM'); mock.close(); });
const base = `http://127.0.0.1:${serverPort}`;
for (let i = 0; i < 50; i++) {
  try { if ((await fetch(`${base}/api/healthz`)).ok) break; } catch { /* wait */ }
  await new Promise((r) => setTimeout(r, 200));
}
async function login() {
  const r = await fetch(`${base}/api/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password: 'test-password' }),
  });
  assert.equal(r.status, 200);
  return r.json();
}
async function submit(token) {
  const form = new FormData();
  form.set('route', 'site'); form.set('model', 'm'); form.set('prompt', 'p');
  form.set('size', '1024x1536'); form.set('quality', 'auto');
  form.set('references', JSON.stringify([{ type: 'upload', field: 'upload-0', kind: 'costume', id: 'SPR-0001' }]));
  form.set('upload-0', new Blob([pngBytes], { type: 'image/png' }), 'x');
  return fetch(`${base}/api/jobs`, { method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: form });
}
async function poll(jobId, jobToken, token) {
  for (let i = 0; i < 50; i++) {
    const payload = await (await fetch(`${base}/api/jobs/${jobId}`, {
      headers: { 'X-Job-Token': jobToken, Authorization: `Bearer ${token}` },
    })).json();
    if (['succeeded', 'failed'].includes(payload.status)) return payload;
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error('timeout');
}

test('api: history/stats require auth; failed job in history, quota refunded', async () => {
  assert.equal((await fetch(`${base}/api/history`)).status, 401);
  assert.equal((await fetch(`${base}/api/stats`)).status, 401);
  assert.equal((await fetch(`${base}/api/history/export`)).status, 401);
  const { token, remaining } = await login();
  assert.equal(remaining, 1);
  mockMode = 'fail';
  const submitted = await submit(token);
  assert.equal(submitted.status, 202);
  const { jobId, jobToken } = await submitted.json();
  assert.equal((await poll(jobId, jobToken, token)).status, 'failed');
  const auth = { Authorization: `Bearer ${token}` };
  const history = await (await fetch(`${base}/api/history?page=1&limit=20`, { headers: auth })).json();
  assert.equal(history.total, 1);
  assert.equal(history.items[0].status, 'failed');
  assert.equal(history.items[0].error.detail, 'no token');
  assert.equal(history.items[0].error.source, 'flow2api');
  assert.equal(history.items[0].error.status, 503);
  assert.deepEqual(history.items[0].references, [{ kind: 'costume', id: 'SPR-0001', type: 'upload' }]);
  const stats = await (await fetch(`${base}/api/stats`, { headers: auth })).json();
  assert.equal(stats.failed, 1);
  assert.equal(stats.remaining, 1); // 失败不扣
  const exported = await (await fetch(`${base}/api/history/export`, { headers: auth })).json();
  assert.equal(exported.total, 1);
  const del = await fetch(`${base}/api/history/${jobId}`, { method: 'DELETE', headers: auth });
  assert.equal(del.status, 200);
  assert.equal((await (await fetch(`${base}/api/history`, { headers: auth })).json()).total, 0);
});

test('api: success consumes quota, next submit 429, image served', async () => {
  const { token } = await login();
  mockMode = 'ok';
  const submitted = await submit(token);
  assert.equal(submitted.status, 202);
  const { jobId, jobToken, remaining } = await submitted.json();
  assert.equal(remaining, 0);
  assert.equal((await poll(jobId, jobToken, token)).status, 'succeeded');
  const over = await submit(token);
  assert.equal(over.status, 429);
  assert.match((await over.json()).error.detail, /额度已用完/);
  const auth = { Authorization: `Bearer ${token}` };
  const image = await fetch(`${base}/api/history/${jobId}/image`, { headers: auth });
  assert.equal(image.status, 200);
  assert.match(image.headers.get('content-type'), /image\/png/);
  assert.ok((await image.arrayBuffer()).byteLength > 0);
  assert.equal((await fetch(`${base}/api/history/${jobId}/image`)).status, 401);
  const stats = await (await fetch(`${base}/api/stats`, { headers: auth })).json();
  assert.equal(stats.succeeded, 1);
  assert.equal(stats.remaining, 0);
});
