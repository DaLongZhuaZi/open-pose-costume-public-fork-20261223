import { readFile, stat } from 'node:fs/promises';
import { resolve, sep } from 'node:path';

// 本站自建素材：前端按同源相对路径解析成 http://<本站>/custom/...，
// 服务端直接读 dist 本地文件，不走网络。路径形状严格限定，防目录穿越。
export const CUSTOM_REFERENCE_PATH =
  /^\/custom\/(pose|costume|character)\/(originals|images|thumbnails)\/[A-Za-z0-9_-]+\.(png|jpg|webp)$/;

export class ReferenceError extends Error {
  constructor(status, code, detail = '') {
    super(detail || code);
    this.status = status;
    this.code = code;
    this.detail = detail;
  }
}

export const ASSET_REFERENCE_PATH =
  /^\/api\/assets\/(mcp-[0-9a-f-]{36})\/image$/;

export function createReferenceLoader({
  hosts,
  distDir,
  assetImage = null,
  maxBytes = 25 * 1024 * 1024,
  fetchImpl = fetch,
  log = (entry) => console.log(JSON.stringify(entry)),
} = {}) {
  const allowedHosts = new Set([...(hosts || [])].map((h) => String(h).toLowerCase()));
  const distRoot = resolve(distDir || '/opt/opc/dist');

  async function localCustomBuffer(url) {
    // pathname 已由 URL 解析规范化；正则只允许单段文件名，%2e%2e 等编码穿越不匹配。
    const filePath = resolve(distRoot, `.${url.pathname}`);
    if (!filePath.startsWith(`${distRoot}${sep}custom${sep}`))
      throw new ReferenceError(400, 'reference_host_not_allowed');
    let info;
    try {
      info = await stat(filePath);
    } catch {
      throw new ReferenceError(502, 'reference_unavailable', '本站参考图文件不存在，请换一张参考图。');
    }
    if (!info.isFile() || info.size > maxBytes)
      throw new ReferenceError(502, 'reference_unavailable', '本站参考图文件不可用，请换一张参考图。');
    return readFile(filePath);
  }

  return async function loadReference(urlValue, signal) {
    let url;
    try {
      url = new URL(urlValue);
    } catch {
      throw new ReferenceError(400, 'invalid_reference_url');
    }
    if (
      !url.username &&
      !url.password &&
      !url.search &&
      !url.hash &&
      ['http:', 'https:'].includes(url.protocol) &&
      CUSTOM_REFERENCE_PATH.test(url.pathname)
    )
      return localCustomBuffer(url);
    // MCP 素材库图片：同源 /api/assets/<id>/image，本地读文件（仅 enabled 素材）。
    const assetMatch = !url.username && !url.password && !url.search && !url.hash &&
      ['http:', 'https:'].includes(url.protocol) && url.pathname.match(ASSET_REFERENCE_PATH);
    if (assetMatch && assetImage) {
      const image = assetImage(assetMatch[1]);
      if (!image || !image.enabled || image.bytes.length > maxBytes)
        throw new ReferenceError(502, 'reference_unavailable', 'MCP 素材图片不存在或已下架，请换一张参考图。');
      return image.bytes;
    }
    if (
      url.protocol !== 'https:' ||
      url.username ||
      url.password ||
      url.port ||
      !allowedHosts.has(url.hostname.toLowerCase())
    ) {
      log({
        event: 'reference_host_rejected',
        hostname: url.hostname,
        pathname: url.pathname.slice(0, 200),
      });
      throw new ReferenceError(400, 'reference_host_not_allowed');
    }
    const response = await fetchImpl(url, {
      signal: AbortSignal.any([signal, AbortSignal.timeout(45_000)]),
      redirect: 'error',
      headers: { Accept: 'image/png,image/jpeg,image/webp' },
    }).catch(() => {
      throw new ReferenceError(502, 'reference_unavailable');
    });
    if (!response.ok)
      throw new ReferenceError(502, 'reference_unavailable', `HTTP ${response.status}`);
    const declared = Number(response.headers.get('Content-Length') || 0);
    if (declared > maxBytes) throw new ReferenceError(413, 'reference_too_large');
    if (!response.body) throw new ReferenceError(502, 'reference_unavailable');
    const reader = response.body.getReader();
    const chunks = [];
    let size = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) {
        await reader.cancel();
        throw new ReferenceError(413, 'reference_too_large');
      }
      chunks.push(Buffer.from(value));
    }
    return Buffer.concat(chunks);
  };
}
