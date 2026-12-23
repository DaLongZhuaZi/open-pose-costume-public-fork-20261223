// 图库页：服务端历史中所有成功生成的图片，按功能渠道分类筛选。
import { useCallback, useEffect, useRef, useState } from 'react';
import { Download, Images, LoaderCircle, Trash2 } from 'lucide-react';
import type { Lang } from './types';
import { getAuthToken } from './generation';
import {
  deleteServerHistory,
  fetchGallery,
  fetchHistoryImageBlob,
  type ServerHistoryItem,
} from './server-history';
import { ImageLightbox } from './generation-ui';

export const GALLERY_CATEGORIES = [
  'all',
  'studio',
  'analyze',
  'costume-extract',
  'pose-extract',
  'costume-decompose',
  'costume-fusion',
  'pose-tweak',
  'character-sheet',
  'character-sheet-nsfw',
  'mcp',
  'other',
] as const;

export const galleryCopy = {
  zh: {
    title: '图库',
    intro: '所有成功生成的图片，按功能渠道分类。图片保存在本站服务端，保留 90 天。',
    loginRequired: '图库需要登录后查看，请先在生图设置中登录本站。',
    login: '去登录',
    empty: '这个分类还没有成功生成的图片。',
    loadMore: '加载更多',
    loading: '加载中…',
    loadFailed: '图库加载失败，请稍后重试。',
    delete: '删除',
    deleteConfirm: '删除这张图片？删除后无法恢复。',
    download: '下载',
    categories: {
      all: '全部',
      studio: '一键生图',
      analyze: '一图解析',
      'costume-extract': '服饰提取',
      'pose-extract': '姿势提取',
      'costume-decompose': '服装拆解',
      'costume-fusion': '服装融合',
      'pose-tweak': '姿势微调',
      'character-sheet': '角色标准图',
      'character-sheet-nsfw': 'NSFW 标准图',
      mcp: 'MCP',
      other: '其他',
    } as Record<string, string>,
  },
  en: {
    title: 'Gallery',
    intro: 'Every successfully generated image, grouped by feature channel. Stored on this site for 90 days.',
    loginRequired: 'Log in to view the gallery. Please sign in from generation settings first.',
    login: 'Log in',
    empty: 'No successful images in this category yet.',
    loadMore: 'Load more',
    loading: 'Loading…',
    loadFailed: 'Failed to load the gallery. Please retry later.',
    delete: 'Delete',
    deleteConfirm: 'Delete this image? This cannot be undone.',
    download: 'Download',
    categories: {
      all: 'All',
      studio: 'Studio',
      analyze: 'Image analysis',
      'costume-extract': 'Costume extract',
      'pose-extract': 'Pose extract',
      'costume-decompose': 'Costume decompose',
      'costume-fusion': 'Costume fusion',
      'pose-tweak': 'Pose tweak',
      'character-sheet': 'Character sheet',
      'character-sheet-nsfw': 'NSFW character sheet',
      mcp: 'MCP',
      other: 'Other',
    } as Record<string, string>,
  },
};

const PAGE_SIZE = 24;

