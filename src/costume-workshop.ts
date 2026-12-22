// 服装工坊纯逻辑：拆解组件状态机、融合清单、提取/融合提示词，供 UI 与单测共用。
import { getAuthToken } from './generation';
import { dimensionPrompt } from './dimension';
import type { DimensionMode } from './dimension';
import type { Lang, Reference } from './types';

export interface CostumeComponent {
  id: string;
  type: string;
  label: string;
  description: string;
  selected: boolean;
  status: 'idle' | 'running' | 'success' | 'error';
  phase: '' | 'queued' | 'preparing' | 'generating' | 'retrying';
  queuePosition: number;
  error: string;
  savedId: string;
  saving: boolean;
  startedAt: number;
  finishedAt: number;
}

let componentSeq = 0;

export function componentsFromAnalysis(
  rows: { type: string; label: string; description: string }[],
): CostumeComponent[] {
  return rows.map((row) => ({
    id: `comp-${++componentSeq}`,
    type: row.type || '其他',
    label: row.label,
    description: row.description || '',
    selected: true,
    status: 'idle',
    phase: '',
    queuePosition: 0,
    error: '',
    savedId: '',
    saving: false,
    startedAt: 0,
    finishedAt: 0,
  }));
}

function patchComponent(
  list: CostumeComponent[],
  id: string,
  next: Partial<CostumeComponent>,
): CostumeComponent[] {
  return list.map((item) => (item.id === id ? { ...item, ...next } : item));
}

export const componentToggled = (list: CostumeComponent[], id: string) =>
  list.map((item) => (item.id === id ? { ...item, selected: !item.selected } : item));
export const componentRenamed = (list: CostumeComponent[], id: string, label: string) =>
  patchComponent(list, id, { label });
export const componentRemoved = (list: CostumeComponent[], id: string) =>
  list.filter((item) => item.id !== id);
export const componentStarted = (list: CostumeComponent[], id: string, now = Date.now()) =>
  patchComponent(list, id, {
    status: 'running', phase: '', queuePosition: 0, error: '', savedId: '', saving: false,
    startedAt: now, finishedAt: 0,
  });
export const componentPhase = (
  list: CostumeComponent[], id: string, phase: string, queuePosition = 0,
) =>
  ['queued', 'preparing', 'generating', 'retrying'].includes(phase)
    ? patchComponent(list, id, { phase: phase as CostumeComponent['phase'], queuePosition })
    : list;
export const componentSucceeded = (list: CostumeComponent[], id: string, now = Date.now()) =>
  patchComponent(list, id, { status: 'success', phase: '', queuePosition: 0, error: '', finishedAt: now });
export const componentFailed = (list: CostumeComponent[], id: string, error: string, now = Date.now()) =>
  patchComponent(list, id, { status: 'error', phase: '', queuePosition: 0, error, finishedAt: now });
export const componentSaving = (list: CostumeComponent[], id: string, saving: boolean) =>
  patchComponent(list, id, { saving });
export const componentSaved = (list: CostumeComponent[], id: string, savedId: string) =>
  patchComponent(list, id, { savedId, saving: false });

// 本次拆解要跑的组件：已勾选且未成功（已成功不重复耗额度）。
export function pendingComponents(list: CostumeComponent[]): CostumeComponent[] {
  return list.filter((item) => item.selected && item.status !== 'success' && item.status !== 'running');
}
export const selectedComponentCount = (list: CostumeComponent[]) =>
  list.filter((item) => item.selected).length;
export const unsavedComponents = (list: CostumeComponent[]) =>
  list.filter((item) => item.status === 'success' && !item.savedId && !item.saving);
export const anyComponentRunning = (list: CostumeComponent[]) =>
  list.some((item) => item.status === 'running');

// 解析范围：快捷类别 chips（多选）+ 自由文本；都空 = 全部。
export const SCOPE_CATEGORIES = ['上衣', '下装', '外套', '鞋履', '配饰'] as const;
export type ScopeCategory = (typeof SCOPE_CATEGORIES)[number];

export interface CostumeScope {
  categories: ScopeCategory[];
  text: string;
}

export function toggleScopeCategory(list: ScopeCategory[], category: ScopeCategory): ScopeCategory[] {
  return list.includes(category)
    ? list.filter((item) => item !== category)
    : SCOPE_CATEGORIES.filter((item) => item === category || list.includes(item));
}

// 全部（无类别无文本）不传 scope，后端走全量识别。
export function buildScopePayload(
  categories: ScopeCategory[], text: string,
): CostumeScope | undefined {
  const trimmed = text.trim().slice(0, 200);
  if (!categories.length && !trimmed) return undefined;
  return { categories: [...categories], text: trimmed };
}

