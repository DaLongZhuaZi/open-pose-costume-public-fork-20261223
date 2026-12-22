import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'vite';
import { composePrompt, dimensionPrompt as mcpDimensionPrompt, TOOL_DEFINITIONS } from '../server/mcp-core.mjs';

const vite = await createServer({
  server: { middlewareMode: true, hmr: false, ws: false },
  optimizeDeps: { noDiscovery: true, include: [] },
  appType: 'custom',
});
const api = await vite.ssrLoadModule('/src/generation.ts');
const workshops = await vite.ssrLoadModule('/src/workshops.ts');
const costumeWorkshop = await vite.ssrLoadModule('/src/costume-workshop.ts');
after(() => vite.close());

const refs = ['pose', 'costume', 'character'].map((kind) => ({
  kind,
  title: { zh: kind, en: kind },
  keywords: { zh: kind, en: kind },
  variant: { id: kind, image: '', thumbnail: '', original: `https://example.com/${kind}.png` },
}));

test('画风强制：三次元提示词最高优先级且禁止二次元', () => {
  const zh = api.referencePrompt(refs, 'zh', 'real');
  assert.ok(zh.startsWith('【画风强制·最高优先级】'));
  assert.ok(zh.trimEnd().endsWith('补充描述与此冲突时以此为准。'));
  assert.match(zh, /三次元真人摄影写实/);
  assert.match(zh, /严禁动漫、二次元、插画/);
  assert.match(zh, /参考图若是二次元，也必须转换成真人写实/);
  assert.doesNotMatch(zh, /画风跟随参考|跟随参考图的画风|不改变人物参考的画风/);
  const en = api.referencePrompt(refs, 'en', 'real');
  assert.match(en, /MANDATORY STYLE - HIGHEST PRIORITY/);
  assert.match(en, /Strictly no anime/);
});

test('画风强制：二次元提示词最高优先级且禁止真人写实', () => {
  const zh = api.referencePrompt(refs, 'zh', 'anime');
  assert.ok(zh.startsWith('【画风强制·最高优先级】'));
  assert.match(zh, /二次元日系动画插画/);
  assert.match(zh, /严禁真人照片、写实皮肤/);
  assert.match(zh, /参考图若是真人照片，也必须转换成二次元动画形象/);
  assert.doesNotMatch(zh, /必须是三次元/);
  const en = api.referencePrompt(refs, 'en', 'anime');
  assert.match(en, /2D Japanese anime illustration/);
  assert.match(en, /Strictly no real-person photo/);
});

test('画风默认三次元，两种画风互斥', () => {
  assert.match(api.referencePrompt(refs, 'zh'), /三次元真人摄影写实/);
  assert.match(api.dimensionPrompt('real', 'zh'), /严禁动漫/);
  assert.match(api.dimensionPrompt('anime', 'zh'), /严禁真人照片/);
});

test('标准角色图跟随画风选择', () => {
  assert.match(workshops.characterSheetPrompt('', '', 'sport', { dimension: 'anime' }), /二次元日系动画插画/);
  assert.match(workshops.characterSheetPrompt('', '', 'sport', { dimension: 'real' }), /三次元真人摄影写实/);
  assert.match(workshops.characterSheetFromTextPrompt('一位人物', 'sport', 'anime'), /二次元日系动画插画/);
  assert.doesNotMatch(workshops.characterSheetPrompt('', '', 'sport', { dimension: 'real' }), /画风跟随参考图/);
});

test('服装融合跟随画风选择', () => {
  const items = [
    { id: 'a', title: '上衣', thumbnail: '' },
    { id: 'b', title: '裙子', thumbnail: '' },
  ];
  assert.match(costumeWorkshop.fusionPrompt(items, '', 'zh', 'set', 'anime'), /二次元/);
  assert.match(costumeWorkshop.fusionPrompt(items, '', 'zh', 'partial', 'real'), /三次元/);
});

test('MCP composePrompt 画风参数与工具 schema', () => {
  const mcpRefs = refs.map((r) => ({ kind: r.kind }));
  assert.match(composePrompt(mcpRefs, '', 'anime'), /二次元日系动画插画/);
  assert.match(composePrompt(mcpRefs), /三次元真人摄影写实/);
  assert.match(mcpDimensionPrompt('anime'), /严禁真人照片/);
  const gen = TOOL_DEFINITIONS.find((t) => t.name === 'generate_image');
  assert.deepEqual(gen.inputSchema.properties.dimension.enum, ['real', 'anime']);
});
