// 姿势工坊 / 角色工坊纯逻辑：页签解析、提示词、标准角色图判定，供 UI 与单测共用。
import type { Lang } from './types';
import { dimensionPrompt } from './dimension';
import type { DimensionMode } from './dimension';

export type WorkshopTab = 'costume' | 'pose' | 'character';
export const WORKSHOP_TABS: WorkshopTab[] = ['costume', 'pose', 'character'];

// 旧链接 ?view=workshop 默认服装页签；?view=workshop&tab=pose|character 直达对应工坊。
export function parseWorkshopTab(value: string | null | undefined): WorkshopTab {
  return value === 'pose' || value === 'character' ? value : 'costume';
}

export const poseExtractionPrompt = `Extract only the body pose from the attached image into a clean pose reference, in the style of a pose-study mannequin sheet.
Show exactly one complete full-body figure as a smooth, matte light-gray mannequin with clean contour line work, centered on a plain white or very light background, with comfortable margins so nothing is cropped at the frame edges. Zoom out as needed so the complete figure fits inside the frame with margin on all four sides, even if the source photo is a close-up or extreme-perspective shot.
CRITICAL: the mannequin MUST have a complete, smooth, featureless oval head attached to the neck. Remove only the facial features and hair, never remove the head itself. Both arms and both hands must be present and complete, even if they are small, foreshortened or partly occluded in the source.
Preserve the original pose as faithfully as possible: the same single viewpoint, head tilt and facing direction, torso twist, shoulder and hip orientation, weight distribution, every arm, elbow, wrist and hand position, every leg, knee, ankle and foot position, and the same occlusion relationships between limbs and body.
Remove the person's face, hair, skin, identity, clothing, shoes, accessories, props and the original background. The mannequin is unclothed but featureless and non-sexualized, like an artist's pose-reference doll: a smooth oval head with no facial features, no hair, no garment details, no text, labels or borders. Never draw a headless dress-form or tailor's mannequin.
Do not beautify, straighten, mirror or otherwise change the pose, and do not add extra figures, extra limbs, inset views or other angles. The mannequin's own body proportions are generic and carry no body-shape information; only the pose matters.`;

// 姿势解析：可指定只解析图中某个人物 / 某部分动作。
export function poseParsePrompt(target = ''): string {
  const scope = target.trim();
  if (!scope) return poseExtractionPrompt;
  return `${poseExtractionPrompt}\nThe image may contain multiple people or actions. Extract ONLY the pose of: ${scope}. Ignore every other person and action in the image completely; the result must contain exactly one figure in that specified pose.`;
}

// 姿势微调：基于参考图重绘，保持灰模风格与未指定部位不变。
export function poseTweakPrompt(instruction: string): string {
  return `Redraw the attached pose reference with this adjustment: ${instruction.trim()}.
Keep the exact same style: one complete full-body figure as a smooth, matte light-gray mannequin with clean contour line work, centered on a plain white or very light background, comfortable margins, nothing cropped. CRITICAL: the mannequin MUST keep its complete, smooth, featureless oval head attached to the neck, and both arms and both hands must stay present and complete; never draw a headless dress-form.
Apply ONLY the requested adjustment. Do not slim, reshape or beautify the figure, and do not change its proportions beyond what the adjustment requires. Every body part, joint angle, head direction, weight distribution and occlusion relationship not mentioned in the adjustment must stay exactly as in the reference. Keep the same viewpoint and framing unless the adjustment explicitly asks to change the camera.
No facial features, hair, skin, clothing, shoes, accessories, props, text, labels or borders — but the smooth oval head itself must always remain. Do not add extra figures, extra limbs, inset views or other angles.`;
}

// 标准角色图服装样式：用户可选择，默认取实测身材保真最佳者（见 PROGRESS 对比记录）。
// 2026-12-23 高露出度实测：高露出运动套装与两件式运动泳衣保真最佳且未被拒，
// 连体泳衣收敛最差；用户选定默认高露出运动套装、泳衣作可选。
// 全部方案共同要求：合身呈现真实曲线、无裸露细节、避触发词；
// 用户文字明确指定服装时按指定替换所选样式。
export type SheetOutfitStyle =
  | 'athletic-high'
  | 'swimsuit-one'
  | 'swimsuit-two'
  | 'sport'
  | 'bodysuit'
  | 'tshirt-jeans'
  | 'original';
export const SHEET_OUTFIT_STYLES: SheetOutfitStyle[] = [
  'athletic-high',
  'swimsuit-one',
  'swimsuit-two',
  'sport',
  'bodysuit',
  'tshirt-jeans',
  'original',
];
export const DEFAULT_SHEET_OUTFIT: SheetOutfitStyle = 'athletic-high';

