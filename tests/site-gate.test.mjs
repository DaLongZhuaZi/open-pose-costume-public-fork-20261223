import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createSiteGate, GateError, isCaptchaQueueTimeout } from '../server/site-gate.mjs';

test('gate: only one concurrent, FIFO queue, position', async () => {
  const gate = createSiteGate({ maxConcurrent: 1, queueTimeoutMs: 5000 });
  const c1 = new AbortController();
  const c2 = new AbortController();
  const c3 = new AbortController();
  const release1 = await gate.acquire(c1.signal);
  let secondGranted = false;
  const p2 = gate.acquire(c2.signal).then((r) => { secondGranted = true; return r; });
  const p3 = gate.acquire(c3.signal);
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(secondGranted, false);
  assert.equal(gate.active, 1);
  assert.equal(gate.waiting, 2);
  assert.equal(gate.position(c2.signal), 1);
  assert.equal(gate.position(c3.signal), 2);
  release1();
  const release2 = await p2;
  assert.equal(secondGranted, true);
  assert.equal(gate.position(c3.signal), 1);
  release2();
  const release3 = await p3;
  release3();
  assert.equal(gate.active, 0);
});

test('gate: cancel queued rejects immediately, timeout rejects', async () => {
  const gate = createSiteGate({ maxConcurrent: 1, queueTimeoutMs: 60 });
  const release = await gate.acquire(new AbortController().signal);
  const queued = new AbortController();
  const cancelled = gate.acquire(queued.signal);
  queued.abort();
  await assert.rejects(cancelled, (e) => e instanceof GateError && e.code === 'cancelled');
  const timedOut = gate.acquire(new AbortController().signal);
  await assert.rejects(timedOut, (e) => e instanceof GateError && e.code === 'queue_timeout');
  release();
  assert.equal(isCaptchaQueueTimeout('生成失败: Browser captcha queue wait timeout'), true);
  assert.equal(isCaptchaQueueTimeout('no downloadable media'), false);
});

