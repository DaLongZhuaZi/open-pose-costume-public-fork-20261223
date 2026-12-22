import { getAuthToken } from './generation';

// 文字描述素材库客户端（与后端 /api/descriptions 对接，登录鉴权）。
export interface DescriptionItem {
  id: string;
  title: string;
  keywords: string;
  category: string;
  tags: string[];
  text: string;
  enabled: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface DescriptionInput {
  title: string;
  keywords?: string;
  category?: string;
  tags?: string[];
  text: string;
  enabled?: boolean;
}

export function filterDescriptions(
  items: DescriptionItem[],
  { keyword = '', category = '' }: { keyword?: string; category?: string } = {},
): DescriptionItem[] {
  const kw = keyword.trim().toLocaleLowerCase();
  return items
    .filter((item) => item.enabled)
    .filter((item) => !category || item.category === category)
    .filter(
      (item) =>
        !kw ||
        [item.title, item.keywords, item.category, item.text, ...item.tags]
          .join(' ')
          .toLocaleLowerCase()
          .includes(kw),
    );
}

function apiBase(): string {
  return (import.meta.env.VITE_IMAGE_JOB_API_URL || '/api').replace(/\/+$/, '');
}

async function apiFetch(path: string, init: RequestInit = {}): Promise<Response> {
  const token = getAuthToken();
  if (!token) throw Error('login_required');
  const response = await fetch(`${apiBase()}${path}`, {
    ...init,
    headers: { ...(init.headers || {}), Authorization: `Bearer ${token}` },
  });
  if (!response.ok) {
    const payload = await response.json().catch(() => null);
    if (response.status === 401) throw Error('token_invalid');
    const err = payload?.error || {};
    const raw = err.detail || err.message || `HTTP ${response.status}`;
    throw Error(
      err.source && err.source !== 'site'
        ? `${err.source} 上游错误 HTTP ${err.status || response.status}：${raw}`
        : raw,
    );
  }
  return response;
}

export async function listDescriptions(): Promise<{
  items: DescriptionItem[];
  categories: { category: string; count: number }[];
}> {
  return (await apiFetch('/descriptions')).json();
}

export async function createDescription(input: DescriptionInput): Promise<DescriptionItem> {
  return (
    await apiFetch('/descriptions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    })
  ).json();
}

export async function updateDescription(
  id: string,
  input: Partial<DescriptionInput>,
): Promise<DescriptionItem> {
  return (
    await apiFetch(`/descriptions/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    })
  ).json();
}

export async function deleteDescription(id: string): Promise<void> {
  await apiFetch(`/descriptions/${id}`, { method: 'DELETE' });
}

// 图片生成身材描述：消耗 1 次每日额度，失败自动回补。
export async function analyzeBodyImage(
  file: File,
): Promise<{ text: string; remaining: number; dailyLimit: number }> {
  const form = new FormData();
  form.set('image', file, file.name || 'body.png');
  return (await apiFetch('/descriptions/analyze', { method: 'POST', body: form })).json();
}

// 角色工坊：面部与身材特征分析（生成标准图前锁定比例），消耗 1 次每日额度，失败自动回补。
export async function analyzeCharacterProfile(
  file: File,
): Promise<{ text: string; remaining: number; dailyLimit: number }> {
  const form = new FormData();
  form.set('image', file, file.name || 'character.png');
  return (await apiFetch('/character-profile/analyze', { method: 'POST', body: form })).json();
}
