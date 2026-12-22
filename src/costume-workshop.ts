// 服装工坊纯逻辑：拆解组件状态机、融合清单、提取/融合提示词，供 UI 与单测共用。
import { getSiteToken } from './generation';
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

// 单品提取提示词：只提取该组件，去人去其他衣物，白底单品图。
export function componentExtractionPrompt(component: Pick<CostumeComponent, 'type' | 'label' | 'description'>): string {
  return `From the attached outfit image, extract ONLY this single clothing item: ${component.label} (${component.type})${component.description ? ` — ${component.description}` : ''}.
Show it alone as a clean product reference on a plain white background, front-facing, fully in frame with margin, arranged as a flat lay or invisible-body display.
Remove the person, face, hair, skin, body parts, mannequin, original background, and ALL other garments, shoes and accessories that are not this item. Do not include any human figure or any other clothing piece.
Preserve this item's original design, silhouette, proportions, colors, fabric texture, patterns and decorative details as faithfully as possible. Do not invent extra details. No text, labels, added logos or borders.`;
}

// 融合清单：2-8 件，可排序/移除；条目为图库素材或上传图。
export interface FusionItem {
  id: string;
  title: string;
  thumbnail: string;
  reference?: Reference;
  file?: File;
}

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
export const fusionReady = (list: FusionItem[]) => list.length >= FUSION_MIN && list.length <= FUSION_MAX;

// 融合提示词：多单品组合成完整套装平铺图，不加人物。
export function fusionPrompt(items: FusionItem[], supplement: string, lang: Lang): string {
  const names = items.map((item, index) => `${index + 1}. ${item.title}`).join('\n');
  const extra = supplement.trim();
  if (lang === 'zh')
    return `把所附 ${items.length} 张参考图中的服装单品组合成一套完整穿搭套装，生成一张套装参考图。
单品清单（与参考图顺序对应）：
${names}
要求：所有单品都要出现且只出现一次，按穿搭逻辑整齐陈列为白底平铺或隐形人台展示（上装在上、下装在下、鞋履配饰在侧），完整入画留边距、不裁断。保留每件单品的款式、颜色、材质与细节，不要改色、不要增删单品、不要把多件融成一件。不出现人物、脸、头发、皮肤或人体。${extra ? `补充要求：${extra}。` : ''}无文字、无标签、无边框。`;
  return `Combine the clothing items from the ${items.length} attached reference images into one complete outfit set and generate a single outfit reference image.
Items (in reference order):
${names}
Requirements: every item appears exactly once, arranged by outfit logic as a white-background flat lay or invisible-body display (tops above, bottoms below, footwear and accessories to the side), fully in frame with margin, nothing cropped. Preserve each item's design, colors, materials and details; do not recolor, add, remove or merge items. No person, face, hair, skin or human figure.${extra ? ` Extra: ${extra}.` : ''} No text, labels or borders.`;
}

// 识别组件接口（计 1 次额度，失败回补，上游原文透传）。
export async function analyzeCostumeComponents(
  input: File | { imageUrl: string },
): Promise<{ components: { type: string; label: string; description: string }[]; remaining: number }> {
  const token = getSiteToken();
  if (!token) throw Error('login_required');
  const base = (import.meta.env.VITE_IMAGE_JOB_API_URL || '/api').replace(/\/+$/, '');
  let body: BodyInit;
  const headers: Record<string, string> = { Authorization: `Bearer ${token}` };
  if (input instanceof File) {
    const form = new FormData();
    form.set('image', input, input.name || 'costume.png');
    body = form;
  } else {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify({ image_url: input.imageUrl });
  }
  const response = await fetch(`${base}/costume-components/analyze`, {
    method: 'POST',
    headers,
    body,
  });
  const payload = await response.json().catch(() => null);
  if (!response.ok) {
    if (response.status === 401) throw Error('login_required');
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
