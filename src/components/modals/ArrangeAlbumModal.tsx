import {
  DndContext,
  DragOverlay,
  PointerSensor,
  pointerWithin,
  useDraggable,
  useDroppable,
  useSensor,
} from '@dnd-kit/core';
import { ChevronDown, ChevronUp, GripVertical, Image } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { saveAlbumImageOrder } from '../../hooks/useLibraryActions';
import { useLibraryStore } from '../../store/useLibraryStore';
import { useProcessStore } from '../../store/useProcessStore';
import { comparePhotoFilenames, getPhotoFilename } from '../../utils/filenameOrder';
import type { Album } from '../../types/library';
import { SortDirection } from '../../types/library';
import Button from '../ui/Button';
import { PhotoOrderMarker } from '../panel/library/LibraryItems';

const rowButton = 'rounded p-2 text-text-secondary hover:bg-card-active hover:text-text-primary disabled:opacity-30';

function AlbumPhotoRow({
  path,
  index,
  last,
  disabled,
  draggedIndex,
  onMove,
}: {
  path: string;
  index: number;
  last: boolean;
  disabled: boolean;
  draggedIndex: number;
  onMove(from: string, to: number): void;
}) {
  const { t } = useTranslation();
  const thumbnail = useProcessStore((state) => state.thumbnails[path]);
  const drag = useDraggable({ id: path, disabled });
  const drop = useDroppable({ id: path, disabled });
  const name = getPhotoFilename(path);

  return (
    <li
      ref={drop.setNodeRef}
      data-thumbnail-path={path}
      className={`relative flex items-center gap-2 rounded-md border border-transparent bg-surface p-1.5 ${drag.isDragging ? 'opacity-50' : ''}`}
    >
      <PhotoOrderMarker
        side={
          drop.isOver && draggedIndex !== -1 && draggedIndex !== index
            ? draggedIndex < index
              ? 'after'
              : 'before'
            : undefined
        }
      />
      <button
        type="button"
        ref={drag.setNodeRef}
        {...drag.attributes}
        {...drag.listeners}
        tabIndex={-1}
        disabled={disabled}
        className={`${rowButton} touch-none cursor-grab active:cursor-grabbing`}
        aria-label={t('albumOrder.dragPhoto', { name })}
      >
        <GripVertical size={16} />
      </button>
      <span className="min-w-7 text-right text-xs tabular-nums text-text-secondary" aria-hidden="true">
        {index + 1}
      </span>
      <div className="flex h-12 w-16 shrink-0 items-center justify-center overflow-hidden rounded bg-bg-primary text-text-secondary">
        {thumbnail ? (
          <img src={thumbnail} className="h-full w-full object-contain" loading="lazy" alt="" draggable={false} />
        ) : (
          <Image size={18} aria-hidden="true" />
        )}
      </div>
      <span className="min-w-0 flex-1 truncate text-sm" title={path}>
        {name}
      </span>
      <div className="flex shrink-0">
        <button
          type="button"
          className={rowButton}
          disabled={disabled || index === 0}
          onClick={() => onMove(path, index - 1)}
          aria-label={t('albumOrder.moveUp', { name })}
        >
          <ChevronUp size={16} />
        </button>
        <button
          type="button"
          className={rowButton}
          disabled={disabled || last}
          onClick={() => onMove(path, index + 1)}
          aria-label={t('albumOrder.moveDown', { name })}
        >
          <ChevronDown size={16} />
        </button>
      </div>
    </li>
  );
}