export const CHARACTER_SHEET_OUTFITS: Record<SheetOutfitStyle, string> = {
  // 高露出运动套装（默认，实测保真最佳）：腰腹露出使腰线与腰臀比清晰。
  'athletic-high':
    '全身视角穿同一套高露出度运动套装：贴身哑光纯黑短款运动上衣（sports-bra style cropped athletic top，面料紧贴上身轮廓、完整呈现肩宽与胸部饱满程度，衣长到肋骨下方、露出腰腹）+ 高腰紧身运动短裤（high-waist fitted athletic shorts，紧贴腰臀腿线条）+ 简洁运动鞋。腰腹露出使腰线与腰臀比清晰可见，清晰呈现胸腰臀曲线、胯宽、臀围与大腿小腿线条，运动面料自然跟随身体曲线、不压平不收细；纯色、无图案、无logo、无装饰。面部特写保留妆容与发型特征',
  // 连体泳衣（可选）：实测收敛最差，保留供用户选择。
  'swimsuit-one':
    '全身视角穿同一件纯黑连体竞技泳衣（modest one-piece athletic swimsuit, high-cut leg openings，贴身剪裁完整呈现肩宽、胸腰臀曲线、腰线与臀腿线条）+ 赤脚。泳衣面料紧贴身体轮廓、不压平不收细；纯色、无图案、无logo、无装饰。面部特写保留妆容与发型特征',
  // 两件式运动泳衣（可选）：实测与高露出运动套装保真接近。
  'swimsuit-two':
    '全身视角穿同一套两件式运动泳衣：贴身纯黑运动泳衣上衣（athletic two-piece / sports bikini top，面料紧贴上身轮廓、完整呈现肩宽与胸部饱满程度，露出腰腹）+ 高腰紧身运动泳裤（high-waist athletic swim shorts，紧贴腰臀腿线条）+ 赤脚。腰腹露出使腰线与腰臀比清晰可见，清晰呈现胸腰臀曲线、胯宽、臀围与大腿小腿线条，不压平不收细；纯色、无图案、无logo、无装饰。面部特写保留妆容与发型特征',
  // A 灰塑形服：3D 素体/雕塑建模参考式，紧贴轮廓。
  bodysuit:
    '全身视角穿同一套贴身哑光中性灰连体运动塑形服（form-fitting matte neutral-gray athletic bodysuit, full coverage, modest athletic wear, like a 3D character base mesh / sculpture modeling reference）：面料紧贴身体轮廓，清晰呈现肩宽、胸腰臀曲线、腰线、臀腿线条与整体身材比例，如雕塑素体般凸显体型特点；全覆盖、无图案、无装饰、无褶皱堆叠，不露皮肤细节。面部特写保留妆容与发型特征',
  // B 日常合身服装：贴身短袖T恤+紧身牛仔裤，日常感避免素体化收敛。
  'tshirt-jeans':
    '全身视角穿同一套日常合身服装：贴身纯色短袖T恤（合身剪裁、不宽松不oversize、衣长到胯部）+ 高腰紧身牛仔长裤（skinny jeans，紧贴腰臀腿线条）+ 简洁平底鞋。T恤面料自然贴合上身轮廓，清晰呈现肩宽、胸部饱满程度、腰线与腰臀曲线；牛仔裤完整呈现胯宽、臀围与腿型。无图案、无logo、无装饰。面部特写保留妆容与发型特征',
  // C 运动套装：贴身运动上衣+高腰瑜伽裤，运动语境下曲线呈现自然。
  sport:
    '全身视角穿同一套贴身运动套装：合身短袖运动上衣（athletic fitted top，面料贴合上身轮廓，衣长到胯部、完整覆盖腰腹不露腰）+ 高腰紧身瑜伽长裤（high-waist leggings，紧贴腰臀腿线条）+ 运动鞋。清晰呈现肩宽、胸腰臀曲线、腰线、臀腿线条与整体身材比例，运动面料自然跟随身体曲线、不压平不收细；纯色、无图案、无logo。面部特写保留妆容与发型特征',
  // D 保留原服装：身份与体型靠原服装呈现，背面按款式合理补全不发明。
  original:
    '全身视角保留参考图中的原服装：款式、颜色、版型松紧、长度与装饰细节与参考图完全一致，四个视角穿同一套；参考图未展示的背面/侧面部分按同一款式自然补全，不发明新装饰、不改色、不换款。服装按原图合身程度呈现人物真实身材曲线，不修细不收紧也不放大。面部特写保留妆容与发型特征',
};

