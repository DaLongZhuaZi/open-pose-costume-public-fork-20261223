import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'vite';

const vite = await createServer({
  server: { middlewareMode: true, hmr: false, ws: false },
  optimizeDeps: { noDiscovery: true, include: [] },
  appType: 'custom',
});
const { defaultAssetTitle, isMineAsset } = await vite.ssrLoadModule('/src/asset-library.ts');
const { filterReferences } = await vite.ssrLoadModule('/src/library.ts');
after(() => vite.close());

test('default asset title and mine detection', () => {
  const now = new Date(2026, 11, 22);
  assert.equal(defaultAssetTitle('costume', 'zh', now), '我的服饰 12-22');
  assert.equal(defaultAssetTitle('pose', 'en', now), 'My pose 12-22');
  assert.equal(isMineAsset({ collection: 'mine', source: 'mcp' }), true);
  assert.equal(isMineAsset({ source: 'mcp' }), true);
  assert.equal(isMineAsset({ collection: 'custom', source: 'custom' }), false);
});

test('my-assets collection filter and keyword search', () => {
  const mine = {
    id: 'mcp-x', kind: 'costume', code: 'MCP-X',
    title: { zh: '红色连衣裙', en: 'Red dress' },
    category: { id: 'mine', zh: '我的素材', en: 'My assets' },
    series: { zh: '我的素材库', en: 'My asset library' },
    extended: false, source: 'mcp', collection: 'mine',
    keywords: { zh: '红色连衣裙 夏日', en: 'red dress summer' }, tags: [],
    variants: [{ id: 'mcp-x-front', angle: 'front', label: { zh: '正面', en: 'Front' }, thumbnail: '', image: '', original: '' }],
  };
  const builtin = { ...mine, id: 'spr-1', collection: undefined, source: 'upstream' };
  assert.deepEqual(filterReferences([mine, builtin], { collection: 'mine' }).map((i) => i.id), ['mcp-x']);
  assert.deepEqual(filterReferences([mine, builtin], { collection: 'builtin' }).map((i) => i.id), ['spr-1']);
  assert.equal(filterReferences([mine], { query: '我的素材' }).length, 1);
  assert.equal(filterReferences([mine], { query: '夏日' }).length, 1);
});

