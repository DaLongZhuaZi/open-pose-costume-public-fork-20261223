// 文字描述素材库：SQLite descriptions 表（与 history/assets 共用 opc.db）。
// 存详细文字描写（重点人物身材，也可通用），生成时选一条拼进提示词。软删 enabled=0。
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';

export const DESCRIPTION_ID_PATTERN = /^desc-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function cleanText(value, max = 200) {
  return typeof value === 'string'
    ? value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, ' ').trim().slice(0, max)
    : '';
}
function cleanList(value, maxItems = 30) {
  if (Array.isArray(value)) return value.map((v) => cleanText(String(v), 60)).filter(Boolean).slice(0, maxItems);
  if (typeof value === 'string') return value.split(/[,，\s]+/).map((v) => v.trim()).filter(Boolean).slice(0, maxItems);
  return [];
}

// 种子身材描述：首次建表时入库（meta 标记防删光后复活），可编辑/删除。
export const SEED_DESCRIPTIONS = [
  {
    title: '纤细苗条',
    keywords: '纤细 苗条 清瘦 骨感',
    category: '身材',
    tags: ['纤细', '女性'],
    text: '身材纤细苗条，骨架小巧，肩窄而平，锁骨线条清晰；腰肢细窄，腹部平坦，腰臀过渡柔和，臀部小巧紧致；手臂纤细修长，手指细长；双腿笔直纤细，大腿间留有空隙，小腿线条流畅，脚踝细瘦。整体轻盈单薄，带一点清冷的少年感，服装垂坠时更显修长。',
  },
  {
    title: '匀称标准',
    keywords: '匀称 标准 均衡 自然',
    category: '身材',
    tags: ['匀称', '女性'],
    text: '身材匀称标准，比例协调：肩宽适中，胸部自然饱满，腰线明显但不过分纤细，腹部平坦柔软；臀部圆润适中，与腰形成自然曲线；手臂与双腿粗细匀称，肌肉线条柔和不突出，膝盖与脚踝形态自然。整体健康耐看，穿什么版型都不挑。',
  },
  {
    title: '丰满 curvy',
    keywords: '丰满 curvy 沙漏 曲线 凹凸有致',
    category: '身材',
    tags: ['丰满', 'curvy', '女性'],
    text: '身材丰满有曲线，呈明显的沙漏型：肩部圆润，胸部丰盈饱满，腰肢相对收细、腰线深而清晰，腹部柔软微隆；臀部宽而圆润上翘，腰臀比悬殊；大腿丰盈柔软，腿部曲线饱满，小腿收细，脚踝纤细。整体性感成熟，紧身与收腰剪裁最能凸显曲线，肌肤质感柔润有光泽。',
  },
  {
    title: '运动健美',
    keywords: '运动 健美 肌肉 紧致 力量感',
    category: '身材',
    tags: ['运动', '女性'],
    text: '身材运动健美，肌肉紧致有力量感：肩背挺拔、三角肌与背部线条清晰，胸部紧实；腰腹收紧，隐约可见腹肌与马甲线；臀部结实上翘，臀腿分界明显；手臂线条分明，大腿肌肉饱满有力，小腿腓肠肌发达，脚踝利落。体脂低、线条干净，整体充满活力与健康美。',
  },
  {
    title: '高挑修长',
    keywords: '高挑 修长 长腿 模特',
    category: '身材',
    tags: ['高挑', '女性'],
    text: '身材高挑修长，头身比优越：脖颈修长，肩线平直，躯干相对短而双腿极长，腰线位置高；胸腰臀比例克制优雅，曲线含蓄；手臂修长过胯，手指细长；双腿笔直、膝盖小巧，站立时重心挺拔。整体气场清冷高级，适合长款与垂坠面料，画面纵向延展感强。',
  },
  {
    title: '娇小玲珑',
    keywords: '娇小 玲珑 小个子 可爱',
    category: '身材',
    tags: ['娇小', '女性'],
    text: '身材娇小玲珑，骨架小、比例紧凑：肩窄，胸部小巧自然，腰肢细短，臀部小而圆；手臂与双腿长度适中偏短，关节小巧，手脚秀气；整体重心低、轮廓圆润柔和，带邻家可爱的亲和力，短款与高腰设计最显比例。',
  },
  {
    title: '梨形身材',
    keywords: '梨形 胯宽 大腿丰满',
    category: '身材',
    tags: ['梨形', '女性'],
    text: '梨形身材：上半身偏瘦，肩窄、胸部适中、手臂纤细，腰肢细窄；胯部明显宽于肩，臀部丰满圆润，大腿根部丰盈，腿部曲线向下收细，小腿与脚踝纤细。重心在下半身，A 字裙与高腰裤能很好平衡比例，整体温柔有女人味。',
  },
  {
    title: '苹果形圆润',
    keywords: '苹果形 圆润 柔软 微胖',
    category: '身材',
    tags: ['圆润', '女性'],
    text: '身材圆润柔软，苹果形轮廓：脸颊与肩臂带肉感，胸部丰满，腰腹柔软、腰线不明显，腹部圆润；臀部与大腿相对匀称，双腿线条柔和，小腿收细。整体亲切治愈、肌肤饱满有弹性，宽松垂坠与 V 领剪裁更显轻盈。',
  },
  {
    title: '清瘦少年感',
    keywords: '清瘦 少年感 中性 平板',
    category: '身材',
    tags: ['清瘦', '中性'],
    text: '身材清瘦，带中性少年感：肩平而薄，胸部平坦、曲线含蓄，腰肢细直，胯部窄，臀部小巧；四肢纤细修长，关节骨感明显，手指修长。整体线条平直利落，适合中性风与 oversize 穿搭，气质清爽干净。',
  },
  {
    title: '健壮魁梧（男）',
    keywords: '健壮 魁梧 肌肉 宽肩 男性',
    category: '身材',
    tags: ['健壮', '男性'],
    text: '身材健壮魁梧：肩宽背厚，胸肌饱满，斜方肌与三角肌发达；腰腹紧实，腹肌轮廓清晰，腰围相对胸围明显收窄；臀部结实，大腿粗壮有力，小腿肌肉发达；手臂粗壮，肱二头肌与前臂线条分明，手掌宽大。整体力量感强，站姿沉稳有压迫感。',
  },
  {
    title: '匀称挺拔（男）',
    keywords: '匀称 挺拔 修长 男性 衣架子',
    category: '身材',
    tags: ['匀称', '男性'],
    text: '身材匀称挺拔，是典型的衣架子：肩宽适中且平直，胸膛平坦结实，腰腹收紧无赘肉；胯窄腿长，双腿笔直匀称，肌肉线条流畅不夸张；手臂长度适中，手指修长。体态端正，穿正装与休闲装都干净利落。',
  },
  {
    title: '清瘦文弱（男）',
    keywords: '清瘦 文弱 书生 男性 纤细',
    category: '身材',
    tags: ['清瘦', '男性'],
    text: '身材清瘦文弱：肩窄而薄，胸膛平坦，腰肢细窄，胯部窄；四肢纤细修长，腕骨与锁骨线条明显，手指细长；双腿笔直偏细。整体带书卷气的单薄感，宽松衬衫与长款外套更能衬出清冷气质。',
  },
];

