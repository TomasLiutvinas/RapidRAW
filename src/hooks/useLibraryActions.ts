import { createElement, useCallback } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { message, open } from '@tauri-apps/plugin-dialog';
import { toast } from 'react-toastify';
import { useLibraryStore } from '../store/useLibraryStore';
import { canvasToolState, useEditorStore } from '../store/useEditorStore';
import { useUIStore } from '../store/useUIStore';
import { isProjectPath, photoEditorImage, videoKind } from '../store/videoIntegration';
import { Invokes } from '../types/invokes';
import { ImageFile, ImageFlag, AlbumItem, Album, AlbumGroup, type FolderNode } from '../types/library';
import { LibraryViewMode } from '../types/settings';
import { globalImageCache } from '../utils/ImageLRUCache';
import { useSettingsStore } from '../store/useSettingsStore';
import { computeSortedLibrary } from './useSortedLibrary';
import { expandGroupedPaths } from '../utils/imageGrouping';
import { applyAlbumOrder, findAlbum } from '../utils/albums';
import i18n from 'i18next';
import { Panel } from '../types/ui';
import { getImageFlag } from '../utils/imageFlags';
import ActionToast from '../components/ui/ActionToast';

let albumMutationQueue: Promise<void> = Promise.resolve();
const queueAlbumMutation = <T>(operation: () => Promise<T>): Promise<T> => {
  const result = albumMutationQueue.then(operation);
  albumMutationQueue = result.then(
    () => undefined,
    () => undefined,
  );
  return result;
};

export async function updateAlbums(update: (tree: AlbumItem[]) => boolean) {
  return queueAlbumMutation(async () => {
    const tree = await invoke<AlbumItem[]>(Invokes.GetAlbums);
    if (!update(tree)) return false;
    await invoke(Invokes.SaveAlbums, { tree });
    const albumTree = await invoke<AlbumItem[]>(Invokes.GetAlbums);
    useLibraryStore.getState().setLibrary({ albumTree });
    return true;
  });
}

export function saveAlbumImageOrder(albumId: string, paths: string[]) {
  return updateAlbums((tree) => {
    const album = findAlbum(tree, albumId);
    if (!album) return false;
    album.images = applyAlbumOrder(album.images, paths);
    return true;
  });
}

function findAlbumGroup(tree: AlbumItem[], id: string | null): AlbumGroup | undefined {
  for (const item of tree) {
    if (item.type !== 'group') continue;
    if (item.id === id) return item;
    const found = findAlbumGroup(item.children, id);
    if (found) return found;
  }
}

export async function moveAlbumItem(id: string, groupId: string | null, editingSet?: boolean) {
  try {
    const moved = await updateAlbums((tree) => {
      const take = (nodes: AlbumItem[]): AlbumItem | undefined => {
        const index = nodes.findIndex((item) => item.id === id);
        if (index !== -1) return nodes.splice(index, 1)[0];
        for (const node of nodes) {
          if (node.type !== 'group') continue;
          const item = take(node.children);
          if (item) return item;
        }
      };
      const item = take(tree);
      const group = groupId ? findAlbumGroup(tree, groupId) : undefined;
      if (!item || (groupId && !group) || (group && item.type === 'album' && item.editingSet)) return false;
      if (item.type === 'album' && editingSet !== undefined) item.editingSet = editingSet;
      (group?.children ?? tree).push(item);
      return true;
    });
    if (moved && editingSet === false && useLibraryStore.getState().targetAlbumId === id) {
      await setTargetAlbum(null);
    }
    if (moved && groupId) {
      useLibraryStore.getState().setLibrary((state) => ({
        expandedAlbumGroups: new Set([...state.expandedAlbumGroups, groupId]),
      }));
    }
    return moved;
  } catch (err) {
    toast.error(i18n.t('contextMenus.toasts.failedMoveError', { err }));
    return false;
  }
}