export const COMPONENT_TYPES = [
  '上衣', '下装', '外套', '连衣裙', '鞋履', '包袋', '帽子', '配饰', '其他',
] as const;

// 手动添加组件（应对识别漏检指定部分）：与识别项同构，可直接勾选提取。
export function manualComponent(label: string, type: string): CostumeComponent | null {
  const name = label.trim().slice(0, 60);
  if (!name) return null;
  return {
    id: `comp-${++componentSeq}`,
    type: (COMPONENT_TYPES as readonly string[]).includes(type) ? type : '其他',
    label: name,
    description: '',
    selected: true,
    status: 'idle',
    phase: '',
    queuePosition: 0,
    error: '',
    savedId: '',
    saving: false,
    startedAt: 0,
    finishedAt: 0,
  };
}

export function componentAdded(
  list: CostumeComponent[], label: string, type: string,
): CostumeComponent[] {
  const item = manualComponent(label, type);
  return item ? [...list, item] : list;
}

// 单品提取提示词：只提取该组件，去人去其他衣物，白底单品图。
export function componentExtractionPrompt(component: Pick<CostumeComponent, 'type' | 'label' | 'description'>): string {
  return `From the attached outfit image, extract ONLY this single clothing item: ${component.label} (${component.type})${component.description ? ` — ${component.description}` : ''}.
Show it alone as a clean product reference on a plain white background, front-facing, fully in frame with margin, arranged as a flat lay or invisible-body display.
Remove the person, face, hair, skin, body parts, mannequin, original background, and ALL other garments, shoes and accessories that are not this item. Do not include any human figure or any other clothing piece.
Preserve this item's original design, silhouette, cut, fit/looseness, length, proportions, colors, fabric texture, patterns and decorative details as faithfully as possible. Do not slim, reshape, beautify or recolor it to a model template. Do not invent extra details or unseen parts beyond what is visible. No text, labels, added logos or borders.`;
}

// 融合清单：2-8 件，可排序/移除；条目为图库素材或上传图。
export interface FusionItem {
  id: string;
  title: string;
  thumbnail: string;
  reference?: Reference;
  file?: File;
  // 部分融合时从这张图取用的部分（如上衣/裙摆图案），留空表示整件取用。
  part?: string;
}

// 融合模式：set=套装陈列（单品各出现一次），partial=部分融合（取指定部分融合成新款）。
export type FusionMode = 'set' | 'partial';

export const FUSION_MIN = 2;
export const FUSION_MAX = 8;

export function fusionAdd(list: FusionItem[], item: FusionItem): FusionItem[] {
  if (list.length >= FUSION_MAX || list.some((entry) => entry.id === item.id)) return list;
  return [...list, item];
}
export const fusionRemove = (list: FusionItem[], id: string) => list.filter((item) => item.id !== id);
export function fusionMove(list: FusionItem[], id: string, delta: -1 | 1): FusionItem[] {
  const index = list.findIndex((item) => item.id === id);
  const next = index + delta;
  if (index < 0 || next < 0 || next >= list.length) return list;
  const copy = [...list];
  [copy[index], copy[next]] = [copy[next], copy[index]];
  return copy;
}
export const fusionSetPart = (list: FusionItem[], id: string, part: string) =>
  list.map((item) => (item.id === id ? { ...item, part } : item));
export const fusionHasPart = (list: FusionItem[]) =>
  list.some((item) => (item.part || '').trim().length > 0);
// 部分融合至少一件填了取用部分，或补充描述说明了融合方式，才可提交。
export function fusionReady(list: FusionItem[], mode: FusionMode = 'set', supplement = ''): boolean {
  if (list.length < FUSION_MIN || list.length > FUSION_MAX) return false;
  if (mode === 'partial') return fusionHasPart(list) || supplement.trim().length > 0;
  return true;
}