export const CHARACTER_SHEET_OUTFIT = CHARACTER_SHEET_OUTFITS[DEFAULT_SHEET_OUTFIT];

const sheetCommon = (outfit: SheetOutfitStyle) =>
  `四个视角必须是同一个人：五官、脸型、发型发色、肤色、体型比例完全一致，${CHARACTER_SHEET_OUTFITS[outfit]}，站姿自然放松。纯白背景、统一柔和光线，画风严格按画风强制要求（不跟随参考图画风），各视角完整入画不裁断、间距均匀。不要文字、标签、边框、水印，不要其他人物。`;

// 身材/身份锁定：防模型把参考图人物归一化美化成纤细模板（用户实测丰满原图变纤细）。
export const CHARACTER_IDENTITY_LOCK =
  '身份与身材锁定（最高优先级）：生成的人物必须是参考图中的同一个人——面部身份、五官、脸型、发型发色、妆容与参考图一致，不要换成另一张脸；身材比例与参考图完全一致：肩宽、胸部饱满程度、腰肢粗细、胯宽臀围、腰臀比、大腿小腿粗细、整体丰满或纤细程度都按参考图原样呈现。禁止纤细化、禁止美化归一、禁止把身材修成标准模特比例、禁止改变胸腰臀比例、禁止缩小胸部体积或压平曲线、禁止剪短或改变发型长度；参考图身材丰满曲线突出，标准图就必须同样丰满、曲线同样突出，服装合身呈现真实曲线，不要把曲线压平或收细。';

// 面部裁切参考：原图脸占比小/被头饰遮挡时，单参考身份锁定弱，模型易重绘成通用脸。
// 生成时双参考输入：第1图原图（身材/发型整体），第2图面部特写裁切（脸部身份）。
export const FACE_CROP_LOCK =
  '双参考说明：共附两张参考图，是同一个人。第1图是人物原图，用于身材比例与发型整体（画风按画风强制要求，不跟随原图）；第2图是同一人物的面部特写裁切放大图，是面部身份的最高依据——四个视角的脸（尤其正面全身与面部特写格）必须严格按第2图的这张脸生成：眼型大小与眼距、眼尾走向、卧蚕与睫毛眼线、眉形、鼻梁鼻头、唇形唇色与嘴角、脸型长宽与下巴、腮红位置浓淡、刘海形态与分缝，逐项与第2图一致，禁止换成通用漂亮脸、禁止平均化五官、禁止改变眼型与脸型。第2图中的帽子/头饰/手/背景/服装只是裁切带入的无关内容，一律忽略不要画入标准图；第2图头部若有倾斜，标准图摆正头部但五官本身不变。';

// 面部裁切框：中心与边长均为相对值（边长相对图片宽度），页面可调，本地裁切不计额度。
export interface FaceCropSettings { centerX: number; centerY: number; size: number }
export const DEFAULT_FACE_CROP: FaceCropSettings = { centerX: 0.5, centerY: 0.28, size: 0.5 };
export function faceCropRect(width: number, height: number, settings: FaceCropSettings) {
  const side = Math.max(16, Math.min(width, height, settings.size * width));
  const x = Math.min(Math.max(0, settings.centerX * width - side / 2), width - side);
  const y = Math.min(Math.max(0, settings.centerY * height - side / 2), height - side);
  return { x: Math.round(x), y: Math.round(y), side: Math.round(side) };
}

// 标准角色图：同一人物多角度参考（正面/侧面/背面全身 + 面部特写）。
// profile 为生成前视觉分析的面部/身材档案（页面可编辑），注入后按档案锁定比例。
// faceCrop=true 时双参考输入（原图 + 面部特写裁切），提示词声明第2图为面部身份依据。
export function characterSheetPrompt(
  description = '',
  profile = '',
  outfit: SheetOutfitStyle = DEFAULT_SHEET_OUTFIT,
  options: { faceCrop?: boolean; dimension?: DimensionMode } = {},
): string {
  const extra = description.trim();
  const archive = profile.trim();
  const dim = dimensionPrompt(options.dimension || 'real', 'zh');
  return `${dim}\n把所附人物图解析成一张标准角色参考图（character reference sheet）：同一位人物在同一张图内以四个视角并排展示——正面全身、侧面全身、背面全身、面部特写。${sheetCommon(outfit)}
${CHARACTER_IDENTITY_LOCK}${options.faceCrop ? `\n${FACE_CROP_LOCK}` : ''}${archive ? `\n人物特征档案（生成前对参考图的分析，四个视角都必须严格按此呈现面部、发型与身材比例，不得弱化其中写明的丰满程度与曲线）：${archive}` : ''}${extra ? `\n升级要求（在保持同一人物身份与身材比例的基础上按此调整，未提及的面部与身材特征一律保持参考图原样）：${extra}。调整要同时体现在全部四个视角上并保持一致；若升级要求明确指定了服装，则按指定服装替换上述标准图服装样式，否则保持所选样式。` : ''}\n${dim}`;
}

