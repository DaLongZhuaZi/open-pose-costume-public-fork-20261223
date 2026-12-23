import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { classifyLegacyJob, normalizeCategory } from '../server/job-category.mjs';
import { HistoryStore } from '../server/history-store.mjs';

test('旧记录按提示词特征分类', () => {
  assert.equal(classifyLegacyJob('Extract the complete outfit from x'), 'costume-extract');
  assert.equal(classifyLegacyJob('Extract only the body pose from x'), 'pose-extract');
  assert.equal(classifyLegacyJob('From the attached outfit image, extract ONLY this single clothing item: hat'), 'costume-decompose');
  assert.equal(classifyLegacyJob('把所附 3 张参考图中的服装单品组合成一套完整穿搭套装'), 'costume-fusion');
  assert.equal(classifyLegacyJob('Redraw the attached pose reference with this adjustment: raise hand'), 'pose-tweak');
  assert.equal(classifyLegacyJob('把所附人物图解析成一张标准角色参考图'), 'character-sheet');
  assert.equal(classifyLegacyJob('Create a professional character model reference sheet of a fictional adult woman'), 'character-sheet-nsfw');
  assert.equal(normalizeCategory('character-sheet-nsfw', 'p'), 'character-sheet-nsfw');
  assert.equal(classifyLegacyJob('普通生图提示词'), 'studio');
  assert.equal(classifyLegacyJob('任意', 'analyze'), 'analyze');
  assert.equal(normalizeCategory('analyze', 'Extract the complete outfit'), 'analyze');
  assert.equal(normalizeCategory('bogus', 'Extract the complete outfit'), 'costume-extract');
});

test('图库筛选：成功有图 + 分类 + 计数', async () => {
  const store = new HistoryStore({ dataDir: mkdtempSync(join(tmpdir(), 'opc-cat-')) });
  const mk = async (id, category, ok) => {
    store.insert({ id, route: 'site', model: 'm', prompt: 'p', refs: [], size: '1024x1536', quality: 'auto', createdAt: Date.now(), category });
    if (ok) {
      await store.saveResult(id, 'data:image/png;base64,iVBORw0KGgo=');
      store.updateStatus(id, 'succeeded', {});
    } else store.updateStatus(id, 'failed', { errorCode: 'x' });
  };
  await mk('a'.repeat(36), 'studio', true);
  await mk('b'.repeat(36), 'analyze', true);
  await mk('c'.repeat(36), 'studio', false);
  const all = store.list({ status: 'succeeded' });
  assert.equal(all.total, 2);
  assert.deepEqual(all.categories, { studio: 1, analyze: 1 });
  const only = store.list({ status: 'succeeded', category: 'analyze' });
  assert.equal(only.total, 1);
  assert.equal(only.items[0].category, 'analyze');
  store.close();
});
