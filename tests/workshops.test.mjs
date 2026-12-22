import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createServer as createViteServer } from 'vite';

const vite = await createViteServer({
  server: { middlewareMode: true, hmr: false, ws: false },
  optimizeDeps: { noDiscovery: true, include: [] },
  appType: 'custom',
});
const workshops = await vite.ssrLoadModule('/src/workshops.ts');
const generation = await vite.ssrLoadModule('/src/generation.ts');
const { workshopsCopy } = await vite.ssrLoadModule('/src/workshops-ui.tsx');
after(() => vite.close());

test('workshop tab parsing: legacy link defaults to costume', () => {
  assert.equal(workshops.parseWorkshopTab(null), 'costume');
  assert.equal(workshops.parseWorkshopTab(''), 'costume');
  assert.equal(workshops.parseWorkshopTab('pose'), 'pose');
  assert.equal(workshops.parseWorkshopTab('character'), 'character');
  assert.equal(workshops.parseWorkshopTab('bogus'), 'costume');
  assert.deepEqual(workshops.WORKSHOP_TABS, ['costume', 'pose', 'character']);
  assert.equal(workshopsCopy.zh.title, '工坊');
  assert.equal(workshopsCopy.zh.tabPose, '姿势');
  assert.equal(workshopsCopy.en.tabCharacter, 'Character');
});

test('pose parse prompt supports specifying a person or partial action', () => {
  assert.equal(workshops.poseParsePrompt(''), workshops.poseExtractionPrompt);
  const targeted = workshops.poseParsePrompt('左边的人物');
  assert.match(targeted, /Extract ONLY the pose of: 左边的人物/);
  assert.match(targeted, /exactly one figure/);
});

test('pose tweak prompt keeps mannequin style and untouched parts', () => {
  const prompt = workshops.poseTweakPrompt('抬起左手，头向右转');
  assert.match(prompt, /抬起左手，头向右转/);
  assert.match(prompt, /light-gray mannequin/);
  assert.match(prompt, /not mentioned in the adjustment must stay exactly/);
  assert.match(prompt, /No face, hair, skin, clothing/);
});

test('character sheet prompts: four views, upgrade description, text-only', () => {
  const sheet = workshops.characterSheetPrompt('');
  assert.match(sheet, /正面全身、侧面全身、背面全身、面部特写/);
  assert.match(sheet, /四个视角必须是同一个人/);
  // 塑形服方案：凸显曲线、全覆盖、避触发词
  assert.match(sheet, /贴身哑光中性灰连体运动塑形服/);
  assert.match(sheet, /form-fitting matte neutral-gray athletic bodysuit, full coverage, modest athletic wear/);
  assert.match(sheet, /胸腰臀曲线/);
  assert.match(sheet, /不露皮肤细节/);
  assert.doesNotMatch(sheet, /nude|naked|underwear|lingerie/i);
  const upgrade = workshops.characterSheetPrompt('换成黑色长直发');
  assert.match(upgrade, /升级要求/);
  assert.match(upgrade, /黑色长直发/);
  assert.match(upgrade, /全部四个视角/);
  assert.match(upgrade, /明确指定了服装.*按指定服装替换灰色塑形服/);
  const textOnly = workshops.characterSheetFromTextPrompt('齐肩短发圆脸女性');
  assert.match(textOnly, /人物描述：齐肩短发圆脸女性/);
  assert.match(textOnly, /标准角色参考图/);
  assert.match(textOnly, /连体运动塑形服/);
  assert.match(textOnly, /明确指定了服装.*按指定服装替换灰色塑形服/);
});

test('standard character detection and declaration injection into studio prompt', () => {
  const variant = { id: 'v1', angle: 'front', label: { zh: '人物', en: 'Character' }, thumbnail: '', image: '', original: '' };
  const sheetRef = {
    kind: 'character',
    title: { zh: '小美 标准角色图', en: 'Xiaomei sheet' },
    keywords: { zh: '标准角色图 character reference sheet', en: '' },
    variant,
  };
  const plainRef = {
    kind: 'character',
    title: { zh: '小美', en: 'Xiaomei' },
    keywords: { zh: '', en: '' },
    variant,
  };
  assert.equal(generation.isStandardCharacterReference(sheetRef), true);
  assert.equal(generation.isStandardCharacterReference(plainRef), false);
  assert.equal(generation.isStandardCharacterReference({ ...sheetRef, kind: 'pose' }), false);
  const zh = generation.referencePrompt([sheetRef], 'zh');
  assert.match(zh, /标准角色图：同一人物/);
  assert.match(zh, /不要把多个角度当成多个人/);
  assert.match(zh, /只生成一个人物、一个视角/);
  assert.match(zh, /灰色塑形服只是体型参考/);
  assert.match(zh, /不要把灰色塑形服画进成图/);
  const en = generation.referencePrompt([sheetRef], 'en');
  assert.match(en, /standard character sheet/);
  assert.match(en, /gray bodysuit in the sheet is only a body-shape reference/);
  assert.match(en, /must not appear in the result/);
  assert.doesNotMatch(generation.referencePrompt([plainRef], 'zh'), /标准角色图：同一人物/);
});

test('zero-reference text-only generation is allowed end to end', () => {
  const generationTs = readFileSync(new URL('../src/generation.ts', import.meta.url), 'utf8');
  assert.doesNotMatch(generationTs, /!references\.length \|\| !prompt\.trim\(\)/);
  const server = readFileSync(new URL('../server/index.mjs', import.meta.url), 'utf8');
  assert.doesNotMatch(server, /!manifest\.length \|\| manifest\.length > MAX_REFERENCES/);
});