// 纯文字描述生成标准角色图（无参考图时后端要求至少一个参考，前端走占位参考通道时使用同一提示词）。
// original 样式无参考图时退化为按描述服装；描述也未指定时用日常合身服装。
export function characterSheetFromTextPrompt(
  description: string,
  outfit: SheetOutfitStyle = DEFAULT_SHEET_OUTFIT,
  dimension: DimensionMode = 'real',
): string {
  const effective = outfit === 'original' ? 'tshirt-jeans' : outfit;
  const dim = dimensionPrompt(dimension, 'zh');
  return `${dim}\n根据以下文字描述创作一位人物，并生成一张标准角色参考图（character reference sheet）：同一位人物在同一张图内以四个视角并排展示——正面全身、侧面全身、背面全身、面部特写。${sheetCommon(effective)}身材比例严格按人物描述呈现：描述写丰满就丰满、写纤细就纤细，禁止自行纤细化或美化归一；描述未提及身材时采用匀称自然的比例，不要默认纤细模特身材；画风严格按画风强制要求，描述中的画风词与之冲突时以强制要求为准。若人物描述明确指定了服装，则按指定服装替换上述标准图服装样式，否则保持所选样式。\n人物描述：${description.trim()}。\n${dim}`;
}

// 本地专属虚拟角色四方向标准模特图：只接受纯文字虚构成年角色描述，
// 不接受照片/素材图/角色库图片，且只能走 route=local。提示词为主会话定稿版。
export const LOCAL_FICTIONAL_MODEL_CATEGORY = 'character-sheet-nsfw';
export const NSFW_CHARACTER_TAG = 'NSFW';
export const LOCAL_FICTIONAL_MODEL_TAG = '本地虚拟角色';

export function localFictionalModelSheetPrompt(profile: string): string {
  return `Create a professional character model reference sheet of a fictional adult woman in her late 20s, based only on this text description: ${profile.trim()}. One single image divided into four equal vertical panels showing the exact same fictional character from four directions: front view, left side view, back view, right side view. In every full-body panel she stands in a neutral standard model pose, arms opened slightly away from the body, palms facing forward, legs straight and slightly apart, head level, looking straight ahead in front view. She is fully nude with no clothing, no underwear, no accessories, no jewelry, plain neutral studio background, even soft studio lighting, full body visible head to toe in each panel with comfortable margins. Keep face, hairstyle, hair color, body proportions, bust-waist-hip measurements and skin tone identical across all four panels and faithful to the description; do not slim, beautify or normalize the body. Photorealistic, clean skin texture, no text, no watermark, no extra people, no collage borders beyond the four panels.`;
}

export const STANDARD_CHARACTER_TAG = '标准角色图';

// 人物素材是否标准角色图：标题/关键词/标签含标记即判定（我的素材 keywords 含 tags）。
export function isStandardCharacterText(text: string): boolean {
  return /标准角色图|character reference sheet|character sheet/i.test(text || '');
}

// 生图时标准图的专属声明：多角度是同一人，只生成单人、按姿势槽；
// 标准图中的服装（运动套装/泳衣/塑形服/T恤牛仔裤/原服装等）只是体型参考，
// 最终服装以服饰槽为准，不画进成图。
export function standardCharacterDeclaration(lang: Lang): string {
  return lang === 'zh'
    ? '此人物参考是一张标准角色图：同一人物在同一张图中有正面/侧面/背面/面部特写多个角度，它们是同一个人，不要把多个角度当成多个人。只生成一个人物、一个视角，姿势严格按姿势参考，身份、发型与体型曲线以标准图为准原样呈现，禁止纤细化或美化归一，不要复制标准图的多面板布局。标准图中人物穿的服装只是体型参考，最终服装严格以服饰参考为准，不要把标准图里的服装画进成图（除非服饰参考本身就是它）。'
    : 'This character reference is a standard character sheet: the same person shown from front, side and back plus a face close-up in one image. They are one person, not several people. Generate exactly one person in one viewpoint, following the pose reference strictly, with identity, hairstyle and body curves/proportions exactly as in the sheet — do not slim or beautify-normalize. Do not copy the multi-panel layout. The outfit worn in the sheet is only a body-shape reference: the final outfit must follow the costume reference exactly, and the sheet outfit must not appear in the result (unless the costume reference itself is that outfit).';
}
