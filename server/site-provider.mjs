// 本站 Gemini provider（flow2api generateContent）与站点鉴权工具。
// 阶段3 预留：job 持久化/额度将在 index.mjs 的 job 生命周期钩子处接入。
import { createHmac, timingSafeEqual } from 'node:crypto';

export const SITE_MODEL = 'nano-banana-3';

const ASPECT_RATIOS = {
  '1024x1536': '2:3',
  '1536x1024': '3:2',
  '1024x1024': '1:1',
  '2048x2048': '1:1',
};

export function aspectRatioForSize(size) {
  return ASPECT_RATIOS[size] || null;
}

// 前端传任何 model 都映射到白名单模型，不拒绝请求。
export function siteModel() {
  return SITE_MODEL;
}

export function buildGeminiRequest({ prompt, size, images }) {
  const parts = [{ text: prompt }];
  for (const image of images)
    parts.push({
      inlineData: { mimeType: 'image/webp', data: Buffer.from(image).toString('base64') },
    });
  const generationConfig = { responseModalities: ['IMAGE'] };
  const aspectRatio = aspectRatioForSize(size);
  if (aspectRatio) generationConfig.imageConfig = { aspectRatio };
  return { contents: [{ role: 'user', parts }], generationConfig };
}

export function parseGeminiResult(payload) {
  const parts = payload?.candidates?.[0]?.content?.parts;
  if (Array.isArray(parts))
    for (const part of parts) {
      const inline = part?.inlineData || part?.inline_data;
      const data = inline?.data;
      const mime = inline?.mimeType || inline?.mime_type || 'image/png';
      if (
        typeof data === 'string' &&
        data.length > 0 &&
        data.length <= 100_000_000 &&
        data.length % 4 === 0 &&
        /^[A-Za-z0-9+/]+={0,2}$/.test(data) &&
        ['image/png', 'image/jpeg', 'image/webp'].includes(mime)
      )
        return `data:${mime};base64,${data}`;
    }
  return null;
}

// 上游错误原文透传见 upstream-error.mjs，不再自编映射文案。

const TOKEN_TTL_MS = 30 * 24 * 60 * 60 * 1000;

export function signSiteToken(secret, now = Date.now()) {
  const payload = Buffer.from(JSON.stringify({ exp: now + TOKEN_TTL_MS })).toString('base64url');
  const signature = createHmac('sha256', secret).update(payload).digest('base64url');
  return `v1.${payload}.${signature}`;
}

export function verifySiteToken(secret, token, now = Date.now()) {
  if (!secret || typeof token !== 'string') return false;
  const [version, payload, signature] = token.split('.');
  if (version !== 'v1' || !payload || !signature) return false;
  const expected = createHmac('sha256', secret).update(payload).digest('base64url');
  const a = Buffer.from(signature);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return false;
  try {
    const { exp } = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    return typeof exp === 'number' && exp > now;
  } catch {
    return false;
  }
}

export function passwordMatches(expected, supplied) {
  if (!expected || typeof supplied !== 'string' || !supplied) return false;
  const a = Buffer.from(supplied);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}
