import { getAuthToken } from './generation';
import type { ImageReference } from './generation';
import type { Kind, Reference } from './types';

export interface ServerHistoryItem {
  id: string;
  route: string;
  category: string;
  model: string;
  prompt: string;
  references: Array<{ kind: string; id: string; type: string }>;
  size: string;
  quality: string;
  status: 'queued' | 'generating' | 'succeeded' | 'failed' | 'cancelled';
  attempt: number;
  error: { message: string; detail: string; source?: string; status?: number } | null;
  hasImage: boolean;
  resultBytes: number;
  createdAt: string;
  finishedAt: string | null;
  durationMs: number | null;
  expiresAt: string;
  expiringSoon: boolean;
}

export interface ServerHistoryPage {
  page: number;
  limit: number;
  total: number;
  pages: number;
  items: ServerHistoryItem[];
  categories?: Record<string, number>;
}

export interface SiteStats {
  today: number;
  succeeded: number;
  failed: number;
  cancelled: number;
  active: number;
  avgDurationMs: number | null;
  dailyLimit: number;
  remaining: number;
  routes: Record<string, number>;
  totalRecords: number;
  totalBytes: number;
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
    throw Error(payload?.error?.detail || `HTTP ${response.status}`);
  }
  return response;
}

export async function fetchServerHistory(page = 1, limit = 20): Promise<ServerHistoryPage> {
  return (await apiFetch(`/history?page=${page}&limit=${limit}`)).json();
}

// 图库：成功且有图，按功能渠道分类筛选，附各分类计数。
export async function fetchGallery(
  page = 1,
  limit = 24,
  category = 'all',
): Promise<ServerHistoryPage> {
  const query = new URLSearchParams({ page: String(page), limit: String(limit), status: 'succeeded' });
  if (category && category !== 'all') query.set('category', category);
  return (await apiFetch(`/history?${query}`)).json();
}

export async function fetchSiteStats(): Promise<SiteStats> {
  return (await apiFetch('/stats')).json();
}

export async function fetchHistoryImageBlob(id: string): Promise<Blob> {
  return (await apiFetch(`/history/${id}/image`)).blob();
}

export async function deleteServerHistory(id: string): Promise<void> {
  await apiFetch(`/history/${id}`, { method: 'DELETE' });
}

export async function exportServerHistory(): Promise<void> {
  const payload = await (await apiFetch('/history/export')).json();
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `opc-history-${new Date().toISOString().slice(0, 10)}.json`;
  link.click();
  URL.revokeObjectURL(url);
}

export function resolveServerHistoryReferences(
  refs: ServerHistoryItem['references'],
  items: Reference[],
): { references: ImageReference[]; missingKinds: Kind[] } {
  const references: ImageReference[] = [];
  const missingKinds: Kind[] = [];
  for (const ref of refs) {
    const item = items.find(
      (candidate) => candidate.kind === ref.kind && candidate.variants.some((v) => v.id === ref.id),
    );
    if (!item) {
      // Uploaded references (type 'upload') are not stored server-side and
      // cannot be restored; report them so the UI can prompt re-upload.
      if (['pose', 'costume', 'character'].includes(ref.kind))
        missingKinds.push(ref.kind as Kind);
      continue;
    }
    const variant = item.variants.find((v) => v.id === ref.id) || item.variants[0];
    references.push({ kind: item.kind, title: item.title, keywords: item.keywords, variant });
  }
  return { references, missingKinds };
}
