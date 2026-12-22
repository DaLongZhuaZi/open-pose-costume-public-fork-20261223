import { test, after, before } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  aspectRatioForSize,
  buildGeminiRequest,
  mapGeminiError,
  parseGeminiResult,
  signSiteToken,
  verifySiteToken,
} from '../server/site-provider.mjs';

test('aspect ratio mapping', () => {
  assert.equal(aspectRatioForSize('1024x1536'), '2:3');
  assert.equal(aspectRatioForSize('1536x1024'), '3:2');
  assert.equal(aspectRatioForSize('1024x1024'), '1:1');
  assert.equal(aspectRatioForSize('2048x2048'), '1:1');
  assert.equal(aspectRatioForSize('auto'), null);
});

test('gemini request shape: prompt first, inlineData webp, imageConfig', () => {
  const body = buildGeminiRequest({
    prompt: 'hello',
    size: '1024x1536',
    images: [Buffer.from([1, 2, 3])],
  });
  assert.equal(body.contents[0].parts[0].text, 'hello');
  assert.equal(body.contents[0].parts[1].inlineData.mimeType, 'image/webp');
  assert.equal(body.contents[0].parts[1].inlineData.data, Buffer.from([1, 2, 3]).toString('base64'));
  assert.deepEqual(body.generationConfig.responseModalities, ['IMAGE']);
  assert.equal(body.generationConfig.imageConfig.aspectRatio, '2:3');
  const auto = buildGeminiRequest({ prompt: 'x', size: 'auto', images: [] });
  assert.equal(auto.generationConfig.imageConfig, undefined);
});

test('gemini result parsing and error mapping', () => {
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47]).toString('base64');
  const payload = {
    candidates: [{ content: { parts: [{ text: 'ok' }, { inlineData: { mimeType: 'image/png', data: png } }] } }],
  };
  assert.equal(parseGeminiResult(payload), `data:image/png;base64,${png}`);
  assert.equal(parseGeminiResult({ candidates: [] }), null);
  assert.match(mapGeminiError(503, { error: { message: 'no token available' } }), /暂无可用 token/);
  assert.match(mapGeminiError(429, null), /限流/);
  assert.doesNotMatch(mapGeminiError(503, { error: { message: 'secret upstream detail' } }), /secret/);
});

test('site token sign/verify', () => {
  const token = signSiteToken('test-secret');
  assert.equal(verifySiteToken('test-secret', token), true);
  assert.equal(verifySiteToken('wrong-secret', token), false);
  assert.equal(verifySiteToken('test-secret', 'garbage'), false);
  assert.equal(verifySiteToken('', token), false);
});

// --- integration: mock flow2api + real server ---
const sharp = (await import('sharp')).default;
const pngBytes = await sharp({
  create: { width: 8, height: 8, channels: 3, background: { r: 200, g: 100, b: 50 } },
})
  .png()
  .toBuffer();
let mockMode = 'token-empty';
let lastUpstream = null;
const mock = createServer(async (req, res) => {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  lastUpstream = {
    url: req.url,
    keyHeader: req.headers['x-goog-api-key'],
    body: JSON.parse(Buffer.concat(chunks).toString('utf8')),
  };
  res.setHeader('Content-Type', 'application/json');
  if (mockMode === 'token-empty') {
    res.statusCode = 503;
    res.end(JSON.stringify({ error: { message: '没有可用的 Token 进行图片生成' } }));
  } else {
    res.end(
      JSON.stringify({
        candidates: [
          { content: { parts: [{ inlineData: { mimeType: 'image/png', data: pngBytes.toString('base64') } }] } },
        ],
      }),
    );
  }
});
await new Promise((r) => mock.listen(0, '127.0.0.1', r));
const mockPort = mock.address().port;