export async function pickAlbumFiles(mode: 'files' | 'folder', options: { albumId?: string; groupId?: string } = {}) {
  try {
    const selection = await open({ directory: mode === 'folder', multiple: mode === 'files' });
    if (!selection || !selection.length) return false;
    const paths = Array.isArray(selection) ? selection : [selection];
    let includeSubfolders = false;
    if (mode === 'folder') {
      const withSubfolders = i18n.t('contextMenus.albums.includeSubfoldersYes');
      const folderOnly = i18n.t('contextMenus.albums.includeSubfoldersNo');
      const choice = await message(i18n.t('contextMenus.albums.includeSubfolders'), {
        buttons: { yes: withSubfolders, no: folderOnly, cancel: i18n.t('contextMenus.editor.cancel') },
      });
      if (choice !== withSubfolders && choice !== folderOnly) return false;
      includeSubfolders = choice === withSubfolders;
    }
    const images = await invoke<string[]>(Invokes.CollectAlbumFiles, { paths, includeSubfolders });
    if (!images.length) {
      toast.info(i18n.t('contextMenus.albums.noSupportedFiles'));
      return false;
    }
    return await updateAlbums((tree) => {
      if (options.albumId) {
        const album = findAlbum(tree, options.albumId);
        if (!album) return false;
        album.images = [...new Set([...album.images, ...images])];
      } else {
        const group = options.groupId ? findAlbumGroup(tree, options.groupId) : undefined;
        if (options.groupId && !group) return false;
        const name =
          paths[0]
            .replace(/[\\/]+$/, '')
            .split(/[\\/]/)
            .pop() || paths[0];
        (group?.children ?? tree).push({ type: 'album', id: crypto.randomUUID(), name, images });
      }
      return true;
    });
  } catch (err) {
    toast.error(i18n.t('contextMenus.toasts.failedAddToAlbum', { err }));
    return false;
  }
}

export async function setTargetAlbum(targetAlbumId: string | null) {
  useLibraryStore.getState().setLibrary({ targetAlbumId });
  const { appSettings, handleSettingsChange } = useSettingsStore.getState();
  if (appSettings)
    await handleSettingsChange({
      ...appSettings,
      targetAlbumId,
      openTreeSections: [...new Set([...(appSettings.openTreeSections ?? ['current']), 'editingSets'])],
    });
}

const resolveTargetPaths = (paths?: string[]) => {
  const { multiSelectedPaths, imageList } = useLibraryStore.getState();
  const selectedImage = photoEditorImage();

  const selectedPaths = (
    paths || (multiSelectedPaths.length > 0 ? multiSelectedPaths : selectedImage ? [selectedImage.path] : [])
  ).filter((path) => !isProjectPath(path));

  const groupingMode = useSettingsStore.getState().appSettings?.grouping ?? 'off';
  return { selectedPaths, expandedPaths: expandGroupedPaths(imageList, selectedPaths, groupingMode) };
};

const withFlag = (imageList: ImageFile[], paths: string[], flag: ImageFlag | null, onlyFrom?: ImageFlag) => {
  const pathSet = new Set(paths);
  return imageList.map((image) =>
    pathSet.has(image.path) && image.flag !== flag && (!onlyFrom || image.flag === onlyFrom)
      ? { ...image, flag }
      : image,
  );
};

export const clearLibrarySelection = () => {
  useLibraryStore.getState().setLibrary({
    multiSelectedPaths: [],
    libraryActivePath: null,
    selectionAnchorPath: null,
  });

  if (videoKind() === 'project') return;

  useEditorStore.getState().setEditor({
    selectedImage: null,
    finalPreviewUrl: null,
    uncroppedAdjustedPreviewUrl: null,
    histogram: null,
    waveform: null,
    activeMaskId: null,
    activeMaskContainerId: null,
    activeAiPatchContainerId: null,
    activeAiSubMaskId: null,
    ...canvasToolState(),
    activeRelightLightId: null,
  });
};

interface MetadataSnapshot {
  rating: number;
  flag: ImageFlag | null;
  color: string | null;
}

const FILTER_EXIT_TOAST_ID = 'filter-exit';

const getColorLabel = (image?: ImageFile) => image?.tags?.find((tag) => tag.startsWith('color:'))?.substring(6) ?? null;

const snapshotMetadata = (paths: string[]) => {
  const { imageList, imageRatings } = useLibraryStore.getState();
  const imagesByPath = new Map(imageList.map((image) => [image.path, image]));
  return new Map<string, MetadataSnapshot>(
    paths.map((path) => {
      const image = imagesByPath.get(path);
      return [path, { rating: imageRatings[path] || 0, flag: image?.flag ?? null, color: getColorLabel(image) }];
    }),
  );
};