export default function ArrangeAlbumModal({
  album,
  filenameOrderDirection,
  onClose,
  requestThumbnails,
}: {
  album: Album;
  filenameOrderDirection: SortDirection;
  onClose(): void;
  requestThumbnails?(paths: string[]): void;
}) {
  const { t } = useTranslation();
  const titleId = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const list = useRef<HTMLOListElement>(null);
  const [initialOrder] = useState(() => [...new Set(album.images)]);
  const [paths, setPaths] = useState(initialOrder);
  const [draggedPath, setDraggedPath] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState(false);
  const pointerSensor = useSensor(PointerSensor, { activationConstraint: { distance: 5 } });
  const descending = filenameOrderDirection === SortDirection.Descending;
  const draggedIndex = draggedPath === null ? -1 : paths.indexOf(draggedPath);

  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);

  useEffect(() => {
    if (!requestThumbnails || !list.current) return;
    const observer = new IntersectionObserver(
      (entries) => {
        const visiblePaths = entries.flatMap(({ isIntersecting, target }) => {
          const path = target.getAttribute('data-thumbnail-path');
          return isIntersecting && path ? [path] : [];
        });
        if (visiblePaths.length) requestThumbnails(visiblePaths);
      },
      { root: list.current },
    );
    list.current.querySelectorAll('[data-thumbnail-path]').forEach((row) => observer.observe(row));
    return () => observer.disconnect();
  }, [requestThumbnails]);

  const movePhoto = (path: string, index: number) => {
    setPaths((current) => {
      const from = current.indexOf(path);
      if (from === index || from < 0 || index < 0 || index >= current.length) return current;
      const next = current.slice();
      next.splice(from, 1);
      next.splice(index, 0, path);
      return next;
    });
  };

  const saveOrder = async () => {
    setIsSaving(true);
    setError(false);
    try {
      const saved = await saveAlbumImageOrder(album.id, paths);
      if (!saved) throw new Error('Album no longer exists');
      const state = useLibraryStore.getState();
      if (state.activeAlbumId === album.id) {
        state.setViewSortCriteria({ key: 'album_order', order: SortDirection.Ascending });
      }
      onClose();
    } catch {
      setError(true);
      setIsSaving(false);
    }
  };

  return (
    <dialog
      ref={dialog}
      aria-labelledby={titleId}
      className="m-auto w-[min(40rem,calc(100%-2rem))] max-h-[85dvh] overflow-hidden rounded-lg border border-border-color bg-bg-secondary p-0 text-text-primary shadow-xl backdrop:bg-black/60"
      onCancel={(event) => {
        event.preventDefault();
        if (draggedPath) setDraggedPath(null);
        else if (!isSaving) onClose();
      }}
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || !draggedPath) event.stopPropagation();
      }}
    >
      <div className="flex max-h-[85dvh] flex-col gap-3 p-4">
        <header>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 id={titleId} className="text-lg font-semibold">
              {t('albumOrder.arrange')}
            </h2>
            <Button
              className="bg-surface"
              disabled={isSaving}
              onClick={() =>
                setPaths((current) =>
                  [...current].sort((a, b) => {
                    const comparison = comparePhotoFilenames(getPhotoFilename(a), getPhotoFilename(b));
                    return descending ? -comparison : comparison;
                  }),
                )
              }
            >
              {t(descending ? 'albumOrder.copyFilenameDescending' : 'albumOrder.copyFilenameAscending')}
            </Button>
          </div>
          <p className="mt-1 text-sm text-text-secondary">{t('albumOrder.instructions')}</p>
        </header>
        <DndContext
          sensors={[pointerSensor]}
          collisionDetection={pointerWithin}
          onDragStart={({ active }) => setDraggedPath(String(active.id))}
          onDragCancel={() => setDraggedPath(null)}
          onDragEnd={({ active, over }) => {
            setDraggedPath(null);
            if (over) movePhoto(String(active.id), paths.indexOf(String(over.id)));
          }}
        >
          <ol ref={list} className="min-h-0 space-y-1 overflow-y-auto pr-1">
            {paths.map((path, index) => (
              <AlbumPhotoRow
                key={path}
                path={path}
                index={index}
                last={index === paths.length - 1}
                disabled={isSaving}
                draggedIndex={draggedIndex}
                onMove={movePhoto}
              />
            ))}
          </ol>
          <DragOverlay dropAnimation={null} style={{ pointerEvents: 'none' }}>
            {draggedPath && (
              <span className="block max-w-60 truncate rounded bg-surface px-3 py-2 text-sm shadow">
                {getPhotoFilename(draggedPath)}
              </span>
            )}
          </DragOverlay>
        </DndContext>
        {error && (
          <p role="alert" className="text-sm text-red-400">
            {t('albumOrder.saveFailed')}
          </p>
        )}
        <footer className="flex justify-end gap-2">
          <Button autoFocus className="bg-surface" disabled={isSaving} onClick={onClose}>
            {t('albumOrder.cancel')}
          </Button>
          <Button
            disabled={isSaving || paths.every((path, index) => path === initialOrder[index])}
            onClick={() => void saveOrder()}
          >
            {t('albumOrder.save')}
          </Button>
        </footer>
      </div>
    </dialog>
  );
}
