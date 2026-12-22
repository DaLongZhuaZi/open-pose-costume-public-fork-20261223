import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createServer as createViteServer } from 'vite';
import {
  parseCostumeComponents, COSTUME_COMPONENTS_PROMPT,
  buildCostumeComponentsPrompt, costumeScopeActive,
  filterComponentsByScope, normalizeCostumeScope,
} from '../server/describe-provider.mjs';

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

test('workshop copy quota and bottom nav has six items including workshop and gallery', () => {
  assert.match(workshopCopy.zh.recognizeQuota, /1 次/);
  assert.match(workshopCopy.zh.extractQuota(3), /3 件/);
  assert.match(workshopCopy.zh.fuseQuota, /1 次/);
  const app = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8');
  const nav = app.slice(app.indexOf('mobile-bottom-nav'), app.indexOf('</nav>', app.indexOf('mobile-bottom-nav')));
  assert.equal((nav.match(/<button/g) || []).length, 6);
  assert.match(nav, /galleryCopy\[lang\]\.title/);
  assert.match(nav, /workshopsCopy\[lang\]\.title/);
  const css = readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8');
  assert.match(css, /\.mobile-bottom-nav \{ grid-template-columns: repeat\(6, minmax\(0, 1fr\)\);/);
});

test('partial fusion: part list logic, ready gate, prompt takes only named parts', () => {
  let list = [
    { id: 'a', title: '白上衣粉裙套装', thumbnail: '' },
    { id: 'b', title: '蓝裙套装', thumbnail: '' },
  ];
  // 部分融合：没填取用部分且无补充描述不可提交；补充描述说明也可提交
  assert.equal(workshop.fusionReady(list, 'partial'), false);
  assert.equal(workshop.fusionReady(list, 'partial', '取图1上衣图2裙子'), true);
  assert.equal(workshop.fusionReady(list, 'set'), true);
  list = workshop.fusionSetPart(list, 'a', '上衣');
  list = workshop.fusionSetPart(list, 'b', '裙子');
  assert.equal(workshop.fusionHasPart(list), true);
  assert.equal(workshop.fusionReady(list, 'partial'), true);
  assert.equal(workshop.fusionReady(list.slice(0, 1), 'partial'), false);
  const zh = workshop.fusionPrompt(list, '融合成连衣裙', 'zh', 'partial');
  assert.match(zh, /图1（白上衣粉裙套装）：只取「上衣」/);
  assert.match(zh, /图2（蓝裙套装）：只取「裙子」/);
  assert.match(zh, /未指定的部分一律不要带入/);
  assert.match(zh, /融合成连衣裙/);
  assert.doesNotMatch(zh, /不要把多件融成一件/);
  // 留空整件取用
  const whole = workshop.fusionPrompt([{ ...list[0], part: '' }, list[1]], '', 'zh', 'partial');
  assert.match(whole, /图1（白上衣粉裙套装）：整件取用/);
  const en = workshop.fusionPrompt(list, '', 'en', 'partial');
  assert.match(en, /Image 1 \(白上衣粉裙套装\): take ONLY "上衣"/);
  assert.match(en, /nothing unspecified may appear/);
  // 套装陈列提示词不变
  assert.match(workshop.fusionPrompt(list, '', 'zh', 'set'), /不要把多件融成一件/);
  assert.match(workshopCopy.zh.fusionModePartial, /融合成新款/);
  assert.match(workshopCopy.en.partLabel, /Take part/);
});

test('decompose scope: payload assembly, prompt scoping, type filter, empty result', () => {
  // 前端 scope 拼装：全部不传，chips 多选保序，文本截断去空
  assert.equal(workshop.buildScopePayload([], ''), undefined);
  assert.equal(workshop.buildScopePayload([], '  '), undefined);
  assert.deepEqual(
    workshop.buildScopePayload(['上衣', '配饰'], ' 只看红色 '),
    { categories: ['上衣', '配饰'], text: '只看红色' },
  );
  let cats = workshop.toggleScopeCategory([], '配饰');
  cats = workshop.toggleScopeCategory(cats, '上衣');
  assert.deepEqual(cats, ['上衣', '配饰']);
  assert.deepEqual(workshop.toggleScopeCategory(cats, '上衣'), ['配饰']);

  // 后端归一化：JSON 字符串（multipart）/对象/纯文本/非法类别清洗
  assert.deepEqual(
    normalizeCostumeScope('{"categories":["上衣","鞋子","上衣"],"text":" 红色 "}'),
    { categories: ['上衣'], text: '红色' },
  );
  assert.deepEqual(normalizeCostumeScope('只看下半身'), { categories: [], text: '只看下半身' });
  assert.deepEqual(normalizeCostumeScope(undefined), { categories: [], text: '' });
  assert.equal(costumeScopeActive({ categories: [], text: '' }), false);
  assert.equal(costumeScopeActive({ categories: ['下装'], text: '' }), true);

  // 提示词：全部走原提示词；指定范围只识别指定部分、不存在返回空数组
  assert.equal(buildCostumeComponentsPrompt(undefined), COSTUME_COMPONENTS_PROMPT);
  const scoped = buildCostumeComponentsPrompt({ categories: ['上衣'], text: '只解析红色连衣裙和帽子' });
  assert.match(scoped, /只识别用户指定的部分/);
  assert.match(scoped, /类别：上衣/);
  assert.match(scoped, /只解析红色连衣裙和帽子/);
  assert.match(scoped, /范围外的服装.*一律忽略/);
  assert.match(scoped, /直接输出空数组 \[\]/);
  assert.match(buildCostumeComponentsPrompt({ categories: ['配饰'], text: '' }), /含包袋、帽子/);

  // 纯 chips 硬过滤（配饰含包袋/帽子），有自由文本不硬过滤
  const rows = [
    { type: '上衣', label: '白上衣', description: '' },
    { type: '下装', label: '粉裙', description: '' },
    { type: '包袋', label: '草编包', description: '' },
    { type: '连衣裙', label: '红裙', description: '' },
  ];
  assert.deepEqual(
    filterComponentsByScope(rows, { categories: ['上衣'], text: '' }).map((r) => r.label),
    ['白上衣'],
  );
  assert.deepEqual(
    filterComponentsByScope(rows, { categories: ['配饰'], text: '' }).map((r) => r.label),
    ['草编包'],
  );
  assert.equal(filterComponentsByScope(rows, { categories: ['上衣'], text: '红色连衣裙' }).length, 4);
  assert.equal(filterComponentsByScope(rows, undefined).length, 4);

  // 空清单：模型返回 [] 解析为空，前端有未找到提示文案
  assert.deepEqual(parseCostumeComponents('[]'), []);
  assert.match(workshopCopy.zh.scopeNotFound, /未找到指定范围/);
  assert.match(workshopCopy.en.scopeNotFound, /No garment found/);
  assert.match(workshopCopy.zh.scopeLabel, /解析范围/);
});

test('manual component add: name required, type whitelist, extractable', () => {
  let list = workshop.componentsFromAnalysis([{ type: '上衣', label: '白上衣', description: '' }]);
  list = workshop.componentAdded(list, ' 红色连衣裙 ', '连衣裙');
  assert.equal(list.length, 2);
  assert.equal(list[1].label, '红色连衣裙');
  assert.equal(list[1].type, '连衣裙');
  assert.equal(list[1].selected, true);
  // 手动项进待提取清单，可直接提取
  assert.deepEqual(workshop.pendingComponents(list).map((c) => c.label), ['白上衣', '红色连衣裙']);
  assert.match(workshop.componentExtractionPrompt(list[1]), /红色连衣裙/);
  // 空名不添加，非法类型归其他
  assert.equal(workshop.componentAdded(list, '  ', '上衣').length, 2);
  assert.equal(workshop.manualComponent('腰带', '怪类型').type, '其他');
  assert.equal(workshop.manualComponent('', '上衣'), null);
});
