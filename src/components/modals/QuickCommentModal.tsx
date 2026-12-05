import { useEffect, useMemo, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { ChevronLeft, ChevronRight, MessageSquare, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useEditorStore } from '../../store/useEditorStore';
import { useLibraryStore } from '../../store/useLibraryStore';
import { useProcessStore } from '../../store/useProcessStore';
import { useUIStore } from '../../store/useUIStore';
import { useLibraryActions } from '../../hooks/useLibraryActions';
import { useSortedLibrary } from '../../hooks/useSortedLibrary';
import { Invokes } from '../../types/invokes';

interface QuickCommentModalProps {
  isOpen: boolean;
  onClose(): void;
  onSelectImage(path: string): void | Promise<void>;
}

export default function QuickCommentModal({ isOpen, onClose, onSelectImage }: QuickCommentModalProps) {
  const { t } = useTranslation();
  const selectedImage = useEditorStore((state) => state.selectedImage);
  const activeView = useUIStore((state) => state.activeView);
  const selectedImagePath = activeView === 'editor' ? selectedImage?.path || null : null;
  const finalPreviewUrl = useEditorStore((state) => state.finalPreviewUrl);
  const libraryActivePath = useLibraryStore((state) => state.libraryActivePath);
  const libraryComment = useLibraryStore((state) => state.exifByPath[state.libraryActivePath ?? '']?.UserComment);
  const setLibrary = useLibraryStore((state) => state.setLibrary);
  const imageList = useLibraryStore((state) => state.imageList);
  const thumbnails = useProcessStore((state) => state.thumbnails);
  const { displayList: sortedImageList } = useSortedLibrary();
  const { handleUpdateExif } = useLibraryActions();
  const [draft, setDraft] = useState<{ path: string; value: string } | null>(null);
  const [batchPaste, setBatchPaste] = useState(false);
  const [emptyClipboard, setEmptyClipboard] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const savingRef = useRef(false);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [previewPath, setPreviewPath] = useState<string | null>(null);

  const isEditorMode = Boolean(selectedImagePath);

  const target = useMemo(() => {
    const path = selectedImagePath || libraryActivePath;
    if (!path) return null;
    const libraryImage = imageList.find((image) => image.path === path);
    return {
      path,
      fileName: path.split(/[\\/]/).pop() || path,
      comment:
        (selectedImagePath ? selectedImage?.exif?.UserComment : (libraryComment ?? libraryImage?.exif?.UserComment)) ??
        '',
    };
  }, [imageList, libraryActivePath, libraryComment, selectedImage, selectedImagePath]);
  const comment = draft && draft.path === target?.path ? draft.value : (target?.comment ?? '');

  const fallbackImageUrl = target?.path
    ? selectedImagePath === target.path && finalPreviewUrl
      ? finalPreviewUrl
      : thumbnails[target.path]
    : null;
  const displayImageUrl = previewPath === target?.path && previewUrl ? previewUrl : fallbackImageUrl;

  useEffect(() => {
    if (!isOpen || !target?.path) {
      return;
    }

    if (fallbackImageUrl) {
      setPreviewPath(null);
      setPreviewUrl(null);
      return;
    }

    let cancelled = false;
    let objectUrl: string | null = null;

    const timer = window.setTimeout(() => {
      invoke<number[]>(Invokes.GeneratePreviewForPath, { path: target.path, jsAdjustments: {} })
        .then((res) => {
          if (cancelled) return;
          const bytes = Uint8Array.from(res);
          const blob = new Blob([bytes.buffer], { type: 'image/jpeg' });
          objectUrl = URL.createObjectURL(blob);
          setPreviewPath(target.path);
          setPreviewUrl(objectUrl);
        })
        .catch(() => {
          if (!cancelled) setPreviewUrl(null);
        });
    }, 150);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [fallbackImageUrl, isOpen, target?.path]);

  const close = () => {
    setDraft(null);
    setBatchPaste(false);
    setEmptyClipboard(false);
    onClose();
  };

  const saveAndMove = async (value: string, action: 'close' | 'batch' | -1 | 1) => {
    if (savingRef.current) return;
    if (!target) {
      if (action === 'close') close();
      return;
    }

    const currentIndex = sortedImageList.findIndex((image) => image.path === target.path);
    let nextPath: string | undefined;
    if (currentIndex !== -1 && action !== 'close') {
      const length = sortedImageList.length;
      const nextIndex = action === 'batch' ? currentIndex + 1 : (currentIndex + action + length) % length;
      nextPath = sortedImageList[nextIndex]?.path;
    }

    savingRef.current = true;
    setIsSaving(true);
    setEmptyClipboard(false);
    try {
      const nextComment = value.trim();
      if (nextComment !== target.comment && !(await handleUpdateExif([target.path], { UserComment: nextComment }))) {
        return;
      }

      setDraft(null);
      if (action === 'close' || (action === 'batch' && !nextPath)) {
        close();
      } else if (nextPath && nextPath !== target.path) {
        if (isEditorMode) {
          await onSelectImage(nextPath);
        } else {
          setLibrary({ libraryActivePath: nextPath, multiSelectedPaths: [nextPath], selectionAnchorPath: nextPath });
        }
      }
    } finally {
      savingRef.current = false;
      setIsSaving(false);
    }
  };

  const handleClose = () => void saveAndMove(comment, 'close');
  const navigateBy = (delta: -1 | 1) => void saveAndMove(comment, delta);

  if (!isOpen) return null;

  return (
    <div
      aria-modal="true"
      className="fixed inset-0 z-50 flex items-end justify-center overflow-hidden bg-black p-4 pb-6"
      onClick={handleClose}
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.preventDefault();
          event.stopPropagation();
          void handleClose();
        }
      }}
      role="dialog"
    >
      {displayImageUrl && (
        <img
          alt={target?.fileName || ''}
          className="absolute inset-0 h-full w-full object-contain"
          src={displayImageUrl}
        />
      )}

      <div
        className="relative w-full max-w-3xl overflow-hidden rounded-2xl bg-surface shadow-2xl ring-1 ring-white/10"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex items-center gap-3 border-b border-bg-primary/80 px-4 py-3">
          <MessageSquare className="h-5 w-5 text-text-secondary" />
          <div className="min-w-0 flex-1">
            <h2 className="truncate text-base font-semibold text-text-primary">{t('modals.quickComment.title')}</h2>
            {target && <p className="truncate text-xs text-text-secondary">{target.fileName}</p>}
          </div>
          <button
            aria-label={t('modals.quickComment.close')}
            className="rounded-md p-1 text-text-secondary transition-colors hover:bg-bg-primary hover:text-text-primary"
            onClick={handleClose}
            type="button"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="p-4">
          <textarea
            ref={textareaRef}
            autoFocus
            readOnly={isSaving}
            className="min-h-36 w-full resize-y rounded-lg border border-border-color bg-bg-secondary p-3 text-sm text-text-primary outline-hidden focus:border-accent focus:ring-1 focus:ring-accent/30"
            onChange={(event) => {
              if (target) setDraft({ path: target.path, value: event.target.value });
              setEmptyClipboard(false);
            }}
            onPaste={(event) => {
              if (!batchPaste && !savingRef.current) return;
              event.preventDefault();
              if (!target || savingRef.current) return;
              const value = event.clipboardData.getData('text/plain');
              if (!value.trim()) {
                setEmptyClipboard(true);
                return;
              }
              setDraft({ path: target.path, value });
              void saveAndMove(value, 'batch');
            }}
            onKeyDown={(event) => {
              if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') handleClose();
              if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'h') {
                event.preventDefault();
                navigateBy(-1);
              }
              if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'l') {
                event.preventDefault();
                navigateBy(1);
              }
            }}
            placeholder={t('modals.quickComment.placeholder')}
            value={comment}
          />
          <label className="mt-2 flex w-fit items-center gap-2 text-sm text-text-primary">
            <input
              type="checkbox"
              checked={batchPaste}
              disabled={isSaving}
              className="accent-accent"
              onChange={(event) => {
                setBatchPaste(event.target.checked);
                setEmptyClipboard(false);
                if (event.target.checked) textareaRef.current?.focus();
              }}
            />
            {t('modals.quickComment.batchPaste')}
          </label>
          {batchPaste && <p className="mt-1 text-xs text-text-secondary">{t('modals.quickComment.batchPasteHint')}</p>}
          {emptyClipboard && (
            <p role="status" className="mt-1 text-xs text-text-secondary">
              {t('modals.quickComment.emptyClipboard')}
            </p>
          )}
        </div>

        <div className="flex items-center justify-between border-t border-bg-primary/80 px-4 py-3 text-xs text-text-secondary">
          <span>{t('modals.quickComment.hint')} · Ctrl+H/L previous/next · Esc saves</span>
          <div className="flex gap-2">
            <button
              disabled={isSaving}
              className="rounded-md px-2 py-1.5 hover:bg-bg-primary disabled:opacity-50"
              onClick={() => navigateBy(-1)}
              type="button"
            >
              <ChevronLeft size={16} />
            </button>
            <button
              disabled={isSaving}
              className="rounded-md px-2 py-1.5 hover:bg-bg-primary disabled:opacity-50"
              onClick={() => navigateBy(1)}
              type="button"
            >
              <ChevronRight size={16} />
            </button>
            <button
              disabled={isSaving}
              className="rounded-md bg-accent px-3 py-1.5 text-button-text disabled:opacity-50"
              onClick={handleClose}
              type="button"
            >
              {t('modals.quickComment.save')}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
