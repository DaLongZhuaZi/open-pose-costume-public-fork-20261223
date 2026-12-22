import { getSiteToken } from './generation';
import type { Kind, Lang, Reference } from './types';

// 网页上传/提取保存到 overlay 素材库（与 MCP 素材同一张表，id mcp- 前缀）。
export interface SavedAsset {
  id: string;
  kind: Kind;
  title: { zh: string; en: string };
  keywords: { zh: string; en: string };
  category: string;
  tags: string[];
  enabled: boolean;
  createdAt: string;
  updatedAt: string;
}

export function isMineAsset(item: Pick<Reference, 'collection' | 'source'>): boolean {
  return item.collection === 'mine' || item.source === 'mcp';
}

export function defaultAssetTitle(kind: Kind, lang: Lang, now = new Date()): string {
  const names = {
    zh: { pose: '我的姿势', costume: '我的服饰', character: '我的人物' },
    en: { pose: 'My pose', costume: 'My outfit', character: 'My character' },
  } as const;
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${names[lang][kind]} ${month}-${day}`;
}

function apiBase(): string {
  return (import.meta.env.VITE_IMAGE_JOB_API_URL || '/api').replace(/\/+$/, '');
}

async function apiFetch(path: string, init: RequestInit = {}): Promise<Response> {
  const token = getSiteToken();
  if (!token) throw Error('login_required');
  const response = await fetch(`${apiBase()}${path}`, {
    ...init,
    headers: { ...(init.headers || {}), Authorization: `Bearer ${token}` },
  });
  if (!response.ok) {
    const payload = await response.json().catch(() => null);
    if (response.status === 401) throw Error('login_required');
    throw Error(payload?.error?.detail || payload?.error?.message || `HTTP ${response.status}`);
  }
  return response;
}

export async function saveAssetToLibrary(input: {
  file: File;
  kind: Kind;
  title: string;
  keywords?: string;
  category?: string;
  tags?: string[];
}): Promise<SavedAsset> {
  const form = new FormData();
  form.set('image', input.file, input.file.name || 'asset.png');
  form.set('kind', input.kind);
  form.set('title', input.title.trim());
  if (input.keywords?.trim()) form.set('keywords', input.keywords.trim());
  if (input.category?.trim()) form.set('category', input.category.trim());
  if (input.tags?.length) form.set('tags', input.tags.join(','));
  return (await apiFetch('/assets', { method: 'POST', body: form })).json();
}

export async function renameLibraryAsset(id: string, title: string): Promise<SavedAsset> {
  return (
    await apiFetch(`/assets/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: title.trim() }),
    })
  ).json();
}

export async function deleteLibraryAsset(id: string): Promise<void> {
  await apiFetch(`/assets/${id}`, { method: 'DELETE' });
}
