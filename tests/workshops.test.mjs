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
  assert.match(prompt, /No facial features, hair, skin, clothing/);
});

test('character sheet prompts: four views, upgrade description, text-only', () => {
  const sheet = workshops.characterSheetPrompt('');
  assert.match(sheet, /正面全身、侧面全身、背面全身、面部特写/);
  assert.match(sheet, /四个视角必须是同一个人/);
  // 默认高露出运动套装（2026-12-23 高露出度实测保真最佳，用户选定）：凸显曲线、避触发词
  assert.equal(workshops.DEFAULT_SHEET_OUTFIT, 'athletic-high');
  assert.deepEqual(workshops.SHEET_OUTFIT_STYLES, [
    'athletic-high', 'swimsuit-one', 'swimsuit-two', 'sport', 'bodysuit', 'tshirt-jeans', 'original',
  ]);
  assert.match(sheet, /贴身哑光纯黑短款运动上衣/);
  assert.match(sheet, /sports-bra style cropped athletic top/);
  assert.match(sheet, /高腰紧身运动短裤/);
  assert.match(sheet, /露出腰腹/);
  const bodysuit = workshops.characterSheetPrompt('', '', 'bodysuit');
  assert.match(bodysuit, /贴身哑光中性灰连体运动塑形服/);
  assert.match(bodysuit, /form-fitting matte neutral-gray athletic bodysuit, full coverage, modest athletic wear/);
  assert.match(sheet, /胸腰臀曲线/);
  assert.match(bodysuit, /不露皮肤细节/);
  assert.doesNotMatch(sheet, /nude|naked|underwear|lingerie/i);
  const upgrade = workshops.characterSheetPrompt('换成黑色长直发');
  assert.match(upgrade, /升级要求/);
  assert.match(upgrade, /黑色长直发/);
  assert.match(upgrade, /全部四个视角/);
  assert.match(upgrade, /明确指定了服装.*按指定服装替换上述标准图服装样式/);
  // 身材/身份锁定：禁止纤细化归一，档案注入
  assert.match(sheet, /身份与身材锁定/);
  assert.match(sheet, /禁止纤细化、禁止美化归一/);
  assert.match(sheet, /参考图身材丰满曲线突出，标准图就必须同样丰满/);
  const withProfile = workshops.characterSheetPrompt('', '【身材比例】非常丰满 curvy，胸腰差明显，腰臀比突出。');
  assert.match(withProfile, /人物特征档案/);
  assert.match(withProfile, /非常丰满 curvy/);
  assert.match(withProfile, /不得弱化其中写明的丰满程度与曲线/);
  const textOnly = workshops.characterSheetFromTextPrompt('齐肩短发圆脸女性');
  assert.match(textOnly, /人物描述：齐肩短发圆脸女性/);
  assert.match(textOnly, /标准角色参考图/);
  assert.match(textOnly, /高腰紧身运动短裤/);
  assert.match(textOnly, /明确指定了服装.*按指定服装替换上述标准图服装样式/);
  assert.match(textOnly, /身材比例严格按人物描述呈现/);
  assert.match(textOnly, /不要默认纤细模特身材/);
  // 泳衣可选（实测措辞）：连体/两件式各进提示词，保真约束不随样式丢失
  const swimsuitOne = workshops.characterSheetPrompt('', '档案', 'swimsuit-one');
  assert.match(swimsuitOne, /纯黑连体竞技泳衣/);
  assert.match(swimsuitOne, /modest one-piece athletic swimsuit, high-cut leg openings/);
  assert.match(swimsuitOne, /禁止纤细化、禁止美化归一/);
  const swimsuitTwo = workshops.characterSheetPrompt('', '档案', 'swimsuit-two');
  assert.match(swimsuitTwo, /两件式运动泳衣/);
  assert.match(swimsuitTwo, /athletic two-piece \/ sports bikini top/);
  assert.match(swimsuitTwo, /高腰紧身运动泳裤/);
  assert.match(swimsuitTwo, /禁止纤细化、禁止美化归一/);
  // 服装样式可选择：其余样式各进提示词，保真约束不随样式丢失
  const tshirt = workshops.characterSheetPrompt('', '档案', 'tshirt-jeans');
  assert.match(tshirt, /贴身纯色短袖T恤/);
  assert.match(tshirt, /高腰紧身牛仔长裤/);
  assert.match(tshirt, /禁止纤细化、禁止美化归一/);
  assert.doesNotMatch(tshirt, /连体运动塑形服/);
  const sport = workshops.characterSheetPrompt('', '档案', 'sport');
  assert.match(sport, /合身短袖运动上衣/);
  assert.match(sport, /高腰紧身瑜伽长裤/);
  assert.match(sport, /不压平不收细/);
  const original = workshops.characterSheetPrompt('', '档案', 'original');
  assert.match(original, /保留参考图中的原服装/);
  assert.match(original, /不发明新装饰、不改色、不换款/);
  for (const p of [sheet, swimsuitOne, swimsuitTwo, tshirt, sport, original]) assert.doesNotMatch(p, /nude|naked|underwear|lingerie/i);
  // 纯文字 original 退化为日常合身服装；默认样式在列
  assert.match(workshops.characterSheetFromTextPrompt('圆脸女性', 'original'), /贴身纯色短袖T恤/);
  assert.ok(workshops.SHEET_OUTFIT_STYLES.includes(workshops.DEFAULT_SHEET_OUTFIT));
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
  assert.match(zh, /标准图中人物穿的服装只是体型参考/);
  assert.match(zh, /不要把标准图里的服装画进成图/);
  const en = generation.referencePrompt([sheetRef], 'en');
  assert.match(en, /standard character sheet/);
  assert.match(en, /outfit worn in the sheet is only a body-shape reference/);
  assert.match(en, /must not appear in the result/);
  assert.doesNotMatch(generation.referencePrompt([plainRef], 'zh'), /标准角色图：同一人物/);
});

