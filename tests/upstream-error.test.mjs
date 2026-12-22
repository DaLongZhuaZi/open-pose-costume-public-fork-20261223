import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { sanitizeUpstreamDetail, upstreamErrorDetail } from '../server/upstream-error.mjs';
import { createServer as createViteServer } from 'vite';

test('upstream raw message passes through verbatim (500/503/400)', () => {
  assert.equal(
    upstreamErrorDetail({ status: 500, payload: { error: { message: '生成失败: Flow frontend image RPC returned no downloadable media' } } }),
    '生成失败: Flow frontend image RPC returned no downloadable media',
  );
  assert.equal(
    upstreamErrorDetail({ status: 503, payload: { error: { message: '没有可用的 Token 进行图片生成' } } }),
    '没有可用的 Token 进行图片生成',
  );
  assert.equal(
    upstreamErrorDetail({ status: 400, payload: { error: { message: 'safety rejected: person' } } }),
    'safety rejected: person',
  );
  assert.equal(upstreamErrorDetail({ status: 502, payload: null, text: 'Bad Gateway from upstream' }), 'Bad Gateway from upstream');
  assert.equal(upstreamErrorDetail({ status: 504, statusText: 'Gateway Timeout' }), 'HTTP 504 Gateway Timeout');
});

test('sanitize strips keys/tokens/cookies/long base64 and truncates to 500', () => {
  const secret = 'my-secret-key-value';
  const long = 'A'.repeat(200);
  const out = sanitizeUpstreamDetail(
    `failed key=${secret} Authorization: Bearer abc.def token=xyz cookie=session=1 sk-1234567890 ${long} data:image/png;base64,${long} https://x.test/?api_key=${secret}`,
    [secret],
  );
  assert.ok(!out.includes(secret));
  assert.ok(!out.includes('abc.def'));
  assert.ok(!out.includes('sk-1234567890'));
  assert.ok(!out.includes(long));
  assert.ok(sanitizeUpstreamDetail('x'.repeat(900)).length <= 500);
});

const vite = await createViteServer({
  root: new URL('..', import.meta.url).pathname,
  logLevel: 'error',
  server: { middlewareMode: true, hmr: false, ws: false },
  optimizeDeps: { noDiscovery: true, include: [] },
  appType: 'custom',
});
after(() => vite.close());
const api = await vite.ssrLoadModule('/src/generation.ts');

test('frontend formats upstream error with source label and raw text', () => {
  const error = new api.ImageGenerationError('upstreamFailed', 'Flow RPC no media', 'flow2api', 500);
  assert.equal(
    api.formatGenerationError('zh', error, '自编文案'),
    'flow2api 上游错误 HTTP 500：Flow RPC no media',
  );
  assert.equal(
    api.formatGenerationError('en', error, 'invented'),
    'flow2api upstream error HTTP 500: Flow RPC no media',
  );
  const local = new api.ImageGenerationError('providerFailed', '今日本站生成额度已用完', 'site', 429);
  assert.equal(api.formatGenerationError('zh', local, '自编文案'), '本站错误：今日本站生成额度已用完');
});

test('history error formatting keeps upstream raw text', () => {
  assert.equal(
    api.formatHistoryError('zh', { message: 'provider_failed', detail: '没有可用的 Token', source: 'flow2api', status: 503 }),
    'flow2api 上游错误 HTTP 503：没有可用的 Token',
  );
  assert.equal(
    api.formatHistoryError('zh', { message: 'daily_limit_reached', detail: '额度已用完', source: 'site', status: 429 }),
    '本站错误：额度已用完',
  );
  // 旧记录无 source 时原样展示 detail
  assert.equal(api.formatHistoryError('zh', { message: 'provider_failed', detail: '旧文案' }), '旧文案');
});