const restoreMetadata = (snapshot: Map<string, MetadataSnapshot>) => {
  const current = snapshotMetadata([...snapshot.keys()]);
  const groupChanged = <K extends keyof MetadataSnapshot>(
    field: K,
    force?: (path: string, before: MetadataSnapshot) => boolean,
  ) => {
    const groups = new Map<MetadataSnapshot[K], string[]>();
    snapshot.forEach((before, path) => {
      if (current.get(path)?.[field] === before[field] && !force?.(path, before)) return;
      groups.set(before[field], [...(groups.get(before[field]) ?? []), path]);
    });
    return groups;
  };

  const ratingGroups = groupChanged('rating');
  const restoredRatingPaths = new Set([...ratingGroups.values()].flat());
  // Restoring a rating > 0 clears a reject flag in the backend, so re-send the reject afterwards.
  const flagGroups = groupChanged(
    'flag',
    (path, before) => before.flag === ImageFlag.Reject && before.rating > 0 && restoredRatingPaths.has(path),
  );
  const colorGroups = groupChanged('color');

  useLibraryStore.getState().setLibrary((state) => {
    const imageRatings = { ...state.imageRatings };
    ratingGroups.forEach((paths, rating) => paths.forEach((path) => (imageRatings[path] = rating)));
    const flagPaths = new Set([...flagGroups.values()].flat());
    const colorPaths = new Set([...colorGroups.values()].flat());
    return {
      imageRatings,
      imageList: state.imageList.map((image) => {
        const before = snapshot.get(image.path);
        if (!before || (!flagPaths.has(image.path) && !colorPaths.has(image.path))) return image;
        const otherTags = (image.tags || []).filter((tag) => !tag.startsWith('color:'));
        const restoredTags = before.color ? [...otherTags, `color:${before.color}`] : otherTags;
        return { ...image, flag: before.flag, tags: colorPaths.has(image.path) ? restoredTags : image.tags };
      }),
    };
  });

  (async () => {
    for (const [rating, paths] of ratingGroups) await invoke(Invokes.SetRatingForPaths, { paths, rating });
    for (const [flag, paths] of flagGroups) await invoke(Invokes.SetFlagForPaths, { paths, flag });
    for (const [color, paths] of colorGroups) await invoke(Invokes.SetColorLabelForPaths, { paths, color });
  })().catch((err) => {
    console.error(err);
    toast.error(`Failed to undo: ${err}`);
  });
};

const showFilterExitToast = (
  activePath: string,
  hiddenCount: number,
  snapshot: Map<string, MetadataSnapshot>,
  multiSelectedPaths: string[],
) => {
  const undo = () => {
    toast.dismiss(FILTER_EXIT_TOAST_ID);
    restoreMetadata(snapshot);
    if (!useLibraryStore.getState().imageList.some((image) => image.path === activePath)) return;
    useLibraryStore.getState().setLibrary({
      multiSelectedPaths: multiSelectedPaths.includes(activePath) ? multiSelectedPaths : [activePath],
      libraryActivePath: activePath,
      selectionAnchorPath: activePath,
    });
    useUIStore.getState().imageSelectHandler?.(activePath, useUIStore.getState().activeView === 'editor');
  };

  const content = createElement(ActionToast, {
    message:
      hiddenCount === 1
        ? i18n.t('library.filterExit.hiddenSingle', {
            name: activePath.split('?vc=')[0].split(/[\\/]/).pop() || '',
          })
        : i18n.t('library.filterExit.hiddenMultiple', { count: hiddenCount }),
    action: i18n.t('library.filterExit.undo'),
    onAction: undo,
  });

  if (toast.isActive(FILTER_EXIT_TOAST_ID)) {
    toast.update(FILTER_EXIT_TOAST_ID, { render: content, autoClose: 5000 });
  } else {
    toast(content, { toastId: FILTER_EXIT_TOAST_ID });
  }
};

const applyWithAutoAdvance = (changedPaths: string[], undoable: boolean, applyChange: () => void) => {
  const { activeView, cullingModalState } = useUIStore.getState();
  const activePath =
    activeView === 'editor'
      ? (useEditorStore.getState().selectedImage?.path ?? null)
      : useLibraryStore.getState().libraryActivePath;

  if (!activePath || !changedPaths.includes(activePath) || cullingModalState.isOpen) {
    applyChange();
    return;
  }

  const snapshot = undoable ? snapshotMetadata(changedPaths) : null;
  const { multiSelectedPaths } = useLibraryStore.getState();
  const before = computeSortedLibrary(useLibraryStore.getState(), useSettingsStore.getState());
  applyChange();
  const after = computeSortedLibrary(useLibraryStore.getState(), useSettingsStore.getState());

  const visible = new Set(after.map((img) => img.path));
  const activeIndex = before.findIndex((img) => img.path === activePath);
  if (activeIndex === -1 || visible.has(activePath)) return;

  if (snapshot) {
    const changed = new Set(changedPaths);
    const hiddenCount = before.filter((img) => changed.has(img.path) && !visible.has(img.path)).length;
    showFilterExitToast(activePath, hiddenCount, snapshot, multiSelectedPaths);
  }

  const next =
    before.slice(activeIndex + 1).find((img) => visible.has(img.path)) ??
    before
      .slice(0, activeIndex)
      .reverse()
      .find((img) => visible.has(img.path));

  if (next) {
    useLibraryStore
      .getState()
      .setLibrary({ libraryActivePath: next.path, multiSelectedPaths: [next.path], selectionAnchorPath: next.path });
    useUIStore.getState().imageSelectHandler?.(next.path, activeView === 'editor');
  } else if (activeView === 'library') {
    clearLibrarySelection();
  }
};