test('zero-reference text-only generation is allowed end to end', () => {
  const generationTs = readFileSync(new URL('../src/generation.ts', import.meta.url), 'utf8');
  assert.doesNotMatch(generationTs, /!references\.length \|\| !prompt\.trim\(\)/);
  const server = readFileSync(new URL('../server/index.mjs', import.meta.url), 'utf8');
  assert.doesNotMatch(server, /!manifest\.length \|\| manifest\.length > MAX_REFERENCES/);
});

test('prompt fidelity audit: no built-in slimming/beautifying/style defaults anywhere', async () => {
  const extraction = await vite.ssrLoadModule('/src/costume-extraction.ts');
  const workshop = await vite.ssrLoadModule('/src/costume-workshop.ts');
  const describe = await import('../server/describe-provider.mjs');
  const mcp = await import('../server/mcp-core.mjs');
  const ref = (kind) => ({
    kind,
    title: { zh: kind, en: kind },
    keywords: { zh: '', en: '' },
    variant: { id: 'v', angle: 'front', label: { zh: '', en: '' }, thumbnail: '', image: '', original: '' },
  });
  // 生图组装：人物锁身材妆容、姿势人偶不迁移体型、服装不改版型、无人物不默认插画/纤细
  const zh = generation.referencePrompt([ref('pose'), ref('costume'), ref('character')], 'zh');
  assert.match(zh, /禁止纤细化、美化归一或改变胸腰臀比例/);
  assert.match(zh, /妆容/);
  assert.match(zh, /人偶\/模特的身材比例不决定成图人物身材/);
  assert.match(zh, /不把宽松改修身或把修身改宽松/);
  assert.match(zh, /未被参考图或用户描述指定的特征不要发明或归一化/);
  const noChar = generation.referencePrompt([ref('pose'), ref('costume')], 'zh');
  assert.doesNotMatch(noChar, /角色插画/);
  assert.match(noChar, /不要默认纤细模特身材/);
  const en = generation.referencePrompt([ref('character')], 'en');
  assert.match(en, /Do not slim, beautify-normalize/);
  // MCP composePrompt 与前端同口径
  const composed = mcp.composePrompt([{ kind: 'character' }, { kind: 'pose' }, { kind: 'costume' }]);
  assert.match(composed, /禁止纤细化、美化归一/);
  assert.doesNotMatch(mcp.composePrompt([{ kind: 'pose' }]), /角色插画/);
  // 提取类：不修细、不臆造遮挡部分
  assert.match(extraction.costumeExtractionPrompt, /Do not slim, reshape or beautify/);
  assert.match(mcp.COSTUME_EXTRACTION_PROMPT, /Do not slim, reshape or beautify/);
  assert.match(workshops.poseExtractionPrompt, /carry no body-shape information/);
  assert.match(workshops.poseTweakPrompt('抬手'), /Do not slim, reshape or beautify/);
  const comp = workshop.componentExtractionPrompt({ type: '上衣', label: '白上衣', description: '' });
  assert.match(comp, /Do not slim, reshape, beautify or recolor/);
  const items = [{ id: '1', title: 'A' }, { id: '2', title: 'B', part: '裙子' }];
  assert.match(workshop.fusionPrompt(items, '', 'zh'), /不要把单品修细或美化归一/);
  assert.match(workshop.fusionPrompt(items, '', 'zh', 'partial'), /不要把取用部分修细或美化归一/);
  // 分析类：程度如实、不弱化丰满、不编造材质品牌
  assert.match(describe.DESCRIBE_BODY_PROMPT, /禁止弱化成匀称或纤细/);
  assert.match(describe.CHARACTER_PROFILE_PROMPT, /禁止写成匀称或纤细/);
  assert.match(describe.COSTUME_COMPONENTS_PROMPT, /不要断言具体面料成分或品牌/);
  // 标准图画风按用户强制选择（默认三次元），不跟随参考图
  assert.match(workshops.characterSheetPrompt(''), /画风强制·最高优先级/);
  assert.match(workshops.characterSheetPrompt(''), /三次元真人摄影写实/);
  assert.doesNotMatch(workshops.characterSheetPrompt(''), /画风跟随参考图/);
});

