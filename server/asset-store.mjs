// MCP overlay 素材库：SQLite assets 表 + 图片文件（dataDir/assets/）。
// 与 history-store 共用同一 opc.db（WAL），各自连接。
import { DatabaseSync } from 'node:sqlite';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';

export const ASSET_KINDS = ['pose', 'costume', 'character'];
const EXT_BY_MIME = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' };
const MIME_BY_EXT = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp' };
export const ASSET_ID_PATTERN = /^mcp-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function cleanText(value, max = 200) {
  return typeof value === 'string' ? value.replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, max) : '';
}
function cleanList(value, maxItems = 30) {
  if (Array.isArray(value)) return value.map((v) => cleanText(String(v), 60)).filter(Boolean).slice(0, maxItems);
  if (typeof value === 'string') return value.split(/[,，\s]+/).map((v) => v.trim()).filter(Boolean).slice(0, maxItems);
  return [];
}

export class AssetStore {
  constructor({ dataDir } = {}) {
    if (!dataDir) throw new Error('dataDir required');
    this.dataDir = dataDir;
    this.assetsDir = join(dataDir, 'assets');
    mkdirSync(this.assetsDir, { recursive: true });
    this.db = new DatabaseSync(join(dataDir, 'opc.db'));
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS assets (
        id TEXT PRIMARY KEY,
        kind TEXT NOT NULL,
        title_zh TEXT NOT NULL,
        title_en TEXT NOT NULL DEFAULT '',
        keywords_zh TEXT NOT NULL DEFAULT '',
        keywords_en TEXT NOT NULL DEFAULT '',
        category TEXT NOT NULL DEFAULT '',
        tags TEXT NOT NULL DEFAULT '[]',
        image_file TEXT NOT NULL,
        image_mime TEXT NOT NULL,
        image_bytes INTEGER NOT NULL DEFAULT 0,
        width INTEGER,
        height INTEGER,
        enabled INTEGER NOT NULL DEFAULT 1,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_assets_kind_enabled ON assets(kind, enabled);
    `);
    this.version = 0; // 进程内版本号，写操作递增，用于 catalog 缓存失效
  }

  rowToAsset(row) {
    if (!row) return null;
    return {
      id: row.id,
      kind: row.kind,
      title: { zh: row.title_zh, en: row.title_en || row.title_zh },
      keywords: { zh: row.keywords_zh, en: row.keywords_en },
      category: row.category,
      tags: JSON.parse(row.tags || '[]'),
      imageFile: row.image_file,
      imageMime: row.image_mime,
      imageBytes: row.image_bytes,
      width: row.width,
      height: row.height,
      enabled: Boolean(row.enabled),
      createdAt: new Date(row.created_at).toISOString(),
      updatedAt: new Date(row.updated_at).toISOString(),
    };
  }

  get(id) {
    return this.rowToAsset(this.db.prepare('SELECT * FROM assets WHERE id=?').get(id));
  }

  list({ kind, keyword, includeDisabled = true, limit = 100 } = {}) {
    const rows = this.db.prepare('SELECT * FROM assets ORDER BY created_at DESC').all();
    const kw = cleanText(keyword || '', 100).toLocaleLowerCase();
    return rows
      .map((row) => this.rowToAsset(row))
      .filter((a) => (!kind || a.kind === kind) && (includeDisabled || a.enabled))
      .filter((a) => !kw || [a.id, a.title.zh, a.title.en, a.keywords.zh, a.keywords.en, a.category, ...a.tags]
        .join(' ').toLocaleLowerCase().includes(kw))
      .slice(0, Math.min(Math.max(1, limit || 100), 500));
  }

  // image: { bytes: Buffer, mime, width, height }
  add({ kind, title, titleEn, keywords, keywordsEn, category, tags, image }) {
    if (!ASSET_KINDS.includes(kind)) throw new Error('invalid_kind');
    const titleZh = cleanText(title, 120);
    if (!titleZh) throw new Error('title_required');
    const ext = EXT_BY_MIME[image?.mime];
    if (!ext || !image.bytes?.length) throw new Error('invalid_image');
    const id = `mcp-${randomUUID()}`;
    const file = `${id}.${ext}`;
    writeFileSync(join(this.assetsDir, file), image.bytes);
    const now = Date.now();
    this.db.prepare(
      `INSERT INTO assets (id, kind, title_zh, title_en, keywords_zh, keywords_en, category, tags,
         image_file, image_mime, image_bytes, width, height, enabled, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`,
    ).run(id, kind, titleZh, cleanText(titleEn, 120), cleanText(keywords, 500), cleanText(keywordsEn, 500),
      cleanText(category, 60), JSON.stringify(cleanList(tags)), file, image.mime, image.bytes.length,
      image.width || null, image.height || null, now, now);
    this.version++;
    return this.get(id);
  }

  update(id, patch = {}) {
    const current = this.get(id);
    if (!current) return null;
    const fields = [];
    const values = [];
    const set = (column, value) => { fields.push(`${column}=?`); values.push(value); };
    if (patch.title !== undefined) {
      const title = cleanText(patch.title, 120);
      if (!title) throw new Error('title_required');
      set('title_zh', title);
    }
    if (patch.titleEn !== undefined) set('title_en', cleanText(patch.titleEn, 120));
    if (patch.keywords !== undefined) set('keywords_zh', cleanText(patch.keywords, 500));
    if (patch.keywordsEn !== undefined) set('keywords_en', cleanText(patch.keywordsEn, 500));
    if (patch.category !== undefined) set('category', cleanText(patch.category, 60));
    if (patch.tags !== undefined) set('tags', JSON.stringify(cleanList(patch.tags)));
    if (patch.enabled !== undefined) set('enabled', patch.enabled ? 1 : 0);
    if (patch.image) {
      const ext = EXT_BY_MIME[patch.image.mime];
      if (!ext || !patch.image.bytes?.length) throw new Error('invalid_image');
      const file = `${id}.${ext}`;
      writeFileSync(join(this.assetsDir, file), patch.image.bytes);
      if (current.imageFile !== file) rmSync(join(this.assetsDir, current.imageFile), { force: true });
      set('image_file', file);
      set('image_mime', patch.image.mime);
      set('image_bytes', patch.image.bytes.length);
      set('width', patch.image.width || null);
      set('height', patch.image.height || null);
    }
    if (!fields.length) return current;
    fields.push('updated_at=?');
    values.push(Date.now(), id);
    this.db.prepare(`UPDATE assets SET ${fields.join(', ')} WHERE id=?`).run(...values);
    this.version++;
    return this.get(id);
  }

  // 软删：enabled=0，可经 update_asset enabled=true 恢复；图片文件保留。
  remove(id) {
    const current = this.get(id);
    if (!current) return null;
    if (current.enabled) {
      this.db.prepare('UPDATE assets SET enabled=0, updated_at=? WHERE id=?').run(Date.now(), id);
      this.version++;
    }
    return this.get(id);
  }

  image(id) {
    const asset = this.get(id);
    if (!asset) return null;
    const path = join(this.assetsDir, asset.imageFile);
    if (!existsSync(path)) return null;
    return { bytes: readFileSync(path), mime: asset.imageMime, enabled: asset.enabled };
  }

  enabledAssets() {
    return this.db.prepare('SELECT * FROM assets WHERE enabled=1 ORDER BY created_at ASC').all()
      .map((row) => this.rowToAsset(row));
  }
}

// 转前端 Reference 格式。imagePath 为同源相对路径，前端 <img> 与生成提交都走它。
export function assetToReference(asset) {
  const image = `api/assets/${asset.id}/image`;
  const categoryId = asset.category || 'mine';
  return {
    id: asset.id,
    kind: asset.kind,
    code: asset.id.slice(0, 12).toUpperCase(),
    title: asset.title,
    category: { id: categoryId, zh: asset.category || '我的素材', en: asset.category || 'My assets' },
    series: { zh: '我的素材库', en: 'My asset library' },
    extended: false,
    source: 'mcp',
    collection: 'mine',
    keywords: {
      zh: [asset.title.zh, asset.keywords.zh, ...asset.tags].filter(Boolean).join(' '),
      en: [asset.title.en, asset.keywords.en, ...asset.tags].filter(Boolean).join(' '),
    },
    tags: asset.tags.map((tag) => ({ id: tag, zh: tag, en: tag })),
    variants: [{
      id: `${asset.id}-front`,
      angle: 'front',
      label: { zh: '正面', en: 'Front' },
      thumbnail: image,
      image,
      original: image,
    }],
  };
}

// 基础 catalog + enabled MCP 素材合并；stats 同步增量。preview 只追加素材条目（保持小体积语义：
// preview 是首屏占位，追加少量 MCP 素材无妨，stats 不动以免与全量不一致时闪烁——实际前端以全量为准）。
export function mergeCatalog(base, assets, { preview = false } = {}) {
  const additions = assets.map(assetToReference);
  const items = [...base.items, ...additions];
  const stats = { ...base.stats };
  if (!preview) {
    for (const asset of assets) {
      if (asset.kind === 'pose') { stats.poseGroups += 1; stats.poseImages += 1; }
      if (asset.kind === 'costume') stats.costumes += 1;
      if (asset.kind === 'character') stats.characters += 1;
      stats.references += 1;
      stats.images += 1;
    }
  }
  return { items, stats };
}