export function useLibraryActions(handleImageSelect?: (path: string, openInEditor?: boolean) => void) {
  const handleRate = useCallback((newRating: number, paths?: string[], toggle = true) => {
    const { imageRatings, imageList, setLibrary } = useLibraryStore.getState();

    const { selectedPaths, expandedPaths: pathsToRate } = resolveTargetPaths(paths);
    if (selectedPaths.length === 0) return;

    const isRejected = getImageFlag(imageList, selectedPaths[0]) === ImageFlag.Reject;
    const currentRating = imageRatings[selectedPaths[0]] || 0;
    const finalRating = toggle && newRating === currentRating && !isRejected ? 0 : newRating;

    applyWithAutoAdvance(pathsToRate, true, () =>
      setLibrary((state) => {
        const newRatings = { ...state.imageRatings };
        pathsToRate.forEach((p) => {
          newRatings[p] = finalRating;
        });
        if (finalRating > 0) {
          return {
            imageRatings: newRatings,
            imageList: withFlag(state.imageList, pathsToRate, null, ImageFlag.Reject),
          };
        }
        return { imageRatings: newRatings };
      }),
    );

    invoke(Invokes.SetRatingForPaths, { paths: pathsToRate, rating: finalRating }).catch((err) => {
      console.error(err);
      toast.error(`Failed to apply rating: ${err}`);
    });
  }, []);

  const handleSetFlag = useCallback((flag: ImageFlag | null, paths?: string[]) => {
    const { expandedPaths } = resolveTargetPaths(paths);
    if (expandedPaths.length === 0) return;

    applyWithAutoAdvance(expandedPaths, true, () =>
      useLibraryStore.getState().setLibrary((state) => ({
        imageList: withFlag(state.imageList, expandedPaths, flag),
      })),
    );

    invoke(Invokes.SetFlagForPaths, { paths: expandedPaths, flag }).catch((err) => {
      console.error(err);
      toast.error(`Failed to update flag: ${err}`);
    });
  }, []);

  const handleToggleFlag = useCallback(
    (flag: ImageFlag, paths?: string[]) => {
      const { selectedPaths } = resolveTargetPaths(paths);
      if (selectedPaths.length === 0) return;

      const { imageList } = useLibraryStore.getState();
      const hasFlag = getImageFlag(imageList, selectedPaths[0]) === flag;
      handleSetFlag(hasFlag ? null : flag, selectedPaths);
    },
    [handleSetFlag],
  );

  const handleSetColorLabel = useCallback(async (color: string | null, paths?: string[]) => {
    const { libraryActivePath, imageList, setLibrary } = useLibraryStore.getState();
    const selectedImage = photoEditorImage();

    const { selectedPaths, expandedPaths: pathsToUpdate } = resolveTargetPaths(paths);
    if (selectedPaths.length === 0) return;

    const primaryPath = selectedImage?.path || libraryActivePath;
    const primaryImage = imageList.find((img: ImageFile) => img.path === primaryPath);
    let currentColor = null;
    if (primaryImage && primaryImage.tags) {
      const colorTag = primaryImage.tags.find((tag: string) => tag.startsWith('color:'));
      if (colorTag) currentColor = colorTag.substring(6);
    }
    const finalColor = color !== null && color === currentColor ? null : color;

    try {
      await invoke(Invokes.SetColorLabelForPaths, { paths: pathsToUpdate, color: finalColor });
      const pathSet = new Set(pathsToUpdate);
      applyWithAutoAdvance(pathsToUpdate, true, () =>
        setLibrary((state) => ({
          imageList: state.imageList.map((image: ImageFile) => {
            if (pathSet.has(image.path)) {
              const otherTags = (image.tags || []).filter((tag: string) => !tag.startsWith('color:'));
              const newTags = finalColor ? [...otherTags, `color:${finalColor}`] : otherTags;
              return { ...image, tags: newTags };
            }
            return image;
          }),
        })),
      );
    } catch (err) {
      toast.error(`Failed to set color label: ${err}`);
    }
  }, []);

  const handleTagsChanged = useCallback((changedPaths: string[], newTags: { tag: string; isUser: boolean }[]) => {
    const { imageList } = useLibraryStore.getState();
    const groupingMode = useSettingsStore.getState().appSettings?.grouping ?? 'off';
    const pathsToUpdate = expandGroupedPaths(imageList, changedPaths, groupingMode);
    const pathSet = new Set(pathsToUpdate);

    applyWithAutoAdvance(pathsToUpdate, false, () =>
      useLibraryStore.getState().setLibrary((state) => ({
        imageList: state.imageList.map((image) => {
          if (pathSet.has(image.path)) {
            const colorTags = (image.tags || []).filter((t) => t.startsWith('color:'));
            const prefixedNewTags = newTags.map((t) => (t.isUser ? `user:${t.tag}` : t.tag));
            const finalTags = [...colorTags, ...prefixedNewTags].sort();
            return { ...image, tags: finalTags.length > 0 ? finalTags : null };
          }
          return image;
        }),
      })),
    );
  }, []);

  const handleUpdateExif = useCallback(async (paths: Array<string> | undefined, updates: Record<string, string>) => {
    const { multiSelectedPaths, setLibrary } = useLibraryStore.getState();
    const { selectedImage, setEditor } = useEditorStore.getState();

    const pathsToUpdate =
      paths && paths.length > 0
        ? paths
        : multiSelectedPaths.length > 0
          ? multiSelectedPaths
          : selectedImage
            ? [selectedImage.path]
            : [];
    if (pathsToUpdate.length === 0) return false;

    const physicalPathsSet = new Set(pathsToUpdate.map((p) => p.split('?vc=')[0]));
    const physicalPathsArray = Array.from(physicalPathsSet);

    try {
      await invoke(Invokes.UpdateExifFields, { paths: physicalPathsArray, updates });

      setEditor((state) => {
        if (!state.selectedImage || !physicalPathsSet.has(state.selectedImage.path.split('?vc=')[0])) return state;
        return { selectedImage: { ...state.selectedImage, exif: { ...(state.selectedImage.exif || {}), ...updates } } };
      });

      setLibrary((state) => {
        const exifByPath = { ...state.exifByPath };
        for (const img of state.imageList) {
          if (physicalPathsSet.has(img.path.split('?vc=')[0])) {
            exifByPath[img.path] = { ...(exifByPath[img.path] || {}), ...updates };
          }
        }
        return { exifByPath };
      });

      pathsToUpdate.forEach((p) => {
        const cached = globalImageCache.get(p);
        if (cached && cached.selectedImage) {
          globalImageCache.set(p, {
            ...cached,
            selectedImage: { ...cached.selectedImage, exif: { ...(cached.selectedImage.exif || {}), ...updates } },
          });
        }
      });
      return true;
    } catch (err) {
      toast.error(`Failed to update metadata: ${err}`);
      return false;
    }
  }, []);

  const handleClearSelection = useCallback(() => {
    const activeView = useUIStore.getState().activeView;
    const { selectedImage } = useEditorStore.getState();

    if (activeView === 'editor' && selectedImage) {
      useLibraryStore.getState().setLibrary({
        multiSelectedPaths: [selectedImage.path],
        libraryActivePath: selectedImage.path,
        selectionAnchorPath: selectedImage.path,
      });
    } else {
      clearLibrarySelection();
    }
  }, []);

  const handleMultiSelectClick = useCallback(
    (
      path: string,
      event: any,
      options: {
        onSimpleClick(p: string, isAlreadySelected: boolean): void;
        updateLibraryActivePath: boolean;
        shiftAnchor: string | null;
        visibleImagePaths?: string[];
      },
    ) => {
      const libraryState = useLibraryStore.getState();
      const { multiSelectedPaths, setLibrary } = libraryState;
      const { ctrlKey, metaKey, shiftKey } = event;
      const isCtrlPressed = ctrlKey || metaKey;
      const { shiftAnchor, onSimpleClick, updateLibraryActivePath } = options;

      const isAlreadySelected = multiSelectedPaths.includes(path);

      if (shiftKey && shiftAnchor) {
        const settings = useSettingsStore.getState();
        // Recursive folders and a filename-order draft can differ from the normal sort order.
        const visibleRangePaths =
          libraryState.photoOrderDraft || settings.appSettings?.libraryViewMode === LibraryViewMode.Recursive
            ? options.visibleImagePaths
            : undefined;
        const rangePaths = visibleRangePaths ?? computeSortedLibrary(libraryState, settings).map((image) => image.path);
        const anchorIndex = rangePaths.indexOf(shiftAnchor);
        const currentIndex = rangePaths.indexOf(path);

        if (currentIndex !== -1 && (anchorIndex !== -1 || visibleRangePaths !== undefined)) {
          // A hidden anchor becomes a one-item range, resetting the anchor to this click.
          const start = anchorIndex === -1 ? currentIndex : Math.min(anchorIndex, currentIndex);
          const end = anchorIndex === -1 ? currentIndex : Math.max(anchorIndex, currentIndex);
          const range = rangePaths.slice(start, end + 1);
          const baseSelection = isCtrlPressed ? multiSelectedPaths : [];
          const newSelection = Array.from(new Set([...baseSelection, ...range]));

          setLibrary({ multiSelectedPaths: newSelection, selectionAnchorPath: path });
          if (updateLibraryActivePath) setLibrary({ libraryActivePath: path });
        }
      } else if (isCtrlPressed) {
        const newSelection = new Set(multiSelectedPaths);
        if (newSelection.has(path)) newSelection.delete(path);
        else newSelection.add(path);

        const newSelectionArray = Array.from(newSelection);
        setLibrary({ multiSelectedPaths: newSelectionArray, selectionAnchorPath: path });

        if (updateLibraryActivePath) {
          if (newSelectionArray.includes(path)) setLibrary({ libraryActivePath: path });
          else if (newSelectionArray.length > 0)
            setLibrary({ libraryActivePath: newSelectionArray[newSelectionArray.length - 1] });
          else setLibrary({ libraryActivePath: null });
        }
      } else {
        onSimpleClick(path, isAlreadySelected);
      }
    },
    [],
  );

  const handleLibraryImageSingleClick = useCallback(
    (path: string, event: any, visibleImagePaths?: string[]) => {
      const { selectionAnchorPath, libraryActivePath, setLibrary } = useLibraryStore.getState();
      handleMultiSelectClick(path, event, {
        shiftAnchor: selectionAnchorPath ?? libraryActivePath,
        updateLibraryActivePath: true,
        visibleImagePaths,
        onSimpleClick: (p: string, isAlreadySelected: boolean) => {
          if (isAlreadySelected) {
            setLibrary({ libraryActivePath: p, selectionAnchorPath: p });
          } else {
            setLibrary({ multiSelectedPaths: [p], libraryActivePath: p, selectionAnchorPath: p });
          }
          if (handleImageSelect) {
            handleImageSelect(p, false);
          }
        },
      });
    },
    [handleMultiSelectClick, handleImageSelect],
  );

  const handleImageClick = useCallback(
    (path: string, event: any, visibleImagePaths?: string[]) => {
      const { selectionAnchorPath, libraryActivePath, setLibrary } = useLibraryStore.getState();
      const { selectedImage } = useEditorStore.getState();
      const inEditor = !!selectedImage;

      handleMultiSelectClick(path, event, {
        shiftAnchor: selectionAnchorPath ?? (inEditor ? selectedImage.path : libraryActivePath),
        updateLibraryActivePath: !inEditor,
        visibleImagePaths,
        onSimpleClick: (p: string, isAlreadySelected: boolean) => {
          if (!isAlreadySelected) {
            setLibrary({ multiSelectedPaths: [p] });
          }
          if (handleImageSelect) handleImageSelect(p);
          setLibrary({ selectionAnchorPath: p });
        },
      });
    },
    [handleMultiSelectClick, handleImageSelect],
  );

  const refreshAllFolderTrees = useCallback(async () => {
    const { rootPaths, expandedFolders, setLibrary } = useLibraryStore.getState();
    const { appSettings } = useSettingsStore.getState();

    const showImageCounts = Boolean(
      appSettings?.enableFolderImageCounts || appSettings?.folderTreeSort?.key === 'imageCount',
    );
    const pinnedFolders = appSettings?.pinnedFolders || [];
    const expandedArray = Array.from(expandedFolders);

    try {
      const updates: any = {};

      if (rootPaths && rootPaths.length > 0) {
        const treesData = await invoke(Invokes.GetPinnedFolderTrees, {
          paths: rootPaths,
          expandedFolders: expandedArray,
          showImageCounts,
        });
        updates.folderTrees = treesData;
      } else {
        updates.folderTrees = [];
      }

      if (pinnedFolders && pinnedFolders.length > 0) {
        const pinnedTreesData = await invoke(Invokes.GetPinnedFolderTrees, {
          paths: pinnedFolders,
          expandedFolders: expandedArray,
          showImageCounts,
        });
        updates.pinnedFolderTrees = pinnedTreesData;
      } else {
        updates.pinnedFolderTrees = [];
      }

      if (Object.keys(updates).length > 0) {
        setLibrary(updates);
      }
    } catch (err) {
      console.error('Failed to refresh folder trees:', err);
    }
  }, []);

  const handleTogglePinFolder = useCallback(async (path: string) => {
    const { appSettings, handleSettingsChange } = useSettingsStore.getState();
    const { expandedFolders, setLibrary } = useLibraryStore.getState();
    if (!appSettings) return;

    const currentPins = appSettings.pinnedFolders || [];
    const isPinned = currentPins.includes(path);
    const newPins = isPinned
      ? currentPins.filter((p: string) => p !== path)
      : [...currentPins, path].sort((a, b) => a.localeCompare(b));

    handleSettingsChange({ ...appSettings, pinnedFolders: newPins });

    try {
      const trees = await invoke<FolderNode[]>(Invokes.GetPinnedFolderTrees, {
        paths: newPins,
        expandedFolders: Array.from(expandedFolders),
        showImageCounts: appSettings.enableFolderImageCounts ?? false,
      });
      setLibrary({ pinnedFolderTrees: trees });
    } catch (err) {
      toast.error(`Failed to refresh pinned folders: ${err}`);
    }
  }, []);

  const handleCreateAlbumItem = useCallback(async (name: string, type: 'album' | 'group') => {
    const { albumTree, setLibrary } = useLibraryStore.getState();
    const { albumActionTarget } = useUIStore.getState();

    const newTree = structuredClone(albumTree);
    const newItem: AlbumItem =
      type === 'album'
        ? ({ type: 'album', id: crypto.randomUUID(), name, images: [] } as Album)
        : ({ type: 'group', id: crypto.randomUUID(), name, children: [] } as AlbumGroup);

    let actualTarget = albumActionTarget;

    const findNode = (nodes: AlbumItem[], id: string): AlbumItem | undefined => {
      for (const n of nodes) {
        if (n.id === id) return n;
        if (n.type === 'group') {
          const found = findNode((n as AlbumGroup).children, id);
          if (found) return found;
        }
      }
      return undefined;
    };

    const findParentId = (nodes: AlbumItem[], childId: string, parentId: string | null): string | null | undefined => {
      for (const n of nodes) {
        if (n.id === childId) return parentId;
        if (n.type === 'group') {
          const found = findParentId((n as AlbumGroup).children, childId, n.id);
          if (found !== undefined) return found;
        }
      }
      return undefined;
    };

    if (actualTarget) {
      const targetNode = findNode(newTree, actualTarget);
      if (targetNode && targetNode.type === 'album') {
        const pId = findParentId(newTree, actualTarget, null);
        actualTarget = pId === undefined ? null : pId;
      }
    }

    const insert = (nodes: AlbumItem[], target: string | null): boolean => {
      if (!target) {
        nodes.push(newItem);
        return true;
      }
      for (const n of nodes) {
        if (n.id === target && n.type === 'group') {
          (n as AlbumGroup).children.push(newItem);
          return true;
        } else if (n.type === 'group') {
          if (insert((n as AlbumGroup).children, target)) return true;
        }
      }
      return false;
    };

    if (insert(newTree, actualTarget)) {
      try {
        await invoke(Invokes.SaveAlbums, { tree: newTree });
        const sortedTree = await invoke(Invokes.GetAlbums);
        setLibrary({ albumTree: sortedTree as AlbumItem[] });
      } catch (err) {
        toast.error(`Failed to create: ${err}`);
      }
    }
  }, []);

  const handleRenameAlbumItem = useCallback(async (newName: string) => {
    const { albumTree, setLibrary } = useLibraryStore.getState();
    const { albumActionTarget } = useUIStore.getState();
    if (!albumActionTarget) return;

    const newTree = structuredClone(albumTree);

    const rename = (nodes: AlbumItem[]) => {
      for (const n of nodes) {
        if (n.id === albumActionTarget) {
          n.name = newName;
          return true;
        }
        if (n.type === 'group' && rename((n as AlbumGroup).children)) return true;
      }
      return false;
    };

    if (rename(newTree)) {
      try {
        await invoke(Invokes.SaveAlbums, { tree: newTree });
        const sortedTree = await invoke(Invokes.GetAlbums);
        setLibrary({ albumTree: sortedTree as AlbumItem[] });
      } catch (err) {
        toast.error(`Failed to rename: ${err}`);
      }
    }
  }, []);

  const handleRemoveFromAlbum = useCallback(async (paths: string[]) => {
    const { activeAlbumId } = useLibraryStore.getState();
    if (!activeAlbumId || paths.length === 0) return;

    try {
      const tree = await invoke<AlbumItem[]>(Invokes.GetAlbums);
      const album = (function findAlbum(items: AlbumItem[]): Album | undefined {
        for (const item of items) {
          if (item.type === 'album' && item.id === activeAlbumId) return item;
          if (item.type === 'group') {
            const found = findAlbum(item.children);
            if (found) return found;
          }
        }
      })(tree);
      if (!album) return;

      const selected = new Set(paths);
      const remaining = album.images.filter((path) => !selected.has(path));
      if (remaining.length === album.images.length) return;
      album.images = remaining;
      await invoke(Invokes.SaveAlbums, { tree });
      const savedTree = await invoke<AlbumItem[]>(Invokes.GetAlbums);

      useLibraryStore.getState().setLibrary((state) => {
        if (state.activeAlbumId !== activeAlbumId) return { albumTree: savedTree };
        const imageList = state.imageList.filter((image) => !selected.has(image.path));
        const nextIndex = state.imageList.findIndex((image) => selected.has(image.path));
        const nextPath = imageList[Math.min(Math.max(nextIndex, 0), imageList.length - 1)]?.path ?? null;
        return {
          albumTree: savedTree,
          imageList,
          multiSelectedPaths: nextPath ? [nextPath] : [],
          libraryActivePath: nextPath,
          selectionAnchorPath: nextPath,
        };
      });
    } catch (err) {
      toast.error(`Failed to remove images from album: ${err}`);
    }
  }, []);

  const handleCreateEditingSet = useCallback(async (name: string, paths: string[]): Promise<Album | undefined> => {
    const images = [...new Set(paths)];
    if (!name.trim()) return;
    return queueAlbumMutation(async () => {
      try {
        const tree = await invoke<AlbumItem[]>(Invokes.GetAlbums);
        const album: Album = { id: crypto.randomUUID(), name: name.trim(), type: 'album', editingSet: true, images };
        await invoke(Invokes.SaveAlbums, { tree: [...tree, album] });
        const albumTree = await invoke<AlbumItem[]>(Invokes.GetAlbums);
        useLibraryStore.getState().setLibrary({ albumTree });
        await setTargetAlbum(album.id);
        return findAlbum(albumTree, album.id);
      } catch (err) {
        toast.error(i18n.t('editingSets.createFailed', { error: String(err) }));
      }
    });
  }, []);

  const handleExportAlbum = useCallback((albumId: string) => {
    const album = findAlbum(useLibraryStore.getState().albumTree, albumId);
    if (!album?.images.length) return;
    const ui = useUIStore.getState();
    ui.setPanel(Panel.Export);
    ui.setUI({ albumExportId: albumId });
  }, []);

  const handleToggleTargetAlbumMembership = useCallback(() => {
    const { targetAlbumId, multiSelectedPaths, libraryActivePath, setLibrary } = useLibraryStore.getState();
    const selectedImage =
      useUIStore.getState().activeView === 'editor' ? useEditorStore.getState().selectedImage : null;
    if (!targetAlbumId) {
      toast.info(i18n.t('editingSets.chooseTarget'));
      return;
    }
    const paths = selectedImage
      ? [selectedImage.path]
      : multiSelectedPaths.length
        ? multiSelectedPaths
        : libraryActivePath
          ? [libraryActivePath]
          : [];
    if (!paths.length) return;
    return queueAlbumMutation(async () => {
      const tree = await invoke<AlbumItem[]>(Invokes.GetAlbums);
      const album = findAlbum(tree, targetAlbumId);
      if (!album) {
        if (useLibraryStore.getState().targetAlbumId === targetAlbumId) await setTargetAlbum(null);
        toast.error(i18n.t('editingSets.missingAlbum'));
        return;
      }
      const selected = new Set(paths);
      const removing = paths.every((path) => album.images.includes(path));
      album.images = removing
        ? album.images.filter((path) => !selected.has(path))
        : [...new Set([...album.images, ...paths])];
      try {
        await invoke(Invokes.SaveAlbums, { tree });
        const savedTree = await invoke<AlbumItem[]>(Invokes.GetAlbums);
        setLibrary((state) => {
          const feedback = {
            action: removing ? ('removed' as const) : ('added' as const),
            albumId: targetAlbumId,
            token: Date.now(),
          };
          if (state.activeAlbumId !== targetAlbumId || !removing)
            return { albumTree: savedTree, targetAlbumFeedback: feedback };
          const imageList = state.imageList.filter((image) => !selected.has(image.path));
          const activePath = imageList.some((image) => image.path === state.libraryActivePath)
            ? state.libraryActivePath
            : (imageList[0]?.path ?? null);
          return {
            albumTree: savedTree,
            targetAlbumFeedback: feedback,
            imageList,
            libraryActivePath: activePath,
            selectionAnchorPath: activePath,
            multiSelectedPaths: state.multiSelectedPaths.filter((path) => !selected.has(path)),
          };
        });
        const currentLibrary = useLibraryStore.getState();
        if (
          removing &&
          selectedImage &&
          currentLibrary.activeAlbumId === targetAlbumId &&
          useEditorStore.getState().selectedImage?.path === selectedImage.path
        ) {
          const next = currentLibrary.libraryActivePath;
          if (next) useUIStore.getState().imageSelectHandler?.(next, true);
          else {
            useEditorStore.getState().setEditor({ selectedImage: null, finalPreviewUrl: null });
            useUIStore.getState().setUI({ activeView: 'library' });
          }
        }
      } catch (err) {
        toast.error(`Failed to update target album: ${err}`);
      }
    }).catch((err) => {
      toast.error(i18n.t('editingSets.updateFailed', { error: String(err) }));
    });
  }, []);

  return {
    handleRate,
    handleSetFlag,
    handleToggleFlag,
    handleSetColorLabel,
    handleTagsChanged,
    handleUpdateExif,
    handleClearSelection,
    handleLibraryImageSingleClick,
    handleImageClick,
    refreshAllFolderTrees,
    handleTogglePinFolder,
    handleCreateAlbumItem,
    handleCreateEditingSet,
    handleExportAlbum,
    handleRenameAlbumItem,
    handleRemoveFromAlbum,
    handleToggleTargetAlbumMembership,
  };
}
