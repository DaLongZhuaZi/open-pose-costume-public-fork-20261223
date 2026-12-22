import { useEffect, useMemo, useRef, useState } from 'react';
import { Check, ImagePlus, LoaderCircle, Pencil, Plus, Search, Sparkles, Trash2, X } from 'lucide-react';
import { studioCopy } from './studio-copy';
import { Modal } from './ui';
import {
  analyzeBodyImage,
  createDescription,
  deleteDescription,
  filterDescriptions,
  listDescriptions,
  updateDescription,
} from './description-library';
import type { DescriptionItem } from './description-library';
import type { Lang } from './types';

type Mode =
  | { type: 'list' }
  | { type: 'edit'; item: DescriptionItem | null; presetText?: string }
  | { type: 'analyze' };

export function DescriptionLibraryDialog({
  lang,
  currentExtra,
  initialMode = 'list',
  onApply,
  onClose,
  notify,
  onLoginRequired,
}: {
  lang: Lang;
  currentExtra: string;
  initialMode?: 'list' | 'analyze';
  onApply: (text: string) => void;
  onClose: () => void;
  notify: (message: string) => void;
  onLoginRequired: () => void;
}) {
  const t = studioCopy[lang];
  const [mode, setMode] = useState<Mode>({ type: initialMode });
  const [items, setItems] = useState<DescriptionItem[]>([]);
  const [categories, setCategories] = useState<{ category: string; count: number }[]>([]);
  const [keyword, setKeyword] = useState('');
  const [category, setCategory] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  // 编辑表单
  const [formTitle, setFormTitle] = useState('');
  const [formCategory, setFormCategory] = useState('身材');
  const [formKeywords, setFormKeywords] = useState('');
  const [formText, setFormText] = useState('');

  // 图片分析
  const [analyzeFile, setAnalyzeFile] = useState<File | null>(null);
  const [analyzePreview, setAnalyzePreview] = useState('');
  const [analyzing, setAnalyzing] = useState(false);
  const [analyzeResult, setAnalyzeResult] = useState('');
  const fileInput = useRef<HTMLInputElement | null>(null);

  const reload = async () => {
    setLoading(true);
    try {
      const result = await listDescriptions();
      setItems(result.items);
      setCategories(result.categories);
      setError('');
    } catch (err) {
      if (err instanceof Error && (err.message === 'login_required' || err.message === 'token_invalid')) {
        onClose();
        onLoginRequired();
        return;
      }
      setError(t.descriptionLoadFailed);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void reload();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!analyzeFile) {
      setAnalyzePreview('');
      return;
    }
    const url = URL.createObjectURL(analyzeFile);
    setAnalyzePreview(url);
    return () => URL.revokeObjectURL(url);
  }, [analyzeFile]);

  const visible = useMemo(
    () => filterDescriptions(items, { keyword, category }),
    [items, keyword, category],
  );

  const openEdit = (item: DescriptionItem | null, presetText = '') => {
    setFormTitle(item?.title || '');
    setFormCategory(item?.category || '身材');
    setFormKeywords(item?.keywords || '');
    setFormText(item?.text || presetText);
    setError('');
    setMode({ type: 'edit', item, presetText });
  };

  const saveEdit = async () => {
    if (busy || mode.type !== 'edit' || !formTitle.trim() || !formText.trim()) return;
    setBusy(true);
    try {
      const input = {
        title: formTitle.trim(),
        category: formCategory.trim(),
        keywords: formKeywords.trim(),
        text: formText.trim(),
      };
      if (mode.item) await updateDescription(mode.item.id, input);
      else await createDescription(input);
      notify(t.descriptionSaved);
      await reload();
      setMode({ type: 'list' });
    } catch (err) {
      setError(err instanceof Error && err.message === 'login_required'
        ? t.descriptionLoginRequired
        : err instanceof Error && err.message === 'token_invalid'
          ? t.saveAssetTokenInvalid
          : err instanceof Error ? err.message : t.descriptionFailed);
    } finally {
      setBusy(false);
    }
  };

  const removeItem = async (item: DescriptionItem) => {
    if (busy || !window.confirm(`${item.title}\n${t.descriptionDeleteConfirm}`)) return;
    setBusy(true);
    try {
      await deleteDescription(item.id);
      notify(t.descriptionDeleted);
      await reload();
    } catch {
      setError(t.descriptionFailed);
    } finally {
      setBusy(false);
    }
  };

  const runAnalyze = async () => {
    if (!analyzeFile || analyzing) return;
    setAnalyzing(true);
    setError('');
    try {
      const result = await analyzeBodyImage(analyzeFile);
      setAnalyzeResult(result.text);
    } catch (err) {
      setError(err instanceof Error && err.message === 'login_required'
        ? t.descriptionLoginRequired
        : err instanceof Error && err.message === 'token_invalid'
          ? t.saveAssetTokenInvalid
          : `${t.describeFailed}：${err instanceof Error ? err.message : ''}`);
    } finally {
      setAnalyzing(false);
    }
  };

  const applyText = (text: string) => {
    onApply(text.trim());
    notify(t.descriptionApplied);
    onClose();
  };

  return (
    <Modal onClose={() => !busy && !analyzing && onClose()} label={t.descriptionLibraryTitle} className="about-modal description-modal">
      <div className="panel-heading">
        <h2>{t.descriptionLibraryTitle}</h2>
        <button className="icon-button" aria-label={t.descriptionCancel} onClick={onClose}>
          <X size={22} />
        </button>
      </div>
      {error && (
        <p className="studio-inline-error" role="alert">{error}</p>
      )}

      {mode.type === 'list' && (
        <>
          <p>{t.descriptionLibraryHint}</p>
          <div className="description-toolbar">
            <label className="description-search">
              <Search size={15} />
              <input
                value={keyword}
                placeholder={t.descriptionSearch}
                onChange={(event) => setKeyword(event.target.value)}
              />
            </label>
            <select
              className="studio-select description-category"
              value={category}
              onChange={(event) => setCategory(event.target.value)}
              aria-label={t.descriptionCategoryLabel}
            >
              <option value="">{t.descriptionAllCategories}</option>
              {categories.map((row) => (
                <option key={row.category} value={row.category}>
                  {row.category}（{row.count}）
                </option>
              ))}
            </select>
          </div>
          <div className="description-actions">
            <button type="button" className="secondary-button" onClick={() => openEdit(null)}>
              <Plus size={15} /> {t.descriptionNew}
            </button>
            <button
              type="button"
              className="secondary-button"
              disabled={!currentExtra.trim()}
              onClick={() => openEdit(null, currentExtra)}
            >
              {t.descriptionSaveCurrent}
            </button>
            <button type="button" className="secondary-button" onClick={() => setMode({ type: 'analyze' })}>
              <Sparkles size={15} /> {t.describeFromImage}
            </button>
          </div>
          {loading ? (
            <p className="description-empty"><LoaderCircle size={16} className="spinner" /></p>
          ) : visible.length === 0 ? (
            <p className="description-empty">{t.descriptionEmpty}</p>
          ) : (
            <ul className="description-list">
              {visible.map((item) => (
                <li key={item.id} className="description-item">
                  <div className="description-item-head">
                    <strong>{item.title}</strong>
                    {item.category && <span className="description-chip">{item.category}</span>}
                  </div>
                  <p className="description-item-text">{item.text}</p>
                  <div className="description-item-actions">
                    <button type="button" className="primary-button" onClick={() => applyText(item.text)}>
                      <Check size={15} /> {t.descriptionApply}
                    </button>
                    <button type="button" className="secondary-button" onClick={() => openEdit(item)}>
                      <Pencil size={14} /> {t.descriptionEdit}
                    </button>
                    <button
                      type="button"
                      className="secondary-button"
                      disabled={busy}
                      onClick={() => void removeItem(item)}
                    >
                      <Trash2 size={14} /> {t.descriptionDelete}
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </>
      )}

      {mode.type === 'edit' && (
        <>
          <label className="asset-save-field">
            <span>{t.descriptionTitleLabel}</span>
            <input value={formTitle} maxLength={120} onChange={(e) => setFormTitle(e.target.value)} />
          </label>
          <label className="asset-save-field">
            <span>{t.descriptionCategoryLabel}</span>
            <input value={formCategory} maxLength={60} onChange={(e) => setFormCategory(e.target.value)} />
          </label>
          <label className="asset-save-field">
            <span>{t.descriptionKeywordsLabel}</span>
            <input value={formKeywords} maxLength={500} onChange={(e) => setFormKeywords(e.target.value)} />
          </label>
          <label className="asset-save-field">
            <span>{t.descriptionTextLabel}</span>
            <textarea
              value={formText}
              rows={7}
              maxLength={4000}
              placeholder={t.descriptionTextHint}
              onChange={(e) => setFormText(e.target.value)}
            />
          </label>
          <div className="description-footer">
            <button
              type="button"
              className="primary-button"
              disabled={busy || !formTitle.trim() || !formText.trim()}
              onClick={() => void saveEdit()}
            >
              {busy ? t.descriptionSaving : t.descriptionSave}
            </button>
            <button type="button" className="secondary-button" onClick={() => setMode({ type: 'list' })}>
              {t.descriptionCancel}
            </button>
          </div>
        </>
      )}

      {mode.type === 'analyze' && (
        <>
          <p>{t.describeFromImageHint}</p>
          <button
            type="button"
            className="description-analyze-drop"
            disabled={analyzing}
            onClick={() => fileInput.current?.click()}
          >
            {analyzePreview ? (
              <img src={analyzePreview} alt={t.describeChooseImage} />
            ) : (
              <>
                <ImagePlus size={32} strokeWidth={1.3} />
                <span>{t.describeChooseImage}</span>
                <small>{t.extractionInputHint}</small>
              </>
            )}
          </button>
          <input
            ref={fileInput}
            hidden
            type="file"
            accept="image/png,image/jpeg,image/webp"
            onChange={(event) => {
              const next = event.target.files?.[0];
              event.target.value = '';
              if (next) {
                setAnalyzeFile(next);
                setAnalyzeResult('');
              }
            }}
          />
          <div className="description-footer">
            <button
              type="button"
              className="primary-button"
              disabled={!analyzeFile || analyzing}
              onClick={() => void runAnalyze()}
            >
              {analyzing
                ? <><LoaderCircle size={15} className="spinner" /> {t.describeAnalyzing}</>
                : <><Sparkles size={15} /> {t.describeFromImage}</>}
            </button>
            <button type="button" className="secondary-button" disabled={analyzing} onClick={() => setMode({ type: 'list' })}>
              {t.descriptionCancel}
            </button>
          </div>
          {analyzeResult && (
            <>
              <label className="asset-save-field">
                <span>{t.describeResultLabel}</span>
                <textarea
                  value={analyzeResult}
                  rows={7}
                  maxLength={4000}
                  onChange={(e) => setAnalyzeResult(e.target.value)}
                />
              </label>
              <div className="description-footer">
                <button
                  type="button"
                  className="primary-button"
                  disabled={!analyzeResult.trim()}
                  onClick={() => applyText(analyzeResult)}
                >
                  <Check size={15} /> {t.describeApplyDirect}
                </button>
                <button
                  type="button"
                  className="secondary-button"
                  disabled={!analyzeResult.trim()}
                  onClick={() => openEdit(null, analyzeResult)}
                >
                  {t.describeSaveToLibrary}
                </button>
              </div>
            </>
          )}
        </>
      )}
    </Modal>
  );
}
