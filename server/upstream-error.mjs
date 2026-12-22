// 上游错误原文透传：只做脱敏与截断，不改写上游消息。
const MAX_DETAIL = 500;

export function sanitizeUpstreamDetail(value, secrets = []) {
  let text = typeof value === 'string' ? value : '';
  for (const secret of secrets)
    if (secret) text = text.split(secret).join('[redacted]');
  return text
    .replace(/data:image\/[^\s"'<>]+/gi, '[image omitted]')
    .replace(/Bearer\s+[^\s"'<>]+/gi, 'Bearer [redacted]')
    .replace(/\bsk-[\w-]+/g, '[redacted]')
    .replace(
      /\b(api[_-]?key|access[_-]?token|refresh[_-]?token|token|cookie|password|authorization|secret)\b\s*[:=]\s*[^\s,;"'<>]+/gi,
      '$1=[redacted]',
    )
    .replace(/([?&][\w-]+=)[^\s&#"'<>]*/g, '$1[redacted]')
    .replace(/[A-Za-z0-9+/=_-]{64,}/g, '[redacted]')
    .replace(/[\u0000-\u001f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_DETAIL);
}

function rawMessage(payload) {
  if (!payload || typeof payload !== 'object') return '';
  const candidates = [
    payload.error?.message,
    typeof payload.error === 'string' ? payload.error : '',
    payload.detail?.message,
    typeof payload.detail === 'string' ? payload.detail : '',
    payload.message,
    payload.promptFeedback?.blockReason,
    payload.candidates?.[0]?.finishReason,
  ];
  for (const candidate of candidates)
    if (typeof candidate === 'string' && candidate.trim()) return candidate;
  return '';
}

// 从上游响应提取原文：优先 message/error/detail 字段，其次非 JSON 文本，
// 再其次状态行。payload 存在但无消息字段时附上脱敏后的 JSON 摘要。
export function upstreamErrorDetail({ status, statusText = '', payload = null, text = '', secrets = [] } = {}) {
  const message = rawMessage(payload);
  if (message) return sanitizeUpstreamDetail(message, secrets);
  const plain = typeof text === 'string' ? text.replace(/<[^>]*>/g, ' ') : '';
  if (plain.trim() && !payload) return sanitizeUpstreamDetail(plain, secrets);
  if (payload && typeof payload === 'object' && Object.keys(payload).length)
    return sanitizeUpstreamDetail(JSON.stringify(payload), secrets);
  return sanitizeUpstreamDetail(`HTTP ${status || 502}${statusText ? ` ${statusText}` : ''}`, secrets);
}
