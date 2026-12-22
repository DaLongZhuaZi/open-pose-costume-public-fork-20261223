import { useEffect, useRef, useState } from 'react';
import { ArrowRight, Bookmark, Check, ImagePlus, LoaderCircle, PersonStanding, Shirt, Sparkles, X } from 'lucide-react';
import { Modal } from './ui';
import { studioCopy } from './studio-copy';
import { generationCopy } from './generation-copy';
import type { Lang } from './types';

function useFilePreview(file: File | null) {
  const [preview, setPreview] = useState('');
  useEffect(() => {
    const url = file ? URL.createObjectURL(file) : '';
    setPreview(url);
    return () => {
      if (url) URL.revokeObjectURL(url);
    };
  }, [file]);
  return preview;
}

export function ExtractionDialog({
  lang,
  kind = 'costume',
  file,
  result,
  loading,
  error,
  onUpload,
  onExtract,
  onConfirm,
  onUseOriginal,
  onClose,
  onSaveAsset,
  savedAssetFiles,
}: {
  lang: Lang;
  kind?: 'costume' | 'pose';
  file: File | null;
  result: File | null;
  loading: boolean;
  error: string;
  onUpload: (file: File) => void;
  onExtract: () => void;
  onConfirm: () => void;
  onUseOriginal: () => void;
  onClose: () => void;
  onSaveAsset?: (file: File) => void;
  savedAssetFiles?: Map<File, string>;
}) {
  const t = studioCopy[lang];
  const c =
    kind === 'pose'
      ? {
          title: t.poseUploadTitle,
          intro: t.poseExtractionIntro,
          choose: t.choosePoseExtractionInput,
          empty: t.poseExtractionEmpty,
          ready: t.poseExtractionReady,
          confirm: t.confirmPose,
          extracting: t.extractingPose,
          hint: t.poseExtractionHint,
          extract: t.extractPose,
          retry: t.retryPoseExtraction,
          useOriginal: t.useOriginalPose,
          Icon: PersonStanding,
        }
      : {
          title: t.costumeUploadTitle,
          intro: t.extractionIntro,
          choose: t.chooseExtractionInput,
          empty: t.extractionEmpty,
          ready: t.extractionReady,
          confirm: t.confirmCostume,
          extracting: t.extractingCostume,
          hint: t.costumeExtractionHint,
          extract: t.extractCostume,
          retry: t.retryExtraction,
          useOriginal: t.useOriginalCostume,
          Icon: Shirt,
        };
  const original = useFilePreview(file);
  const extracted = useFilePreview(result);
  const input = useRef<HTMLInputElement>(null);
  return (
    <Modal label={c.title} className="costume-extraction-modal" onClose={onClose}>
      <div className="panel-heading">
        <h2>{c.title}</h2>
        <button
          type="button"
          className="icon-button"
          aria-label={generationCopy[lang].close}
          onClick={onClose}
        >
          <X size={20} />
        </button>
      </div>
      <p className="costume-extraction-intro">{c.intro}</p>
      <div className="costume-extraction-grid">
        <section>
          <h3>{t.extractionInput}</h3>
          <button
            type="button"
            className="costume-extraction-preview costume-extraction-input"
            aria-label={file ? t.replaceExtractionInput : c.choose}
            disabled={loading}
            onClick={() => input.current?.click()}
            onDragOver={(event) => {
              if (!loading) event.preventDefault();
            }}
            onDrop={(event) => {
              event.preventDefault();
              if (!loading && event.dataTransfer.files[0]) onUpload(event.dataTransfer.files[0]);
            }}
            onPaste={(event) => {
              if (!loading && event.clipboardData.files[0]) {
                event.preventDefault();
                onUpload(event.clipboardData.files[0]);
              }
            }}
          >
            {original ? (
              <>
                <img src={original} alt={t.extractionInput} />
                <span className="costume-extraction-replace">
                  <ImagePlus size={14} />
                  {t.replaceExtractionInput}
                </span>
              </>
            ) : (
              <div className="costume-extraction-empty">
                <ImagePlus size={34} strokeWidth={1.3} />
                <p>{c.choose}</p>
                <small>{t.extractionInputHint}</small>
              </div>
            )}
          </button>
          <input
            ref={input}
            hidden
            type="file"
            accept="image/png,image/jpeg,image/webp"
            disabled={loading}
            onChange={(event) => {
              const next = event.target.files?.[0];
              event.target.value = '';
              if (next) onUpload(next);
            }}
          />
        </section>
        <div className="costume-extraction-trigger">
          <button
            type="button"
            className="primary-button"
            disabled={loading || !file}
            onClick={onExtract}
          >
            {loading ? <LoaderCircle size={16} className="spinner" /> : <Sparkles size={16} />}
            {loading
              ? c.extracting
              : error
                ? c.retry
                : result
                  ? t.extractAgain
                  : c.extract}
            {!loading && <ArrowRight size={15} />}
          </button>
        </div>
        <section>
          <h3>{t.extractionOutput}</h3>
          <div className="costume-extraction-preview" aria-busy={loading}>
            {extracted ? (
              <img src={extracted} alt={t.extractionOutput} />
            ) : (
              <div className="costume-extraction-empty" role="status">
                {loading ? (
                  <LoaderCircle size={28} className="spinner" />
                ) : (
                  <c.Icon size={34} strokeWidth={1.3} />
                )}
                <p>{loading ? c.extracting : c.empty}</p>
              </div>
            )}
          </div>
        </section>
      </div>
      {error && (
        <p className="studio-inline-error" role="alert">
          {error}
        </p>
      )}
      {result && !loading && (
        <p className="costume-extraction-success" role="status">
          <Check size={15} />
          {c.ready}
        </p>
      )}
      <p className="costume-extraction-note">{c.hint}</p>
      <div className="costume-extraction-footer">
        {onSaveAsset && file && (
          <button
            type="button"
            className="secondary-button"
            disabled={loading || savedAssetFiles?.has(file)}
            onClick={() => onSaveAsset(file)}
          >
            {savedAssetFiles?.has(file) ? <Check size={15} /> : <Bookmark size={15} />}
            {savedAssetFiles?.has(file) ? t.savedToLibrary : `${t.saveToLibrary} (${t.extractionInput})`}
          </button>
        )}
        {onSaveAsset && result && (
          <button
            type="button"
            className="secondary-button"
            disabled={loading || savedAssetFiles?.has(result)}
            onClick={() => onSaveAsset(result)}
          >
            {savedAssetFiles?.has(result) ? <Check size={15} /> : <Bookmark size={15} />}
            {savedAssetFiles?.has(result) ? t.savedToLibrary : `${t.saveToLibrary} (${t.extractionOutput})`}
          </button>
        )}
        <button type="button" className="secondary-button" disabled={!file || loading} onClick={onUseOriginal}>
          {c.useOriginal}
        </button>
        <button type="button" className="secondary-button" onClick={onClose}>
          {t.cancelExtraction}
        </button>
        <button
          type="button"
          className="primary-button"
          disabled={!result || loading}
          onClick={onConfirm}
        >
          <Check size={16} />
          {c.confirm}
        </button>
      </div>
    </Modal>
  );
}

export const CostumeExtractionDialog = ExtractionDialog;
