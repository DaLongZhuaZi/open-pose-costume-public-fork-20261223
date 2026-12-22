// 服务端历史/额度/统计持久化（node:sqlite，零新依赖）。
// DB 只存元数据，结果图存 dataDir/history/ 文件。
import { DatabaseSync } from 'node:sqlite';
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { classifyLegacyJob, normalizeCategory } from './job-category.mjs';

export const TERMINAL_STATUSES = ['succeeded', 'failed', 'cancelled'];
const ACTIVE_STATUSES = ['queued', 'generating'];
const DAY_MS = 24 * 60 * 60 * 1000;

// 每日额度按 Asia/Shanghai 自然日切分。
export function shanghaiDayStart(now = Date.now()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date(now));
  const get = (type) => parts.find((p) => p.type === type).value;
  return Date.parse(`${get('year')}-${get('month')}-${get('day')}T00:00:00+08:00`);
}

const EXT_BY_MIME = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' };
const MIME_BY_EXT = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp' };

export class HistoryStore {
  constructor({
    dataDir,
    dailyLimit = 100,
    retentionDays = 90,
    maxRecords = 500,
    maxBytes = 2 * 1024 * 1024 * 1024,
  } = {}) {
    if (!dataDir) throw new Error('dataDir required');
    this.dataDir = dataDir;
    this.historyDir = join(dataDir, 'history');
    this.dailyLimit = dailyLimit;
    this.retentionMs = retentionDays * DAY_MS;
    this.maxRecords = maxRecords;
    this.maxBytes = maxBytes;
    mkdirSync(this.historyDir, { recursive: true });
    this.db = new DatabaseSync(join(dataDir, 'opc.db'));
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS jobs (
        id TEXT PRIMARY KEY,
        route TEXT NOT NULL,
        model TEXT NOT NULL,
        prompt TEXT NOT NULL,
        refs TEXT NOT NULL DEFAULT '[]',
        size TEXT NOT NULL,
        quality TEXT NOT NULL,
        status TEXT NOT NULL,
        attempt INTEGER NOT NULL DEFAULT 0,
        error_code TEXT,
        error_detail TEXT,
        error_source TEXT,
        error_status INTEGER,
        result_file TEXT,
        result_url TEXT,
        result_bytes INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        finished_at INTEGER,
        duration_ms INTEGER
      );
      CREATE INDEX IF NOT EXISTS idx_jobs_created ON jobs(created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_jobs_route_created ON jobs(route, created_at);
    `);
    // 旧库迁移：补上游错误来源/状态列。
    const columns = new Set(
      this.db.prepare('PRAGMA table_info(jobs)').all().map((row) => row.name),
    );
    if (!columns.has('error_source')) this.db.exec('ALTER TABLE jobs ADD COLUMN error_source TEXT');
    if (!columns.has('error_status')) this.db.exec('ALTER TABLE jobs ADD COLUMN error_status INTEGER');
    if (!columns.has('category')) this.db.exec('ALTER TABLE jobs ADD COLUMN category TEXT');
    this.backfillCategories();
    this.markInterrupted();
  }

  // 服务重启后未完成 job 标 failed(interrupted)，不悬空、不扣额度。
  markInterrupted(now = Date.now()) {
    const result = this.db
      .prepare(
        `UPDATE jobs SET status='failed', error_code='interrupted',
           error_detail='服务重启，任务已中断，请重新生成。', error_source='site',
           finished_at=?, updated_at=?, duration_ms=?-created_at
         WHERE status IN ('queued','generating')`,
      )
      .run(now, now, now);
    return Number(result.changes || 0);
  }

  // 旧记录无 category：按提示词特征回填功能渠道（图库分类用）。
  backfillCategories() {
    const rows = this.db
      .prepare("SELECT id, route, prompt FROM jobs WHERE category IS NULL OR category=''")
      .all();
    if (!rows.length) return 0;
    const update = this.db.prepare('UPDATE jobs SET category=? WHERE id=?');
    for (const row of rows) update.run(classifyLegacyJob(row.prompt, row.route), row.id);
    return rows.length;
  }

  insert({ id, route, model, prompt, refs, size, quality, createdAt, category }) {
    this.db
      .prepare(
        `INSERT INTO jobs (id, route, model, prompt, refs, size, quality, status, created_at, updated_at, category)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'queued', ?, ?, ?)`,
      )
      .run(id, route, model, prompt, JSON.stringify(refs || []), size, quality, createdAt, createdAt,
        normalizeCategory(category, prompt, route));
  }

  // 状态流转；终态不被覆盖（取消已完成 job 不改历史）。
  updateStatus(id, status, { attempt, errorCode, errorDetail, errorSource, errorStatus, now = Date.now() } = {}) {
    const row = this.db.prepare('SELECT status, created_at FROM jobs WHERE id=?').get(id);
    if (!row || TERMINAL_STATUSES.includes(row.status)) return false;
    const terminal = TERMINAL_STATUSES.includes(status);
    this.db
      .prepare(
        `UPDATE jobs SET status=?, attempt=COALESCE(?, attempt),
           error_code=COALESCE(?, error_code), error_detail=COALESCE(?, error_detail),
           error_source=COALESCE(?, error_source), error_status=COALESCE(?, error_status),
           updated_at=?, finished_at=?, duration_ms=? WHERE id=?`,
      )
      .run(
        status,
        attempt ?? null,
        errorCode ?? null,
        errorDetail ?? null,
        errorSource ?? null,
        errorStatus ?? null,
        now,
        terminal ? now : null,
        terminal ? now - row.created_at : null,
        id,
      );
    return true;
  }

  // 结果落盘：data URL 解码写文件；https URL 尝试下载（限大小/类型），失败则存 URL 兜底。
  async saveResult(id, result) {
    if (typeof result !== 'string' || !result) return null;
    const dataMatch = result.match(/^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=]+)$/);
    if (dataMatch) {
      const bytes = Buffer.from(dataMatch[2], 'base64');
      return this.writeResultFile(id, bytes, EXT_BY_MIME[dataMatch[1]]);
    }
    if (/^https:\/\//.test(result)) {
      try {
        const response = await fetch(result, {
          signal: AbortSignal.timeout(60_000),
          redirect: 'follow',
          headers: { Accept: 'image/png,image/jpeg,image/webp' },
        });
        const mime = (response.headers.get('content-type') || '').split(';')[0].trim();
        if (!response.ok || !EXT_BY_MIME[mime]) throw new Error('bad result');
        const bytes = Buffer.from(await response.arrayBuffer());
        if (!bytes.length || bytes.length > 25 * 1024 * 1024) throw new Error('bad size');
        return this.writeResultFile(id, bytes, EXT_BY_MIME[mime]);
      } catch {
        this.db.prepare('UPDATE jobs SET result_url=? WHERE id=?').run(result, id);
        return { file: null, url: result, bytes: 0 };
      }
    }
    return null;
  }

  writeResultFile(id, bytes, ext) {
    const file = `${id}.${ext}`;
    writeFileSync(join(this.historyDir, file), bytes);
    this.db
      .prepare('UPDATE jobs SET result_file=?, result_bytes=? WHERE id=?')
      .run(file, bytes.length, id);
    return { file, url: null, bytes: bytes.length };
  }

  // 今日已计额度：route=site 生图 + route=analyze 图片分析，succeeded 或进行中计；
  // failed/cancelled 不扣（自动回补）。
  quotaUsed(now = Date.now()) {
    const row = this.db
      .prepare(
        `SELECT COUNT(*) AS n FROM jobs
         WHERE route IN ('site','analyze') AND created_at>=? AND status IN ('queued','generating','succeeded')`,
      )
      .get(shanghaiDayStart(now));
    return Number(row.n);
  }

  remaining(now = Date.now()) {
    return Math.max(0, this.dailyLimit - this.quotaUsed(now));
  }

  rowToItem(row, now = Date.now()) {
    const expiresAt = row.created_at + this.retentionMs;
    return {
      id: row.id,
      route: row.route,
      category: row.category || classifyLegacyJob(row.prompt, row.route),
      model: row.model,
      prompt: row.prompt,
      references: JSON.parse(row.refs || '[]'),
      size: row.size,
      quality: row.quality,
      status: row.status,
      attempt: row.attempt,
      error: row.error_code
        ? {
            message: row.error_code,
            detail: row.error_detail || '',
            ...(row.error_source ? { source: row.error_source } : {}),
            ...(row.error_status ? { status: row.error_status } : {}),
          }
        : null,
      hasImage: Boolean(row.result_file || row.result_url),
      resultBytes: row.result_bytes,
      createdAt: new Date(row.created_at).toISOString(),
      updatedAt: new Date(row.updated_at).toISOString(),
      finishedAt: row.finished_at ? new Date(row.finished_at).toISOString() : null,
      durationMs: row.duration_ms,
      expiresAt: new Date(expiresAt).toISOString(),
      expiringSoon: expiresAt - now <= 7 * DAY_MS,
    };
  }

  list({ page = 1, limit = 20, status = '', category = '' } = {}, now = Date.now()) {
    const safeLimit = Math.min(100, Math.max(1, Math.floor(limit) || 20));
    const safePage = Math.max(1, Math.floor(page) || 1);
    const where = [];
    const params = [];
    if (['queued', 'generating', 'succeeded', 'failed', 'cancelled'].includes(status)) {
      where.push('status=?');
      params.push(status);
      // 图库只看有图的成功记录。
      if (status === 'succeeded') where.push('(result_file IS NOT NULL OR result_url IS NOT NULL)');
    }
    if (category && category !== 'all') {
      where.push('category=?');
      params.push(category);
    }
    const clause = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const total = Number(
      this.db.prepare(`SELECT COUNT(*) AS n FROM jobs ${clause}`).get(...params).n,
    );
    const rows = this.db
      .prepare(`SELECT * FROM jobs ${clause} ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?`)
      .all(...params, safeLimit, (safePage - 1) * safeLimit);
    return {
      page: safePage,
      limit: safeLimit,
      total,
      pages: Math.max(1, Math.ceil(total / safeLimit)),
      items: rows.map((row) => this.rowToItem(row, now)),
      categories: this.categoryCounts(),
    };
  }

  // 图库分类计数：成功且有图的记录按功能渠道统计。
  categoryCounts() {
    const counts = {};
    for (const row of this.db
      .prepare(
        `SELECT category, COUNT(*) AS n FROM jobs
         WHERE status='succeeded' AND (result_file IS NOT NULL OR result_url IS NOT NULL)
         GROUP BY category`,
      )
      .all())
      counts[row.category || 'other'] = Number(row.n);
    return counts;
  }

  exportAll(now = Date.now()) {
    const rows = this.db.prepare('SELECT * FROM jobs ORDER BY created_at DESC, id DESC').all();
    return {
      exportedAt: new Date(now).toISOString(),
      total: rows.length,
      items: rows.map((row) => this.rowToItem(row, now)),
    };
  }

  get(id) {
    return this.db.prepare('SELECT * FROM jobs WHERE id=?').get(id) || null;
  }

  image(id) {
    const row = this.get(id);
    if (!row) return null;
    if (row.result_file) {
      const path = join(this.historyDir, basename(row.result_file));
      if (existsSync(path)) {
        const ext = path.split('.').pop().toLowerCase();
        return { bytes: readFileSync(path), mime: MIME_BY_EXT[ext] || 'application/octet-stream' };
      }
    }
    if (row.result_url) return { url: row.result_url };
    return null;
  }

  delete(id) {
    const row = this.get(id);
    if (!row) return false;
    if (row.result_file) rmSync(join(this.historyDir, basename(row.result_file)), { force: true });
    this.db.prepare('DELETE FROM jobs WHERE id=?').run(id);
    return true;
  }

  stats(now = Date.now()) {
    const dayStart = shanghaiDayStart(now);
    const byStatus = {};
    for (const row of this.db
      .prepare('SELECT status, COUNT(*) AS n FROM jobs WHERE created_at>=? GROUP BY status')
      .all(dayStart))
      byStatus[row.status] = Number(row.n);
    const routes = {};
    for (const row of this.db
      .prepare('SELECT route, COUNT(*) AS n FROM jobs WHERE created_at>=? GROUP BY route')
      .all(dayStart))
      routes[row.route] = Number(row.n);
    const avg = this.db
      .prepare(
        `SELECT AVG(duration_ms) AS a FROM jobs
         WHERE created_at>=? AND duration_ms IS NOT NULL AND status IN ('succeeded','failed','cancelled')`,
      )
      .get(dayStart);
    const totals = this.db
      .prepare('SELECT COUNT(*) AS n, COALESCE(SUM(result_bytes),0) AS bytes FROM jobs')
      .get();
    const today =
      (byStatus.queued || 0) +
      (byStatus.generating || 0) +
      (byStatus.succeeded || 0) +
      (byStatus.failed || 0) +
      (byStatus.cancelled || 0);
    return {
      date: new Date(dayStart).toISOString(),
      today,
      succeeded: byStatus.succeeded || 0,
      failed: byStatus.failed || 0,
      cancelled: byStatus.cancelled || 0,
      active: (byStatus.queued || 0) + (byStatus.generating || 0),
      avgDurationMs: avg.a == null ? null : Math.round(avg.a),
      dailyLimit: this.dailyLimit,
      remaining: this.remaining(now),
      routes,
      totalRecords: Number(totals.n),
      totalBytes: Number(totals.bytes),
    };
  }

  // 保留 90 天 / 最多 500 条 / 结果图 2GB，超限删最旧（进行中不删）。
  cleanup(now = Date.now()) {
    let removed = 0;
    const expired = this.db
      .prepare(
        `SELECT id FROM jobs WHERE created_at<? AND status IN ('succeeded','failed','cancelled')`,
      )
      .all(now - this.retentionMs);
    for (const row of expired) if (this.delete(row.id)) removed++;
    const oldestFinished = () =>
      this.db
        .prepare(
          `SELECT id FROM jobs WHERE status IN ('succeeded','failed','cancelled')
           ORDER BY created_at ASC, id ASC LIMIT 1`,
        )
        .get();
    while (Number(this.db.prepare('SELECT COUNT(*) AS n FROM jobs').get().n) > this.maxRecords) {
      const row = oldestFinished();
      if (!row || !this.delete(row.id)) break;
      removed++;
    }
    const totalBytes = () =>
      Number(
        this.db.prepare('SELECT COALESCE(SUM(result_bytes),0) AS b FROM jobs').get().b,
      );
    while (totalBytes() > this.maxBytes) {
      const row = this.db
        .prepare(
          `SELECT id FROM jobs WHERE result_bytes>0 AND status IN ('succeeded','failed','cancelled')
           ORDER BY created_at ASC, id ASC LIMIT 1`,
        )
        .get();
      if (!row || !this.delete(row.id)) break;
      removed++;
    }
    return removed;
  }

  close() {
    this.db.close();
  }
}

export function createHistoryStoreFromEnv(env = process.env) {
  return new HistoryStore({
    dataDir: env.OPC_DATA_DIR || '/opt/opc/data',
    dailyLimit: Number(env.OPC_DAILY_LIMIT || 100),
    retentionDays: Number(env.OPC_RETENTION_DAYS || 90),
    maxRecords: Number(env.OPC_MAX_RECORDS || 500),
    maxBytes: Number(env.OPC_MAX_BYTES || 2 * 1024 * 1024 * 1024),
  });
}

export function historyDirSize(store) {
  try {
    return statSync(store.historyDir).size;
  } catch {
    return 0;
  }
}