export function GalleryPage({
  lang,
  active,
  onLoginRequired,
  notify,
}: {
  lang: Lang;
  active: boolean;
  onLoginRequired: () => void;
  notify: (message: string) => void;
}) {
  const t = galleryCopy[lang];
  const [category, setCategory] = useState<string>('all');
  const [items, setItems] = useState<ServerHistoryItem[]>([]);
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [page, setPage] = useState(0);
  const [pages, setPages] = useState(1);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const [urls, setUrls] = useState<Record<string, string>>({});
  const [lightbox, setLightbox] = useState<ServerHistoryItem | null>(null);
  const urlsRef = useRef<Record<string, string>>({});
  const sentinelRef = useRef<HTMLDivElement | null>(null);
  const loggedIn = Boolean(getAuthToken());

  const loadPage = useCallback(
    async (nextPage: number, cat: string, replace: boolean) => {
      setLoading(true);
      setFailed(false);
      try {
        const result = await fetchGallery(nextPage, PAGE_SIZE, cat);
        setCounts(result.categories || {});
        setPages(result.pages);
        setPage(result.page);
        setItems((old) => (replace ? result.items : [...old, ...result.items]));
        // 懒加载图片 blob（带鉴权），逐张填充。
        for (const item of result.items) {
          if (urlsRef.current[item.id]) continue;
          fetchHistoryImageBlob(item.id)
            .then((blob) => {
              const url = URL.createObjectURL(blob);
              urlsRef.current[item.id] = url;
              setUrls((old) => ({ ...old, [item.id]: url }));
            })
            .catch(() => undefined);
        }
      } catch {
        setFailed(true);
      } finally {
        setLoading(false);
      }
    },
    [],
  );

  useEffect(() => {
    if (active && loggedIn) void loadPage(1, category, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, category]);

  useEffect(() => {
    const sentinel = sentinelRef.current;
    if (!sentinel) return;
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting) && !loading && page < pages && loggedIn)
        void loadPage(page + 1, category, false);
    });
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [loading, page, pages, category, loggedIn, loadPage]);

  useEffect(
    () => () => {
      Object.values(urlsRef.current).forEach((url) => URL.revokeObjectURL(url));
    },
    [],
  );

  async function remove(item: ServerHistoryItem) {
    if (!window.confirm(t.deleteConfirm)) return;
    try {
      await deleteServerHistory(item.id);
      setItems((old) => old.filter((entry) => entry.id !== item.id));
      setCounts((old) => ({
        ...old,
        [item.category]: Math.max(0, (old[item.category] || 1) - 1),
      }));
      if (lightbox?.id === item.id) setLightbox(null);
    } catch {
      notify(t.loadFailed);
    }
  }

  const total = Object.values(counts).reduce((sum, n) => sum + n, 0);

  return (
    <section className="gallery-page" aria-label={t.title}>
      <header className="gallery-head">
        <h2>
          <Images size={22} /> {t.title}
        </h2>
        <p>{t.intro}</p>
      </header>
      {!loggedIn ? (
        <div className="gallery-empty">
          <p>{t.loginRequired}</p>
          <button type="button" className="primary-button" onClick={onLoginRequired}>
            {t.login}
          </button>
        </div>
      ) : (
        <>
          <div className="gallery-chips" role="tablist" aria-label={t.title}>
            {GALLERY_CATEGORIES.filter(
              (cat) => cat === 'all' || (counts[cat] || 0) > 0 || cat === category,
            ).map((cat) => (
              <button
                key={cat}
                type="button"
                role="tab"
                aria-selected={category === cat}
                className={category === cat ? 'active' : ''}
                onClick={() => setCategory(cat)}
              >
                {t.categories[cat]}
                <small>{cat === 'all' ? total : counts[cat] || 0}</small>
              </button>
            ))}
          </div>
          {failed && <p className="gallery-error" role="alert">{t.loadFailed}</p>}
          {!loading && !items.length && !failed && <p className="gallery-empty">{t.empty}</p>}
          <div className="gallery-grid">
            {items.map((item) => (
              <figure key={item.id} className="gallery-card">
                <button
                  type="button"
                  className="gallery-thumb"
                  onClick={() => urls[item.id] && setLightbox(item)}
                  aria-label={t.categories[item.category] || item.category}
                >
                  {urls[item.id] ? (
                    <img src={urls[item.id]} alt="" loading="lazy" />
                  ) : (
                    <span className="gallery-thumb-loading">
                      <LoaderCircle size={20} className="spin" />
                    </span>
                  )}
                </button>
                <figcaption>
                  <span className="gallery-cat">{t.categories[item.category] || item.category}</span>
                  <span className="gallery-date">
                    {new Date(item.createdAt).toLocaleString(lang === 'zh' ? 'zh-CN' : 'en-US', {
                      month: 'numeric',
                      day: 'numeric',
                      hour: '2-digit',
                      minute: '2-digit',
                    })}
                  </span>
                  <span className="gallery-actions">
                    {urls[item.id] && (
                      <a
                        href={urls[item.id]}
                        download={`opc-${item.category}-${item.id.slice(0, 8)}.jpg`}
                        aria-label={t.download}
                        title={t.download}
                      >
                        <Download size={15} />
                      </a>
                    )}
                    <button
                      type="button"
                      aria-label={t.delete}
                      title={t.delete}
                      onClick={() => void remove(item)}
                    >
                      <Trash2 size={15} />
                    </button>
                  </span>
                </figcaption>
              </figure>
            ))}
          </div>
          <div ref={sentinelRef} className="gallery-sentinel" />
          {loading && <p className="gallery-loading">{t.loading}</p>}
          {!loading && page < pages && (
            <button
              type="button"
              className="secondary-button gallery-more"
              onClick={() => void loadPage(page + 1, category, false)}
            >
              {t.loadMore}
            </button>
          )}
        </>
      )}
      {lightbox && urls[lightbox.id] && (
        <ImageLightbox
          source={urls[lightbox.id]}
          downloadSource={urls[lightbox.id]}
          filename={`opc-${lightbox.category}-${lightbox.id.slice(0, 8)}.jpg`}
          alt={t.categories[lightbox.category] || lightbox.category}
          lang={lang}
          onClose={() => setLightbox(null)}
        />
      )}
    </section>
  );
}