// 融合提示词：set=多单品组合成完整套装平铺图；partial=只取每图指定部分融合成新款。不加人物。
export function fusionPrompt(
  items: FusionItem[], supplement: string, lang: Lang, mode: FusionMode = 'set',
  dimension: DimensionMode = 'real',
): string {
  const extra = supplement.trim();
  const dim = dimensionPrompt(dimension, lang);
  if (mode === 'partial') {
    if (lang === 'zh') {
      const lines = items.map((item, index) => {
        const part = (item.part || '').trim();
        return `图${index + 1}（${item.title}）：${part ? `只取「${part}」` : '整件取用'}`;
      }).join('\n');
      return `${dim}\n把所附 ${items.length} 张参考图中指定的部分取出来，融合成一件/一套全新的服装，生成一张新款服装参考图。
取用清单（与参考图顺序严格对应）：
${lines}
要求：每张图只取清单指定的部分，忽略该图其余的服装、人物、脸、头发、皮肤、背景与配饰，未指定的部分一律不要带入结果。把取用的部分组合成结构连贯的一件/一套新服装：上下衔接与接缝自然、比例协调、像同一件成衣，不要简单并排陈列、不要拼贴感。保留各取用部分原有的款式、颜色、材质、图案、版型松紧与细节原样，不要改色、不要把取用部分修细或美化归一、不要臆造未指定的单品。白底平铺或隐形人台展示，完整入画留边距、不裁断。不出现人物、脸、头发、皮肤或人体。${extra ? `补充要求：${extra}。` : ''}无文字、无标签、无边框。`;
    }
    const lines = items.map((item, index) => {
      const part = (item.part || '').trim();
      return `Image ${index + 1} (${item.title}): ${part ? `take ONLY "${part}"` : 'take the whole item'}`;
    }).join('\n');
    return `${dim}\nTake the specified parts from the ${items.length} attached reference images and fuse them into one brand-new garment/outfit, generating a single new-design reference image.
Parts list (strictly matching reference order):
${lines}
Requirements: from each image take ONLY the specified part; ignore all other garments, the person, face, hair, skin, background and accessories in that image — nothing unspecified may appear in the result. Combine the taken parts into one structurally coherent new garment/outfit with natural joins and seams and balanced proportions, like a single finished piece — not a side-by-side display, no collage look. Preserve each taken part's original design, colors, materials, patterns, fit/looseness and details exactly; do not recolor, slim or beautify-normalize any part, or invent unspecified items. White-background flat lay or invisible-body display, fully in frame with margin, nothing cropped. No person, face, hair, skin or human figure.${extra ? ` Extra: ${extra}.` : ''} No text, labels or borders.`;
  }
  const names = items.map((item, index) => `${index + 1}. ${item.title}`).join('\n');
  if (lang === 'zh')
    return `${dim}\n把所附 ${items.length} 张参考图中的服装单品组合成一套完整穿搭套装，生成一张套装参考图。
单品清单（与参考图顺序对应）：
${names}
要求：所有单品都要出现且只出现一次，按穿搭逻辑整齐陈列为白底平铺或隐形人台展示（上装在上、下装在下、鞋履配饰在侧），完整入画留边距、不裁断。保留每件单品的款式、颜色、材质、版型松紧、长度与细节原样，不要改色、不要增删单品、不要把多件融成一件、不要把单品修细或美化归一。不出现人物、脸、头发、皮肤或人体。${extra ? `补充要求：${extra}。` : ''}无文字、无标签、无边框。`;
  return `${dim}\nCombine the clothing items from the ${items.length} attached reference images into one complete outfit set and generate a single outfit reference image.
Items (in reference order):
${names}
Requirements: every item appears exactly once, arranged by outfit logic as a white-background flat lay or invisible-body display (tops above, bottoms below, footwear and accessories to the side), fully in frame with margin, nothing cropped. Preserve each item's design, colors, materials, fit/looseness, length and details exactly; do not recolor, add, remove or merge items, and do not slim or beautify-normalize any item. No person, face, hair, skin or human figure.${extra ? ` Extra: ${extra}.` : ''} No text, labels or borders.`;
}

// 识别组件接口（计 1 次额度，失败回补，上游原文透传）。
export async function analyzeCostumeComponents(
  input: File | { imageUrl: string },
  scope?: CostumeScope,
): Promise<{
  components: { type: string; label: string; description: string }[];
  remaining: number;
  notFound?: boolean;
}> {
  const token = getAuthToken();
  if (!token) throw Error('login_required');
  const base = (import.meta.env.VITE_IMAGE_JOB_API_URL || '/api').replace(/\/+$/, '');
  let body: BodyInit;
  const headers: Record<string, string> = { Authorization: `Bearer ${token}` };
  if (input instanceof File) {
    const form = new FormData();
    form.set('image', input, input.name || 'costume.png');
    if (scope) form.set('scope', JSON.stringify(scope));
    body = form;
  } else {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify({ image_url: input.imageUrl, ...(scope ? { scope } : {}) });
  }
  const response = await fetch(`${base}/costume-components/analyze`, {
    method: 'POST',
    headers,
    body,
  });
  const payload = await response.json().catch(() => null);
  if (!response.ok) {
    if (response.status === 401) throw Error('token_invalid');
    const err = payload?.error || {};
    const raw = err.detail || err.message || `HTTP ${response.status}`;
    throw Error(
      err.source && err.source !== 'site'
        ? `${err.source} 上游错误 HTTP ${err.status || response.status}：${raw}`
        : raw,
    );
  }
  return payload;
}
