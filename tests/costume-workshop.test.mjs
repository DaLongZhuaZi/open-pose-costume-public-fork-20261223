import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createServer as createViteServer } from 'vite';
import { parseCostumeComponents, COSTUME_COMPONENTS_PROMPT } from '../server/describe-provider.mjs';

const vite = await createViteServer({
  server: { middlewareMode: true, hmr: false, ws: false },
  optimizeDeps: { noDiscovery: true, include: [] },
  appType: 'custom',
});
const workshop = await vite.ssrLoadModule('/src/costume-workshop.ts');
const { workshopCopy } = await vite.ssrLoadModule('/src/costume-workshop-ui.tsx');
after(() => vite.close());

test('component list parsing tolerates code fences, dedupes and caps', () => {
  const text = '```json\n[{"type":"外套","label":"米色风衣","description":"长款"},'
    + '{"type":"怪类型","label":"粉色半裙","description":""},'
    + '{"type":"外套","label":"米色风衣","description":"重复"},'
    + '{"type":"鞋履","label":"","description":"无名"}]\n```';
  const rows = parseCostumeComponents(text);
  assert.equal(rows.length, 2);
  assert.deepEqual(rows[0], { type: '外套', label: '米色风衣', description: '长款' });
  assert.equal(rows[1].type, '其他');
  assert.deepEqual(parseCostumeComponents('没有组件'), []);
  assert.match(COSTUME_COMPONENTS_PROMPT, /JSON/);
});

test('decompose state machine: select, extract pending skips success, save-all scope', () => {
  let list = workshop.componentsFromAnalysis([
    { type: '外套', label: '风衣', description: '' },
    { type: '下装', label: '半裙', description: '' },
    { type: '鞋履', label: '白鞋', description: '' },
  ]);
  assert.equal(workshop.selectedComponentCount(list), 3);
  list = workshop.componentToggled(list, list[2].id);
  assert.equal(workshop.pendingComponents(list).length, 2);
  list = workshop.componentRenamed(list, list[0].id, '米色长风衣');
  assert.equal(list[0].label, '米色长风衣');
  list = workshop.componentStarted(list, list[0].id, 1000);
  list = workshop.componentPhase(list, list[0].id, 'queued', 1);
  assert.equal(list[0].phase, 'queued');
  assert.equal(workshop.anyComponentRunning(list), true);
  list = workshop.componentSucceeded(list, list[0].id, 61000);
  list = workshop.componentFailed(list, list[1].id, 'flow2api 上游错误 HTTP 500：boom', 20000);
  // 已成功不重复跑，失败可重试，未勾选不跑
  assert.deepEqual(workshop.pendingComponents(list).map((c) => c.label), ['半裙']);
  assert.deepEqual(workshop.unsavedComponents(list).map((c) => c.label), ['米色长风衣']);
  list = workshop.componentSaved(list, list[0].id, 'mcp-x');
  assert.equal(workshop.unsavedComponents(list).length, 0);
  list = workshop.componentRemoved(list, list[1].id);
  assert.equal(list.length, 2);
  assert.match(workshop.componentExtractionPrompt(list[0]), /ONLY this single clothing item/);
});

test('fusion list: add dedupe cap, move, remove, ready range, prompt', () => {
  let list = [];
  for (let i = 1; i <= 9; i++)
    list = workshop.fusionAdd(list, { id: `item-${i}`, title: `单品${i}`, thumbnail: '' });
  assert.equal(list.length, workshop.FUSION_MAX);
  list = workshop.fusionAdd(list, { id: 'item-1', title: '重复', thumbnail: '' });
  assert.equal(list.length, workshop.FUSION_MAX);
  assert.equal(workshop.fusionReady(list), true);
  list = workshop.fusionMove(list, 'item-2', -1);
  assert.equal(list[0].id, 'item-2');
  list = workshop.fusionMove(list, 'item-2', -1);
  assert.equal(list[0].id, 'item-2');
  list = workshop.fusionRemove(list, 'item-2');
  assert.equal(list.length, workshop.FUSION_MAX - 1);
  assert.equal(workshop.fusionReady(list.slice(0, 1)), false);
  const prompt = workshop.fusionPrompt(list.slice(0, 2), '秋冬通勤', 'zh');
  assert.match(prompt, /完整穿搭套装/);
  assert.match(prompt, /秋冬通勤/);
  assert.match(prompt, /不出现人物/);
});

test('workshop copy quota and bottom nav has five items including workshop', () => {
  assert.match(workshopCopy.zh.recognizeQuota, /1 次/);
  assert.match(workshopCopy.zh.extractQuota(3), /3 件/);
  assert.match(workshopCopy.zh.fuseQuota, /1 次/);
  const app = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8');
  const nav = app.slice(app.indexOf('mobile-bottom-nav'), app.indexOf('</nav>', app.indexOf('mobile-bottom-nav')));
  assert.equal((nav.match(/<button/g) || []).length, 5);
  assert.match(nav, /workshopCopy/);
  const css = readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8');
  assert.match(css, /\.mobile-bottom-nav \{ grid-template-columns: repeat\(5, minmax\(0, 1fr\)\); \}/);
});
