// 姿势工坊 / 角色工坊纯逻辑：页签解析、提示词、标准角色图判定，供 UI 与单测共用。
import type { Lang } from './types';

export type WorkshopTab = 'costume' | 'pose' | 'character';
export const WORKSHOP_TABS: WorkshopTab[] = ['costume', 'pose', 'character'];

// 旧链接 ?view=workshop 默认服装页签；?view=workshop&tab=pose|character 直达对应工坊。
export function parseWorkshopTab(value: string | null | undefined): WorkshopTab {
  return value === 'pose' || value === 'character' ? value : 'costume';
}

export const poseExtractionPrompt = `Extract only the body pose from the attached image into a clean pose reference, in the style of a pose-study mannequin sheet.
Show exactly one complete full-body figure as a smooth, matte light-gray mannequin with clean contour line work, centered on a plain white or very light background, with comfortable margins so nothing is cropped at the frame edges.
Preserve the original pose as faithfully as possible: the same single viewpoint and framing, head tilt and facing direction, torso twist, shoulder and hip orientation, weight distribution, every arm, elbow, wrist and hand position, every leg, knee, ankle and foot position, and the same occlusion relationships between limbs and body.
Remove the person's face, hair, skin, identity, clothing, shoes, accessories, props and the original background. The mannequin is unclothed but featureless and non-sexualized, like an artist's pose-reference doll: no facial features, no hair, no garment details, no text, labels or borders.
Do not beautify, straighten, mirror or otherwise change the pose, and do not add extra figures, extra limbs, inset views or other angles.`;

// 姿势解析：可指定只解析图中某个人物 / 某部分动作。
export function poseParsePrompt(target = ''): string {
  const scope = target.trim();
  if (!scope) return poseExtractionPrompt;
  return `${poseExtractionPrompt}\nThe image may contain multiple people or actions. Extract ONLY the pose of: ${scope}. Ignore every other person and action in the image completely; the result must contain exactly one figure in that specified pose.`;
}

// 姿势微调：基于参考图重绘，保持灰模风格与未指定部位不变。
export function poseTweakPrompt(instruction: string): string {
  return `Redraw the attached pose reference with this adjustment: ${instruction.trim()}.
Keep the exact same style: one complete full-body figure as a smooth, matte light-gray mannequin with clean contour line work, centered on a plain white or very light background, comfortable margins, nothing cropped.
Apply ONLY the requested adjustment. Every body part, joint angle, head direction, weight distribution and occlusion relationship not mentioned in the adjustment must stay exactly as in the reference. Keep the same viewpoint and framing unless the adjustment explicitly asks to change the camera.
No face, hair, skin, clothing, shoes, accessories, props, text, labels or borders. Do not add extra figures, extra limbs, inset views or other angles.`;
}

// 标准角色图着装：贴身哑光灰连体运动塑形服（3D 素体/雕塑建模参考式）——
// 紧贴轮廓凸显身材曲线与比例，全覆盖、无裸露细节，避免触发词；描述明确指定服装时按描述。
export const CHARACTER_SHEET_OUTFIT =
  '全身视角穿同一套贴身哑光中性灰连体运动塑形服（form-fitting matte neutral-gray athletic bodysuit, full coverage, modest athletic wear, like a 3D character base mesh / sculpture modeling reference）：面料紧贴身体轮廓，清晰呈现肩宽、胸腰臀曲线、腰线、臀腿线条与整体身材比例，如雕塑素体般凸显体型特点；全覆盖、无图案、无装饰、无褶皱堆叠，不露皮肤细节。面部特写保留妆容与发型特征';

const SHEET_COMMON = `四个视角必须是同一个人：五官、脸型、发型发色、肤色、体型比例完全一致，${CHARACTER_SHEET_OUTFIT}，站姿自然放松。纯白背景、统一柔和光线、写实摄影质感，各视角完整入画不裁断、间距均匀。不要文字、标签、边框、水印，不要其他人物。`;

// 标准角色图：同一人物多角度参考（正面/侧面/背面全身 + 面部特写）。
export function characterSheetPrompt(description = ''): string {
  const extra = description.trim();
  return `把所附人物图解析成一张标准角色参考图（character reference sheet）：同一位人物在同一张图内以四个视角并排展示——正面全身、侧面全身、背面全身、面部特写。${SHEET_COMMON}${extra ? `\n升级要求（在保持同一人物身份的基础上按此调整）：${extra}。调整要同时体现在全部四个视角上并保持一致；若升级要求明确指定了服装，则按指定服装替换灰色塑形服，否则保持塑形服。` : ''}`;
}

// 纯文字描述生成标准角色图（无参考图时后端要求至少一个参考，前端走占位参考通道时使用同一提示词）。
export function characterSheetFromTextPrompt(description: string): string {
  return `根据以下文字描述创作一位人物，并生成一张标准角色参考图（character reference sheet）：同一位人物在同一张图内以四个视角并排展示——正面全身、侧面全身、背面全身、面部特写。${SHEET_COMMON}若人物描述明确指定了服装，则按指定服装替换灰色塑形服，否则保持塑形服。\n人物描述：${description.trim()}。`;
}

export const STANDARD_CHARACTER_TAG = '标准角色图';

// 人物素材是否标准角色图：标题/关键词/标签含标记即判定（我的素材 keywords 含 tags）。
export function isStandardCharacterText(text: string): boolean {
  return /标准角色图|character reference sheet|character sheet/i.test(text || '');
}

// 生图时标准图的专属声明：多角度是同一人，只生成单人、按姿势槽；
// 灰色塑形服只是体型/曲线参考，最终服装以服饰槽为准，不画进成图。
export function standardCharacterDeclaration(lang: Lang): string {
  return lang === 'zh'
    ? '此人物参考是一张标准角色图：同一人物在同一张图中有正面/侧面/背面/面部特写多个角度，它们是同一个人，不要把多个角度当成多个人。只生成一个人物、一个视角，姿势严格按姿势参考，身份、发型与体型曲线以标准图为准，不要复制标准图的多面板布局。标准图中贴身的灰色塑形服只是体型参考，最终服装严格以服饰参考为准，不要把灰色塑形服画进成图（除非服饰参考本身就是它）。'
    : 'This character reference is a standard character sheet: the same person shown from front, side and back plus a face close-up in one image. They are one person, not several people. Generate exactly one person in one viewpoint, following the pose reference strictly, with identity, hairstyle and body curves/proportions from the sheet. Do not copy the multi-panel layout. The form-fitting gray bodysuit in the sheet is only a body-shape reference: the final outfit must follow the costume reference exactly, and the gray bodysuit must not appear in the result (unless the costume reference itself is that bodysuit).';
}