// --- integration: mock flow2api + real server ---
const sharp = (await import('sharp')).default;
const pngBytes = await sharp({
  create: { width: 8, height: 8, channels: 3, background: { r: 10, g: 120, b: 200 } },
}).png().toBuffer();
let mockMode = 'slow';
let mockCalls = 0;
let mockConcurrent = 0;
let mockMaxConcurrent = 0;
const mock = createServer(async (req, res) => {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  mockCalls++;
  mockConcurrent++;
  mockMaxConcurrent = Math.max(mockMaxConcurrent, mockConcurrent);
  res.setHeader('Content-Type', 'application/json');
  const finish = () => { mockConcurrent--; };
  if (mockMode === 'slow') {
    await new Promise((r) => setTimeout(r, 700));
    finish();
    res.end(JSON.stringify({
      candidates: [{ content: { parts: [{ inlineData: { mimeType: 'image/png', data: pngBytes.toString('base64') } }] } }],
    }));
  } else if (mockMode === 'captcha-once' && mockCalls === 1) {
    finish();
    res.statusCode = 500;
    res.end(JSON.stringify({ error: { message: '生成失败: Browser captcha queue wait timeout' } }));
  } else if (mockMode === 'captcha-always') {
    finish();
    res.statusCode = 500;
    res.end(JSON.stringify({ error: { message: '生成失败: Browser captcha queue wait timeout' } }));
  } else {
    finish();
    res.end(JSON.stringify({
      candidates: [{ content: { parts: [{ inlineData: { mimeType: 'image/png', data: pngBytes.toString('base64') } }] } }],
    }));
  }
});
await new Promise((r) => mock.listen(0, '127.0.0.1', r));
const serverPort = 18791;
const child = spawn(process.execPath, ['server/index.mjs'], {
  cwd: new URL('..', import.meta.url).pathname,
  env: {
    ...process.env,
    PORT: String(serverPort),
    FLOW2API_BASE_URL: `http://127.0.0.1:${mock.address().port}`,
    GEMINI_API_KEY: 'test-gemini-key',
    OPC_SITE_PASSWORD: 'test-password',
    OPC_AUTH_SECRET: 'test-auth-secret',
    OPC_DATA_DIR: mkdtempSync(join(tmpdir(), 'opc-gate-test-')),
    OPC_CAPTCHA_RETRY_DELAY_MS: '50',
  },
  stdio: ['ignore', 'pipe', 'pipe'],
});
after(() => { child.kill('SIGTERM'); mock.close(); });
const base = `http://127.0.0.1:${serverPort}`;
let token = '';
async function ensureToken() {
  if (token) return token;
  for (let i = 0; i < 50; i++) {
    try { const r = await fetch(`${base}/api/healthz`); if (r.ok) break; } catch { /* wait */ }
    await new Promise((r) => setTimeout(r, 200));
  }
  const login = await fetch(`${base}/api/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password: 'test-password' }),
  });
  token = (await login.json()).token;
  return token;
}

async function submitJob() {
  await ensureToken();
  const form = new FormData();
  form.set('route', 'site');
  form.set('model', 'nano-banana-3');
  form.set('prompt', 'extract');
  form.set('size', '1024x1536');
  form.set('quality', 'auto');
  form.set('references', JSON.stringify([{ type: 'upload', field: 'upload-0', kind: 'pose' }]));
  form.set('upload-0', new Blob([pngBytes], { type: 'image/png' }), 'pose-upload');
  const r = await fetch(`${base}/api/jobs`, {
    method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: form,
  });
  assert.equal(r.status, 202);
  return r.json();
}
async function getJob(job) {
  const r = await fetch(`${base}/api/jobs/${job.jobId}`, {
    headers: { 'X-Job-Token': job.jobToken, Authorization: `Bearer ${token}` },
  });
  return r.json();
}
async function pollDone(job) {
  for (let i = 0; i < 60; i++) {
    const payload = await getJob(job);
    if (['succeeded', 'failed'].includes(payload.status)) return payload;
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error('job did not finish');
}

test('integration: two site jobs run serially, second queued, cancel queued works', async () => {
  mockMode = 'slow'; mockCalls = 0; mockMaxConcurrent = 0;
  const first = await submitJob();
  const second = await submitJob();
  const third = await submitJob();
  await new Promise((r) => setTimeout(r, 250));
  const secondState = await getJob(second);
  assert.equal(secondState.status, 'queued');
  assert.ok(secondState.queuePosition >= 1);
  // 取消排队中的第三个：立即生效，不进上游。
  const cancelled = await fetch(`${base}/api/jobs/${third.jobId}`, {
    method: 'DELETE',
    headers: { 'X-Job-Token': third.jobToken, Authorization: `Bearer ${token}` },
  });
  assert.equal(cancelled.status, 202);
  const [firstDone, secondDone, thirdDone] = await Promise.all([
    pollDone(first), pollDone(second), pollDone(third),
  ]);
  assert.equal(firstDone.status, 'succeeded');
  assert.equal(secondDone.status, 'succeeded');
  assert.equal(thirdDone.status, 'failed');
  assert.equal(thirdDone.error.message, 'cancelled');
  assert.equal(mockMaxConcurrent, 1);
  assert.equal(mockCalls, 2);
});

test('integration: captcha timeout auto-retries once then succeeds', async () => {
  mockMode = 'captcha-once'; mockCalls = 0;
  const job = await submitJob();
  const done = await pollDone(job);
  assert.equal(done.status, 'succeeded');
  assert.equal(mockCalls, 2);
  assert.equal(done.attempt, 2);
});

test('integration: captcha timeout twice passes upstream raw detail through', async () => {
  mockMode = 'captcha-always'; mockCalls = 0;
  const job = await submitJob();
  const done = await pollDone(job);
  assert.equal(done.status, 'failed');
  assert.equal(mockCalls, 2);
  assert.equal(done.error.detail, '生成失败: Browser captcha queue wait timeout');
  assert.equal(done.error.source, 'flow2api');
  assert.equal(done.error.status, 500);
});
