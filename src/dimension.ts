// 画风强制二选一（用户手动区分二次元/三次元）：全站共用同一选择并持久化，
// 是提示词里优先级最高的一条，优先于参考图画风与补充描述。
import type { Lang } from './types';

export type DimensionMode = 'real' | 'anime';
export const DIMENSION_KEY = 'opc-dimension-mode';
export function loadDimensionMode(): DimensionMode {
  try { return localStorage.getItem(DIMENSION_KEY) === 'anime' ? 'anime' : 'real'; } catch { return 'real'; }
}
export function saveDimensionMode(mode: DimensionMode) {
  try { localStorage.setItem(DIMENSION_KEY, mode); } catch { /* ignore */ }
}
export function dimensionPrompt(mode: DimensionMode, lang: Lang): string {
  if (lang === 'zh')
    return mode === 'real'
      ? '【画风强制·最高优先级】成图必须是三次元真人摄影写实：真实的人、真实皮肤质感与毛孔、真实发丝、真实光影与景深，像相机拍的照片。严禁动漫、二次元、插画、漫画、赛璐璐、3D 渲染、CG、游戏建模感。参考图只取身份特征/姿势/服装，不带入其画风；参考图若是二次元，也必须转换成真人写实，保留其发型发色、五官特征、身材比例与服装款式。补充描述与此冲突时以此为准。'
      : '【画风强制·最高优先级】成图必须是二次元日系动画插画：动漫线条、赛璐璐平涂与动画式阴影、动画人物比例与五官。严禁真人照片、写实皮肤、摄影质感、3D 渲染、CG、真人 cosplay 照。参考图只取身份特征/姿势/服装，不带入其画风；参考图若是真人照片，也必须转换成二次元动画形象，保留其发型发色、五官特征、身材比例与服装款式。补充描述与此冲突时以此为准。';
  return mode === 'real'
    ? '[MANDATORY STYLE - HIGHEST PRIORITY] The result must be photorealistic 3D-real-world photography: a real person, real skin texture and pores, real hair strands, real lighting and depth of field, like a camera photo. Strictly no anime, 2D illustration, manga, cel shading, 3D render, CG or game-model look. References contribute only identity features, pose and outfit, never their art style; even an anime reference must be converted to a photorealistic person, keeping hairstyle, hair color, facial features, body proportions and outfit design. This overrides any conflicting instruction.'
    : '[MANDATORY STYLE - HIGHEST PRIORITY] The result must be 2D Japanese anime illustration: anime line art, cel shading and animated proportions and features. Strictly no real-person photo, photorealistic skin, photography look, 3D render, CG or cosplay photo. References contribute only identity features, pose and outfit, never their art style; even a real photo reference must be converted into an anime character, keeping hairstyle, hair color, facial features, body proportions and outfit design. This overrides any conflicting instruction.';
}
