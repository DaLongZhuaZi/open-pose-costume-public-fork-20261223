import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'vite';

const vite = await createServer({
  server: { middlewareMode: true, hmr: false, ws: false },
  optimizeDeps: { noDiscovery: true, include: [] },
  appType: 'custom',
});
const api = await vite.ssrLoadModule('/src/generation.ts');
after(() => vite.close());

test('auth token priority: site token first, then site config apiKey', () => {
  assert.equal(api.resolveAuthToken(' site-token ', 'config-key'), 'site-token');
  assert.equal(api.resolveAuthToken('', ' config-key '), 'config-key');
  assert.equal(api.resolveAuthToken('  ', ''), '');
});

test('401 distinguishes not logged in from invalid token', () => {
  assert.equal(api.authErrorCode(401, false), 'login_required');
  assert.equal(api.authErrorCode(401, true), 'token_invalid');
  assert.equal(api.authErrorCode(500, true), '');
});

test('verifySiteToken checks stats and stores token on success', async () => {
  const store = new Map();
  globalThis.localStorage = {
    getItem: (k) => store.get(k) ?? null,
    setItem: (k, v) => store.set(k, v),
    removeItem: (k) => store.delete(k),
  };
  let seenAuth = '';
  const okFetch = async (url, init) => {
    assert.match(String(url), /\/stats$/);
    seenAuth = init.headers.Authorization;
    return { ok: true, status: 200, json: async () => ({ remaining: 42, dailyLimit: 100 }) };
  };
  const stats = await api.verifySiteToken(' pasted-token ', okFetch);
  assert.equal(stats.remaining, 42);
  assert.equal(seenAuth, 'Bearer pasted-token');
  assert.equal(store.get(api.SITE_TOKEN_KEY), 'pasted-token');
});

test('verifySiteToken rejects invalid token with server detail, stores nothing', async () => {
  const store = new Map();
  globalThis.localStorage = {
    getItem: (k) => store.get(k) ?? null,
    setItem: (k, v) => store.set(k, v),
    removeItem: (k) => store.delete(k),
  };
  const badFetch = async () => ({
    ok: false,
    status: 401,
    json: async () => ({ error: { detail: '登录已过期，请重新登录' } }),
  });
  await assert.rejects(api.verifySiteToken('bad-token', badFetch), (err) => {
    assert.equal(err.code, 'token_invalid');
    assert.match(err.message, /登录已过期/);
    return true;
  });
  assert.equal(store.size, 0);
  await assert.rejects(api.verifySiteToken('  ', badFetch), (err) => err.code === 'login_required');
});