const serverPort = 18788;
const child = spawn(process.execPath, ['server/index.mjs'], {
  cwd: new URL('..', import.meta.url).pathname,
  env: {
    ...process.env,
    PORT: String(serverPort),
    FLOW2API_BASE_URL: `http://127.0.0.1:${mockPort}`,
    GEMINI_API_KEY: 'test-gemini-key',
    OPC_SITE_PASSWORD: 'test-password',
    OPC_AUTH_SECRET: 'test-auth-secret',
    OPC_DATA_DIR: mkdtempSync(join(tmpdir(), 'opc-site-test-')),
  },
  stdio: ['ignore', 'pipe', 'pipe'],
});
after(() => {
  child.kill('SIGTERM');
  mock.close();
});
const base = `http://127.0.0.1:${serverPort}`;
for (let i = 0; i < 50; i++) {
  try {
    const r = await fetch(`${base}/api/healthz`);
    if (r.ok) break;
  } catch { /* wait */ }
  await new Promise((r) => setTimeout(r, 200));
}

async function submitJob(token) {
  const form = new FormData();
  form.set('route', 'site');
  form.set('model', 'anything-frontend-sends');
  form.set('prompt', 'test prompt');
  form.set('size', '1024x1536');
  form.set('quality', 'auto');
  form.set('references', JSON.stringify([{ type: 'upload', field: 'upload-0', kind: 'costume' }]));
  form.set('upload-0', new Blob([pngBytes], { type: 'image/png' }), 'costume-upload');
  return fetch(`${base}/api/jobs`, {
    method: 'POST',
    headers: token ? { Authorization: `Bearer ${token}` } : {},
    body: form,
  });
}

async function pollJob(jobId, jobToken, token) {
  for (let i = 0; i < 50; i++) {
    const r = await fetch(`${base}/api/jobs/${jobId}`, {
      headers: { 'X-Job-Token': jobToken, Authorization: `Bearer ${token}` },
    });
    const payload = await r.json();
    if (['succeeded', 'failed'].includes(payload.status)) return payload;
    await new Promise((res) => setTimeout(res, 200));
  }
  throw new Error('job did not finish');
}

test('auth: jobs require login, wrong password rejected', async () => {
  assert.equal((await submitJob(null)).status, 401);
  assert.equal((await submitJob('bad-token')).status, 401);
  const wrong = await fetch(`${base}/api/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password: 'nope' }),
  });
  assert.equal(wrong.status, 401);
});

test('site job: token-pool 503 maps to Chinese detail, request shape correct', async () => {
  mockMode = 'token-empty';
  const login = await fetch(`${base}/api/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password: 'test-password' }),
  });
  assert.equal(login.status, 200);
  const { token } = await login.json();
  const submitted = await submitJob(token);
  assert.equal(submitted.status, 202);
  const { jobId, jobToken } = await submitted.json();
  const done = await pollJob(jobId, jobToken, token);
  assert.equal(done.status, 'failed');
  assert.match(done.error.detail, /暂无可用 token/);
  assert.equal(lastUpstream.url, '/v1beta/models/nano-banana-3:generateContent');
  assert.equal(lastUpstream.keyHeader, 'test-gemini-key');
  assert.equal(lastUpstream.body.contents[0].parts[0].text, 'test prompt');
  assert.equal(lastUpstream.body.contents[0].parts[1].inlineData.mimeType, 'image/webp');
  assert.equal(lastUpstream.body.generationConfig.imageConfig.aspectRatio, '2:3');
});

test('site job: success returns data URL; cancel endpoint works', async () => {
  mockMode = 'ok';
  const login = await fetch(`${base}/api/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password: 'test-password' }),
  });
  const { token } = await login.json();
  const submitted = await submitJob(token);
  const { jobId, jobToken } = await submitted.json();
  const done = await pollJob(jobId, jobToken, token);
  assert.equal(done.status, 'succeeded');
  assert.match(done.result, /^data:image\/png;base64,/);
  const cancelled = await fetch(`${base}/api/jobs/${jobId}`, {
    method: 'DELETE',
    headers: { 'X-Job-Token': jobToken, Authorization: `Bearer ${token}` },
  });
  assert.equal(cancelled.status, 202);
});