export class DescriptionStore {
  constructor({ dataDir } = {}) {
    if (!dataDir) throw new Error('dataDir required');
    this.dataDir = dataDir;
    mkdirSync(dataDir, { recursive: true });
    this.db = new DatabaseSync(join(dataDir, 'opc.db'));
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS descriptions (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        keywords TEXT NOT NULL DEFAULT '',
        category TEXT NOT NULL DEFAULT '',
        tags TEXT NOT NULL DEFAULT '[]',
        text TEXT NOT NULL,
        enabled INTEGER NOT NULL DEFAULT 1,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_descriptions_category_enabled ON descriptions(category, enabled);
      CREATE TABLE IF NOT EXISTS descriptions_meta (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );
    `);
    this.seedIfNeeded();
  }

  seedIfNeeded() {
    const seeded = this.db.prepare("SELECT value FROM descriptions_meta WHERE key='seeded_v1'").get();
    if (seeded) return 0;
    const now = Date.now();
    const insert = this.db.prepare(
      `INSERT INTO descriptions (id, title, keywords, category, tags, text, enabled, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)`,
    );
    SEED_DESCRIPTIONS.forEach((seed, index) => {
      insert.run(`desc-${randomUUID()}`, seed.title, seed.keywords, seed.category,
        JSON.stringify(seed.tags), seed.text, now + index, now + index);
    });
    this.db.prepare("INSERT INTO descriptions_meta (key, value) VALUES ('seeded_v1', ?)")
      .run(new Date(now).toISOString());
    return SEED_DESCRIPTIONS.length;
  }

  rowToDescription(row) {
    if (!row) return null;
    return {
      id: row.id,
      title: row.title,
      keywords: row.keywords,
      category: row.category,
      tags: JSON.parse(row.tags || '[]'),
      text: row.text,
      enabled: Boolean(row.enabled),
      createdAt: new Date(row.created_at).toISOString(),
      updatedAt: new Date(row.updated_at).toISOString(),
    };
  }

  get(id) {
    return this.rowToDescription(this.db.prepare('SELECT * FROM descriptions WHERE id=?').get(id));
  }

  list({ keyword, category, includeDisabled = true, limit = 200 } = {}) {
    const rows = this.db.prepare('SELECT * FROM descriptions ORDER BY created_at ASC').all();
    const kw = cleanText(keyword || '', 100).toLocaleLowerCase();
    return rows
      .map((row) => this.rowToDescription(row))
      .filter((d) => (includeDisabled || d.enabled))
      .filter((d) => !category || d.category === category)
      .filter((d) => !kw || [d.id, d.title, d.keywords, d.category, d.text, ...d.tags]
        .join(' ').toLocaleLowerCase().includes(kw))
      .slice(0, Math.min(Math.max(1, limit || 200), 500));
  }

  categories() {
    return this.db.prepare(
      "SELECT category, COUNT(*) AS n FROM descriptions WHERE enabled=1 AND category<>'' GROUP BY category ORDER BY n DESC",
    ).all().map((row) => ({ category: row.category, count: Number(row.n) }));
  }

  add({ title, keywords, category, tags, text }) {
    const cleanTitle = cleanText(title, 120);
    if (!cleanTitle) throw new Error('title_required');
    const cleanBody = cleanText(text, 4000);
    if (!cleanBody) throw new Error('text_required');
    const id = `desc-${randomUUID()}`;
    const now = Date.now();
    this.db.prepare(
      `INSERT INTO descriptions (id, title, keywords, category, tags, text, enabled, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)`,
    ).run(id, cleanTitle, cleanText(keywords, 500), cleanText(category, 60),
      JSON.stringify(cleanList(tags)), cleanBody, now, now);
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
      set('title', title);
    }
    if (patch.keywords !== undefined) set('keywords', cleanText(patch.keywords, 500));
    if (patch.category !== undefined) set('category', cleanText(patch.category, 60));
    if (patch.tags !== undefined) set('tags', JSON.stringify(cleanList(patch.tags)));
    if (patch.text !== undefined) {
      const text = cleanText(patch.text, 4000);
      if (!text) throw new Error('text_required');
      set('text', text);
    }
    if (patch.enabled !== undefined) set('enabled', patch.enabled ? 1 : 0);
    if (!fields.length) return current;
    fields.push('updated_at=?');
    values.push(Date.now(), id);
    this.db.prepare(`UPDATE descriptions SET ${fields.join(', ')} WHERE id=?`).run(...values);
    return this.get(id);
  }

  // 软删：enabled=0，可经 update enabled=true 恢复。
  remove(id) {
    const current = this.get(id);
    if (!current) return null;
    if (current.enabled) {
      this.db.prepare('UPDATE descriptions SET enabled=0, updated_at=? WHERE id=?').run(Date.now(), id);
    }
    return this.get(id);
  }

  close() {
    this.db.close();
  }
}