test('character sheet face crop: dual reference lock, crop rect clamp, free quota copy', () => {
  const dual = workshops.characterSheetPrompt('', '档案', 'athletic-high', { faceCrop: true });
  assert.match(dual, /双参考说明：共附两张参考图/);
  assert.match(dual, /第2图是同一人物的面部特写裁切放大图，是面部身份的最高依据/);
  assert.match(dual, /禁止换成通用漂亮脸/);
  assert.match(dual, /帽子\/头饰\/手\/背景\/服装只是裁切带入的无关内容/);
  assert.doesNotMatch(workshops.characterSheetPrompt(''), /双参考说明/);
  // 裁切框：默认居中上部，越界钳制进图内，边长不超短边
  assert.deepEqual(workshops.faceCropRect(1000, 1000, workshops.DEFAULT_FACE_CROP), { x: 250, y: 30, side: 500 });
  const clamped = workshops.faceCropRect(1000, 2000, { centerX: 0.95, centerY: 0.02, size: 0.9 });
  assert.ok(clamped.x + clamped.side <= 1000 && clamped.y >= 0 && clamped.side <= 1000);
  assert.match(workshopsCopy.zh.charQuota, /面部裁切在本地完成不计额度/);
  assert.match(workshopsCopy.en.charQuota, /Face cropping is local and free/);
});

test('local fictional model sheet: exact four-direction text-only prompt and UI guards', () => {
  const prompt = workshops.localFictionalModelSheetPrompt('  fictional adult, curvy hourglass figure, long black hair  ');
  assert.match(prompt, /^Create a professional character model reference sheet of a fictional adult woman in her late 20s, based only on this text description: fictional adult, curvy hourglass figure, long black hair\./);
  assert.match(prompt, /four equal vertical panels/);
  assert.match(prompt, /front view, left side view, back view, right side view/);
  assert.match(prompt, /arms opened slightly away from the body, palms facing forward/);
  assert.match(prompt, /fully nude with no clothing, no underwear, no accessories, no jewelry/);
  assert.match(prompt, /do not slim, beautify or normalize the body/);
  assert.equal(workshops.LOCAL_FICTIONAL_MODEL_CATEGORY, 'character-sheet-nsfw');
  assert.equal(workshops.NSFW_CHARACTER_TAG, 'NSFW');
  assert.match(workshopsCopy.zh.charLocalModel, /NSFW/);
  assert.match(workshopsCopy.zh.charLocalModelHint, /不接受照片、素材图或角色库图片/);
  assert.match(workshopsCopy.zh.charLocalModelNeedLocal, /不会自动切换/);
  const ui = readFileSync(new URL('../src/workshops-ui.tsx', import.meta.url), 'utf8');
  assert.match(ui, /imageServiceForConfig\(config\) !== 'local'/);
  assert.match(ui, /localFictionalModel \? emptySource : source/);
  assert.match(ui, /\[STANDARD_CHARACTER_TAG, NSFW_CHARACTER_TAG, LOCAL_FICTIONAL_MODEL_TAG\]/);
});
