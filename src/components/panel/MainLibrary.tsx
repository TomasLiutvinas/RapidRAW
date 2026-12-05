import React, { useState, useEffect, useMemo } from 'react';
import { getVersion } from '@tauri-apps/api/app';
import { open } from '@tauri-apps/plugin-shell';
import {
  CheckCheck,
  Folder,
  FolderInput,
  Home,
  Images,
  Loader2,
  LibraryBig,
  FolderPlus,
  Settings,
  Search,
  Users,
  LayoutGrid,
  Columns,
  SlidersHorizontal,
  Rows3,
  MemoryStick,
  X,
} from 'lucide-react';
import CullingView from './library/CullingView';
import { motion, AnimatePresence } from 'framer-motion';
import { useTranslation } from 'react-i18next';
import Button from '../ui/Button';
import CameraImportButton from '../ui/CameraImportButton';
import { ThemeProps, THEMES, DEFAULT_THEME_ID } from '../../utils/themes';
import {
  AppSettings,
  LibraryViewMode,
  ThumbnailSize,
  ThumbnailAspectRatio,
  LibraryDisplayMode,
  THUMBNAIL_SIZE_STEPS,
} from '../../types/settings';
import { ImageFile, RawStatus, EditedStatus, FlagStatus, SortDirection } from '../../types/library';
import { GroupBadgeInfo, GroupId } from '../../utils/imageGrouping';
import { ImportState, Status } from '../../types/export';
import Text from '../ui/Text';
import { TextColors, TextVariants, TextWeights } from '../../types/typography';
import { getViewSortCriteria, useLibraryStore } from '../../store/useLibraryStore';
import { Job, useProcessStore } from '../../store/useProcessStore';
import { useUIStore } from '../../store/useUIStore';
import { useShortcut } from '../../hooks/useShortcuts';
import SettingsPanel from './SettingsPanel';

import LibraryGrid from './library/LibraryGrid';
import { JobsMenu } from './library/JobsMenu';
import { pickAlbumFiles } from '../../hooks/useLibraryActions';
import { findAlbum } from '../../utils/albums';
import { getOrderFolder } from '../../utils/filenameOrder';
import ArrangeAlbumModal from '../modals/ArrangeAlbumModal';
import EditingSetBar from './library/EditingSetBar';
import { FileTypeFilterSwitch, SearchInput, ViewOptionsDropdown } from './library/LibraryHeader';

export interface ColumnWidths {
  thumbnail: number;
  name: number;
  date: number;
  rating: number;
  color: number;
  shutter: number;
  aperture: number;
  iso: number;
  focal: number;
}

interface MainLibraryProps {
  activePath: string | null;
  aiModelDownloadStatus: string | null;
  aiTaggingJob: Job | null;
  appSettings: AppSettings | null;
  currentFolderPath: string | null;
  cardBrowseRoot: string | null;
  groupBadgeInfo: Map<GroupId, GroupBadgeInfo> | null;
  imageList: Array<ImageFile>;
  hasUnfilteredImages: boolean;
  imageRatings: Record<string, number>;
  importState: ImportState;
  isLoading: boolean;
  isAndroid: boolean;
  isTreeLoading: boolean;
  libraryViewMode: LibraryViewMode;
  multiSelectedPaths: Array<string>;
  onClearSelection(): void;
  onContextMenu(event: any, path: string): void;
  onNavigateToFolder(path: string): void;
  onOpenLibrary(): void;
  onEmptyAreaContextMenu(event: any): void;
  onGoHome(): void;
  onImageClick(path: string, event: any): void;
  onImageDoubleClick(path: string): void;
  onSelectAlbum(id: string, name: string, paths: string[]): void;
  onImportClick(): void;
  onLibraryRefresh(): void;
  onSavePhotoOrder(paths: string[]): Promise<void>;
  onOpenFolder(): void;
  onBrowseCard(): void;
  onSettingsChange(settings: AppSettings): Promise<void>;
  onThumbnailAspectRatioChange(aspectRatio: ThumbnailAspectRatio): void;
  onThumbnailSizeChange(size: ThumbnailSize): void;
  onRequestThumbnails?(paths: string[]): void;
  rootPaths: string[];
  setLibraryViewMode(mode: LibraryViewMode): void;
  theme: string;
  thumbnailAspectRatio: ThumbnailAspectRatio;
  thumbnailSize: ThumbnailSize;
  onNavigateToCommunity(): void;
}

interface DisplayModeSwitchProps {
  displayMode: LibraryDisplayMode;
  setDisplayMode: (mode: LibraryDisplayMode) => void;
  t: any;
}

function DisplayModeSwitch({ displayMode, setDisplayMode, t }: DisplayModeSwitchProps) {
  const options = useMemo(
    () => [
      {
        id: LibraryDisplayMode.Grid,
        Icon: LayoutGrid,
        tooltip: t('library.viewMode.grid', { defaultValue: 'Grid View' }),
      },
      {
        id: LibraryDisplayMode.List,
        Icon: Rows3,
        tooltip: t('library.viewMode.list', { defaultValue: 'List View' }),
      },
      {
        id: LibraryDisplayMode.Cull,
        Icon: Columns,
        tooltip: t('library.viewMode.culling', { defaultValue: 'Culling View' }),
      },
    ],
    [t],
  );

  const selectedIndex = options.findIndex((opt) => opt.id === displayMode);
  const safeIndex = selectedIndex >= 0 ? selectedIndex : 0;

  return (
    <div className="flex items-center bg-surface p-1 rounded-lg border border-border-color/20 h-14 w-40 select-none">
      <div className="relative flex w-full h-full">
        <motion.div
          className="absolute top-0 bottom-0 z-0 bg-bg-primary rounded-md shadow-sm"
          initial={false}
          animate={{
            x: `${safeIndex * 100}%`,
            width: `${100 / options.length}%`,
          }}
          transition={{ type: 'spring', bounce: 0.2, duration: 0.6 }}
        />
        {options.map((opt) => {
          const Icon = opt.Icon;
          const isActive = displayMode === opt.id;
          return (
            <button
              key={opt.id}
              onClick={() => setDisplayMode(opt.id)}
              className={`relative z-10 flex-1 h-full flex items-center justify-center rounded-md transition-colors duration-200 outline-none focus:outline-none ${
                isActive ? 'text-text-primary' : 'text-text-secondary hover:text-text-primary'
              }`}
              data-tooltip={opt.tooltip}
              style={{ WebkitTapHighlightColor: 'transparent' }}
            >
              <Icon className="w-5 h-5" />
            </button>
          );
        })}
      </div>
    </div>
  );
}

function ThumbnailProgressCount() {
  const current = useProcessStore((state) => state.thumbnailProgress?.current ?? 0);
  const total = useProcessStore((state) => state.thumbnailProgress?.total ?? 0);
  return (
    <Text variant={TextVariants.small} color={TextColors.secondary} className="whitespace-nowrap">
      ({current}/{total})
    </Text>
  );
}

export default function MainLibrary(props: MainLibraryProps) {
  const { t } = useTranslation();
  const settingsShortcut = useShortcut('open_settings');
  const setUI = useUIStore((state) => state.setUI);
  const [appVersion, setAppVersion] = useState('');
  const [isUpdateAvailable, setIsUpdateAvailable] = useState(false);
  const [latestVersion, setLatestVersion] = useState('');
  const [isBusyDelayed, setIsBusyDelayed] = useState(false);
  const [isBusyLoaderMounted, setIsBusyLoaderMounted] = useState(false);
  const [isProgressHovered, setIsProgressHovered] = useState(false);
  const [selectionModeActive, setSelectionModeActive] = useState(false);
  const isSettingsOpen = useUIStore((state) => state.isSettingsOpen);

  const libraryDisplayMode = props.appSettings?.libraryDisplayMode || LibraryDisplayMode.Grid;

  const setLibraryDisplayMode = (mode: LibraryDisplayMode) => {
    if (props.appSettings) {
      props.onSettingsChange({
        ...props.appSettings,
        libraryDisplayMode: mode,
      });
    }
  };

  const activeAlbum = useLibraryStore((state) => findAlbum(state.albumTree, state.activeAlbumId));
  const hasLocalAlbum = !!activeAlbum;
  const [arrangingAlbumId, setArrangingAlbumId] = useState<string | null>(null);
  const addAlbumPhotos = async (mode: 'files' | 'folder') => {
    if (!activeAlbum) return;
    if (
      (await pickAlbumFiles(mode, { albumId: activeAlbum.id })) &&
      useLibraryStore.getState().activeAlbumId === activeAlbum.id
    ) {
      await props.onLibraryRefresh();
    }
  };
  const searchCriteria = useLibraryStore((state) => state.searchCriteria);
  const activeView = useUIStore((state) => state.activeView);
  const setLibrary = useLibraryStore((state) => state.setLibrary);
  const hasUnfilteredImages = useLibraryStore((state) => state.imageList.length > 0);
  const isAlbumOpen = useLibraryStore((state) => state.activeAlbumId !== null);
  const sortCriteria = useLibraryStore(getViewSortCriteria);
  const activeAlbumId = useLibraryStore((state) => state.activeAlbumId);
  const orderDraft = useLibraryStore((state) => state.photoOrderDraft);
  const savingOrder = useLibraryStore((state) => state.photoOrderPending);
  const placeAlbumPhoto = useLibraryStore((state) => state.placeAlbumPhoto);
  const undoAlbumPhotoPlacement = useLibraryStore((state) => state.undoAlbumPhotoPlacement);
  const sequence = orderDraft?.kind === 'sequence' ? orderDraft : null;
  const sourceOrder = useMemo(() => props.imageList.map((image) => image.path), [props.imageList]);
  const orderFolder = sourceOrder.length ? getOrderFolder(sourceOrder[0]) : '';
  const canPreviewOrder =
    activeView === 'library' &&
    !props.isLoading &&
    libraryDisplayMode !== LibraryDisplayMode.Cull &&
    sourceOrder.length > 1;
  const canReorderAlbum = canPreviewOrder && sortCriteria.key === 'album_order';
  const canSequenceAlbum =
    !!activeAlbum && activeAlbum.images.length > 1 && libraryDisplayMode !== LibraryDisplayMode.Cull;
  const canReorderFiles =
    canPreviewOrder &&
    sortCriteria.key === 'name' &&
    (!activeAlbumId || hasLocalAlbum) &&
    !props.cardBrowseRoot &&
    !!orderFolder &&
    props.imageList.every(
      (image) =>
        !image.is_cloud_placeholder &&
        !image.is_virtual_copy &&
        !image.path.includes('?vc=') &&
        getOrderFolder(image.path) === orderFolder,
    );
  const previewOrder =
    orderDraft &&
    (orderDraft.kind === 'sequence'
      ? canSequenceAlbum
      : orderDraft.kind === 'album'
        ? canReorderAlbum
        : canReorderFiles)
      ? orderDraft.paths
      : null;
  const sequencePositions = useMemo(
    () =>
      sequence
        ? new Map(sequence.paths.slice(0, sequence.placedCount).map((path, index) => [path, index + 1]))
        : undefined,
    [sequence],
  );
  const canPlacePhoto =
    !!sequence &&
    !!props.activePath &&
    props.imageList.some((image) => image.path === props.activePath) &&
    !sequencePositions?.has(props.activePath);
  const displayingImages = useMemo(() => {
    if (!previewOrder) return props.imageList;
    if (sequencePositions) {
      const placed = props.imageList.filter((image) => sequencePositions.has(image.path));
      placed.sort((a, b) => sequencePositions.get(a.path)! - sequencePositions.get(b.path)!);
      return [...placed, ...props.imageList.filter((image) => !sequencePositions.has(image.path))];
    }
    const images = new Map(props.imageList.map((image) => [image.path, image]));
    const reordered = previewOrder.flatMap((path) => {
      const image = images.get(path);
      return image ? [image] : [];
    });
    return reordered.length === images.size && previewOrder.length === images.size ? reordered : props.imageList;
  }, [previewOrder, props.imageList, sequencePositions]);

  useEffect(() => {
    if (!orderDraft || savingOrder) return;
    if (orderDraft.kind === 'sequence') {
      if (!canSequenceAlbum) setLibrary({ photoOrderDraft: null });
      return;
    }
    const original = orderDraft.originalPaths;
    if (
      !previewOrder ||
      original.length !== sourceOrder.length ||
      original.some((path, i) => path !== sourceOrder[i])
    ) {
      setLibrary({ photoOrderDraft: null });
    }
  }, [canSequenceAlbum, orderDraft, previewOrder, savingOrder, setLibrary, sourceOrder]);

  const translatedRatingFilterOptions = useMemo(
    () => [
      { value: 0, label: t('library.filters.rating.all') },
      { value: -1, label: t('library.filters.rating.unrated') },
      { value: 1, label: t('library.filters.rating.oneAndUp') },
      { value: 2, label: t('library.filters.rating.twoAndUp') },
      { value: 3, label: t('library.filters.rating.threeAndUp') },
      { value: 4, label: t('library.filters.rating.fourAndUp') },
      { value: 5, label: t('library.filters.rating.fiveOnly') },
    ],
    [t],
  );

  const translatedRawStatusOptions = useMemo(
    () => [
      { key: RawStatus.All, label: t('library.filters.raw.all') },
      { key: RawStatus.RawOnly, label: t('library.filters.raw.rawOnly') },
      { key: RawStatus.NonRawOnly, label: t('library.filters.raw.nonRawOnly') },
    ],
    [t],
  );

  const translatedEditedStatusOptions = useMemo(
    () => [
      { key: EditedStatus.All, label: t('library.filters.edited.all') },
      { key: EditedStatus.EditedOnly, label: t('library.filters.edited.editedOnly') },
      { key: EditedStatus.UneditedOnly, label: t('library.filters.edited.uneditedOnly') },
    ],
    [t],
  );

  const translatedFlagStatusOptions = useMemo(
    () => [
      { key: FlagStatus.All, label: t('library.filters.flag.all') },
      { key: FlagStatus.Picked, label: t('library.filters.flag.picked') },
      { key: FlagStatus.ExcludeRejected, label: t('library.filters.flag.excludeRejected') },
      { key: FlagStatus.Rejected, label: t('library.filters.flag.rejected') },
    ],
    [t],
  );

  const translatedThumbnailAspectRatioOptions = useMemo(
    () => [
      { id: ThumbnailAspectRatio.Contain, label: t('library.thumbnailFit.originalRatio') },
      { id: ThumbnailAspectRatio.Cover, label: t('library.thumbnailFit.fillSquare') },
      { id: ThumbnailAspectRatio.Justified, label: t('library.thumbnailFit.justified') },
    ],
    [t],
  );

  const translatedSortOptions = useMemo(
    () => [
      ...(hasLocalAlbum ? [{ key: 'album_order', label: t('albumOrder.sort') }] : []),
      { key: 'name', label: t('library.sort.fileName') },
      { key: 'date', label: t('library.sort.dateModified') },
      { key: 'rating', label: t('library.sort.rating') },
      { key: 'date_taken', label: t('library.sort.dateTaken') },
      { key: 'focal_length', label: t('library.sort.focalLength') },
      { key: 'iso', label: t('library.sort.iso') },
      { key: 'shutter_speed', label: t('library.sort.shutterSpeed') },
      { key: 'aperture', label: t('library.sort.aperture') },
      { key: 'edited', label: t('library.sort.editedStatus') },
    ],
    [t, hasLocalAlbum],
  );

  const hasThumbnailWork = useProcessStore((state) => (state.thumbnailProgress?.total ?? 0) > 0);
  const isGeneratingThumbnails = useProcessStore(
    (state) =>
      (state.thumbnailProgress?.total ?? 0) > 0 &&
      (state.thumbnailProgress?.current ?? 0) < (state.thumbnailProgress?.total ?? 0),
  );
  const isBusy = props.isLoading || isGeneratingThumbnails;

  useEffect(() => {
    let timer: number | undefined;

    if (isBusy) {
      timer = window.setTimeout(() => setIsBusyDelayed(true), 1000);
    } else {
      timer = window.setTimeout(() => setIsBusyDelayed(false), 500);
    }

    return () => clearTimeout(timer);
  }, [isBusy]);

  useEffect(() => {
    if (isBusyDelayed) {
      setIsBusyLoaderMounted(true);
    }
  }, [isBusyDelayed]);

  useEffect(() => {
    const compareVersions = (v1: string, v2: string) => {
      const parts1 = v1.split('.').map(Number);
      const parts2 = v2.split('.').map(Number);
      const len = Math.max(parts1.length, parts2.length);
      for (let i = 0; i < len; i++) {
        const p1 = parts1[i] || 0;
        const p2 = parts2[i] || 0;
        if (p1 < p2) return -1;
        if (p1 > p2) return 1;
      }
      return 0;
    };

    const checkVersion = async () => {
      try {
        const currentVersion = await getVersion();
        setAppVersion(currentVersion);

        const response = await fetch('https://api.github.com/repos/CyberTimon/RapidRAW/releases/latest');
        if (!response.ok) {
          console.error('Failed to fetch latest release info from GitHub.');
          return;
        }
        const data = await response.json();
        const latestTag = data.tag_name;
        if (!latestTag) return;

        const latestVersionStr = latestTag.startsWith('v') ? latestTag.substring(1) : latestTag;
        setLatestVersion(latestVersionStr);

        if (compareVersions(currentVersion, latestVersionStr) < 0) {
          setIsUpdateAvailable(true);
        }
      } catch (error) {
        console.error('Error checking for updates:', error);
      }
    };

    checkVersion();
  }, []);

  if (!props.rootPaths || props.rootPaths.length === 0) {
    if (!props.appSettings) {
      return null;
    }
    const hasLastPath = !!props.appSettings.lastRootPath || !!props.appSettings.rootFolders?.length;
    const currentThemeId = props.theme || DEFAULT_THEME_ID;
    const selectedTheme: ThemeProps | undefined =
      THEMES.find((t: ThemeProps) => t.id === currentThemeId) ||
      THEMES.find((t: ThemeProps) => t.id === DEFAULT_THEME_ID);
    const splashImage = selectedTheme?.splashImage;

    return (
      <div className="flex-1 flex h-full p-2 bg-transparent">
        <div className="flex w-full h-full bg-bg-secondary rounded-lg border border-border-color/25 overflow-hidden">
          <div className="w-1/2 hidden md:block relative overflow-hidden bg-black">
            <AnimatePresence>
              <motion.img
                alt="Splash screen background"
                className="absolute inset-0 w-full h-full object-cover object-bottom"
                key={splashImage}
                src={splashImage}
              />
            </AnimatePresence>
          </div>

          <div className="w-full md:w-1/2 relative overflow-hidden isolate rounded-lg md:rounded-l-none md:rounded-r-lg">
            <div className="absolute inset-0 -z-10 pointer-events-none overflow-hidden rounded-lg md:rounded-l-none md:rounded-r-lg">
              <AnimatePresence>
                {splashImage && (
                  <motion.img
                    key={splashImage + '-ambient'}
                    src={splashImage}
                    className="absolute inset-0 w-full h-full object-cover object-bottom blur-2xl opacity-50 pointer-events-none scale-110"
                    aria-hidden="true"
                  />
                )}
              </AnimatePresence>
              <div className="absolute inset-0 bg-bg-secondary/90"></div>
            </div>

            <div className="w-full h-full flex flex-col p-8 lg:p-16 overflow-y-auto custom-scrollbar relative z-10">
              {isSettingsOpen && props.appSettings ? (
                <SettingsPanel
                  appSettings={props.appSettings}
                  onBack={() => setUI({ isSettingsOpen: false })}
                  onLibraryRefresh={props.onLibraryRefresh}
                  onSettingsChange={props.onSettingsChange}
                  rootPaths={props.rootPaths}
                />
              ) : (
                <>
                  <div className="my-auto text-left relative z-10">
                    <Text variant={TextVariants.displayLarge}>{t('library.splash.brand')}</Text>
                    <Text
                      variant={TextVariants.heading}
                      color={TextColors.secondary}
                      weight={TextWeights.normal}
                      className="mb-10 max-w-md drop-shadow-sm"
                    >
                      {hasLastPath ? (
                        <>
                          {t('library.splash.welcomeBack')}
                          <br />
                          {t('library.splash.welcomeBackDesc')}
                        </>
                      ) : props.isAndroid ? (
                        t('library.splash.descriptionAndroid')
                      ) : (
                        t('library.splash.descriptionDesktop')
                      )}
                    </Text>
                    <div className="flex w-full max-w-sm flex-col gap-2">
                      {hasLastPath && (
                        <Button
                          className="min-h-14 w-full !justify-start text-left shadow-md hover:brightness-110"
                          onClick={props.onOpenLibrary}
                          size="lg"
                        >
                          <LibraryBig size={20} className="mr-1 shrink-0" />
                          <span>
                            <span className="block">{t('library.splash.openLibrary')}</span>
                            <span className="block text-xs font-normal opacity-80">
                              {t('library.splash.openLibraryDetail')}
                            </span>
                          </span>
                        </Button>
                      )}
                      <div className="flex items-stretch gap-2">
                        <Button
                          className={`min-h-14 grow !justify-start text-left shadow-md hover:brightness-110 ${hasLastPath ? 'bg-surface !text-text-primary' : ''}`}
                          onClick={props.onOpenFolder}
                          size="lg"
                        >
                          {hasLastPath && !props.isAndroid ? (
                            <FolderPlus size={20} className="mr-1 shrink-0" />
                          ) : (
                            <Folder size={20} className="mr-1 shrink-0" />
                          )}
                          <span>
                            <span className="block">
                              {props.isAndroid
                                ? t('library.splash.openLibrary')
                                : hasLastPath
                                  ? t('library.splash.addFolder')
                                  : t('library.splash.openFolder')}
                            </span>
                            {!props.isAndroid && (
                              <span className="block text-xs font-normal opacity-80">
                                {hasLastPath
                                  ? t('library.splash.addFolderDetail')
                                  : t('library.splash.openFolderDetail')}
                              </span>
                            )}
                          </span>
                        </Button>
                        <Button
                          className="bg-surface !text-text-primary shadow-md hover:brightness-110"
                          onClick={() => setUI({ isSettingsOpen: true })}
                          size="lg"
                          aria-label={t('settings.general.title')}
                          data-tooltip={t('settings.general.title')}
                          {...settingsShortcut}
                          variant="ghost"
                        >
                          <Settings size={20} />
                        </Button>
                      </div>
                      {!props.isAndroid && (
                        <div className="mt-2 flex flex-col gap-2 border-t border-text-secondary/20 pt-3">
                          <Text variant={TextVariants.small} color={TextColors.secondary} weight={TextWeights.bold}>
                            {t('library.splash.cameraActions')}
                          </Text>
                          <CameraImportButton description={t('library.splash.cameraImportDetail')} />
                          <Button
                            className="min-h-14 w-full !justify-start bg-surface !text-text-primary text-left shadow-md hover:brightness-110"
                            onClick={props.onBrowseCard}
                            size="lg"
                          >
                            <MemoryStick size={20} className="mr-1 shrink-0" />
                            <span>
                              <span className="block">{t('library.splash.browseCard')}</span>
                              <span className="block text-xs font-normal text-text-secondary">
                                {t('library.splash.browseCardDetail')}
                              </span>
                            </span>
                          </Button>
                        </div>
                      )}
                    </div>
                  </div>

                  <Text
                    variant={TextVariants.small}
                    as="div"
                    className="absolute bottom-8 left-8 lg:left-16 space-y-1 z-10 drop-shadow-sm"
                  >
                    <p>
                      {t('library.splash.imagesBy')}{' '}
                      <a
                        href="https://www.instagram.com/liutvis/"
                        className="hover:underline"
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        Tomas Liutvinas
                      </a>
                    </p>
                    {appVersion && (
                      <div className="flex items-center space-x-2">
                        <p>
                          <span
                            className={`group transition-all duration-300 ease-in-out rounded-md py-1 ${
                              isUpdateAvailable
                                ? 'cursor-pointer border border-yellow-500 px-2 hover:bg-yellow-500/20'
                                : ''
                            }`}
                            onClick={() => {
                              if (isUpdateAvailable) {
                                open('https://www.getrapidraw.com/download');
                              }
                            }}
                            data-tooltip={
                              isUpdateAvailable
                                ? t('library.splash.downloadVersion', { version: latestVersion })
                                : t('library.splash.latestVersion')
                            }
                          >
                            <span className={isUpdateAvailable ? 'group-hover:hidden' : ''}>
                              {t('library.splash.version', { version: appVersion })}
                            </span>
                            {isUpdateAvailable && (
                              <span className="hidden group-hover:inline text-yellow-400">
                                {t('library.splash.newVersionAvailable')}
                              </span>
                            )}
                          </span>
                        </p>
                        <span>-</span>
                        <p>
                          <a
                            href="https://ko-fi.com/cybertimon"
                            className="hover:underline"
                            target="_blank"
                            rel="noopener noreferrer"
                          >
                            {t('library.splash.donate')}
                          </a>
                          <span className="mx-1">{t('library.splash.or')}</span>
                          <a
                            href="https://github.com/CyberTimon/RapidRAW"
                            className="hover:underline"
                            target="_blank"
                            rel="noopener noreferrer"
                          >
                            {t('library.splash.contribute')}
                          </a>
                        </p>
                      </div>
                    )}
                  </Text>
                </>
              )}
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="relative z-20 flex-1 flex flex-col min-w-0 min-h-0 bg-bg-secondary rounded-lg overflow-visible">
      <header
        className="p-3 shrink-0 flex justify-between items-center border-b border-surface gap-4"
        onMouseEnter={() => setIsProgressHovered(true)}
        onMouseLeave={() => setIsProgressHovered(false)}
      >
        {selectionModeActive && props.isAndroid ? (
          <>
            <div className="min-w-0">
              <Text variant={TextVariants.headline}>{t('library.header.selectItems')}</Text>
            </div>
            <div className="flex items-center gap-3 shrink-0">
              {props.multiSelectedPaths.length < props.imageList.length && (
                <Button
                  className="h-12 px-4 bg-surface text-text-primary shadow-none"
                  onClick={() => setLibrary({ multiSelectedPaths: props.imageList.map((img: ImageFile) => img.path) })}
                >
                  <CheckCheck size={16} className="mr-2" />
                  {t('library.header.selectAll')}
                </Button>
              )}
              {props.multiSelectedPaths.length === props.imageList.length && props.imageList.length > 0 && (
                <Button
                  className="h-12 px-4 bg-surface text-text-primary shadow-none"
                  onClick={() => setLibrary({ multiSelectedPaths: [] })}
                >
                  {t('library.header.deselectAll')}
                </Button>
              )}
              <Button
                className="h-12 px-4 bg-surface text-text-primary shadow-none"
                onClick={() => {
                  setSelectionModeActive(false);
                  if (props.multiSelectedPaths.length > 0) props.onClearSelection();
                }}
              >
                <X size={16} className="mr-2" />
                {t('library.header.cancel')}
              </Button>
            </div>
          </>
        ) : (
          <>
            <div className="min-w-0">
              <Text variant={TextVariants.headline}>{t('library.header.title')}</Text>
              {props.cardBrowseRoot && (
                <div className="mt-1 flex items-center gap-1 text-xs font-semibold text-emerald-400">
                  <MemoryStick size={14} /> Card mode · read-only
                </div>
              )}
              {!props.isAndroid && (
                <div className="flex items-center gap-2">
                  {props.currentFolderPath ? (
                    <Text className="truncate" data-tooltip={props.currentFolderPath}>
                      {activeAlbum?.editingSet
                        ? t('editingSets.viewTitle', { name: activeAlbum.name })
                        : props.currentFolderPath}
                    </Text>
                  ) : (
                    <p className="text-sm invisible select-none pointer-events-none h-5 overflow-hidden"></p>
                  )}
                  <div
                    className={`flex items-center gap-2 overflow-hidden transition-all duration-300 whitespace-nowrap ${
                      isBusyDelayed ? 'max-w-xs opacity-100' : 'max-w-0 opacity-0'
                    }`}
                    onTransitionEnd={(e) => {
                      if (e.propertyName === 'opacity' && !isBusyDelayed) {
                        setIsBusyLoaderMounted(false);
                      }
                    }}
                  >
                    {isBusyLoaderMounted && <Loader2 size={14} className="animate-spin text-text-secondary shrink-0" />}
                    <div
                      className={`flex items-center transition-all duration-300 ease-out overflow-hidden ${
                        isProgressHovered && isBusyDelayed && hasThumbnailWork
                          ? 'max-w-xs opacity-100'
                          : 'max-w-0 opacity-0'
                      }`}
                    >
                      <ThumbnailProgressCount />
                    </div>
                  </div>
                </div>
              )}
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <FileTypeFilterSwitch />
              <DisplayModeSwitch displayMode={libraryDisplayMode} setDisplayMode={setLibraryDisplayMode} t={t} />

              <div className="flex items-center bg-surface p-1 rounded-lg gap-1 border border-border-color/20">
                <SearchInput indexingProgress={props.aiTaggingJob?.progress} isIndexing={!!props.aiTaggingJob} />
                <ViewOptionsDropdown
                  libraryViewMode={props.libraryViewMode}
                  onSelectSize={props.onThumbnailSizeChange}
                  onSelectAspectRatio={props.onThumbnailAspectRatioChange}
                  onLibraryRefresh={props.onLibraryRefresh}
                  setLibraryViewMode={props.setLibraryViewMode}
                  thumbnailSize={props.thumbnailSize}
                  thumbnailAspectRatio={props.thumbnailAspectRatio}
                  thumbnailSizeOptions={THUMBNAIL_SIZE_STEPS}
                  thumbnailAspectRatioOptions={translatedThumbnailAspectRatioOptions}
                  ratingFilterOptions={translatedRatingFilterOptions}
                  rawStatusOptions={translatedRawStatusOptions}
                  editedStatusOptions={translatedEditedStatusOptions}
                  flagStatusOptions={translatedFlagStatusOptions}
                  sortOptions={translatedSortOptions}
                />
                {!props.isAndroid && !props.cardBrowseRoot && (
                  <Button
                    className="h-12 w-12 bg-transparent text-text-primary shadow-none p-0 flex items-center justify-center"
                    onClick={props.onBrowseCard}
                    data-tooltip={t('library.splash.browseCard')}
                  >
                    <MemoryStick className="w-5 h-5" />
                  </Button>
                )}
                {!props.isAndroid && <CameraImportButton compact />}
                <JobsMenu onNavigateToFolder={props.onNavigateToFolder} />
                {props.isAndroid && (
                  <Button
                    className="h-12 w-12 bg-accent text-button-text shadow-none p-0 flex items-center justify-center"
                    onClick={() => setSelectionModeActive(true)}
                    data-tooltip={t('library.tooltips.select')}
                  >
                    <CheckCheck className="w-6 h-6" />
                  </Button>
                )}
                {!props.isAndroid && (
                  <Button
                    className="h-12 w-12 bg-transparent text-text-primary shadow-none p-0 flex items-center justify-center"
                    onClick={props.onNavigateToCommunity}
                    data-tooltip={t('library.tooltips.communityPresets')}
                  >
                    <Users className="w-5 h-5" />
                  </Button>
                )}
                <Button
                  className="h-12 w-12 bg-transparent text-text-primary shadow-none p-0 flex items-center justify-center"
                  onClick={props.onGoHome}
                  data-tooltip={t('library.tooltips.goHome')}
                >
                  <Home className="w-5 h-5" />
                </Button>
              </div>
            </div>
          </>
        )}
      </header>
      {activeAlbum && (!activeAlbum.editingSet || activeAlbum.images.length > 1) && (
        <div className="flex flex-wrap gap-2 px-3 pb-2">
          {!activeAlbum.editingSet && (
            <>
              <Button onClick={() => void addAlbumPhotos('files')}>{t('contextMenus.albums.addFiles')}</Button>
              <Button onClick={() => void addAlbumPhotos('folder')}>{t('contextMenus.albums.addFromFolder')}</Button>
            </>
          )}
          {activeAlbum.images.length > 1 && (
            <Button
              className="bg-surface"
              disabled={!!orderDraft || savingOrder}
              onClick={() => setArrangingAlbumId(activeAlbum.id)}
            >
              {t('albumOrder.arrange')}
            </Button>
          )}
          {canSequenceAlbum && !orderDraft && !savingOrder && (
            <Button
              className="bg-surface"
              onClick={() => {
                const paths = [...new Set(activeAlbum.images)];
                setLibrary({ photoOrderDraft: { kind: 'sequence', originalPaths: paths, paths, placedCount: 0 } });
              }}
            >
              {t('albumOrder.sequence')}
            </Button>
          )}
        </div>
      )}
      {activeAlbum && activeAlbum.id === arrangingAlbumId && (
        <ArrangeAlbumModal
          key={activeAlbum.id}
          album={activeAlbum}
          filenameOrderDirection={
            sortCriteria.key === 'name' && sortCriteria.order === SortDirection.Descending
              ? SortDirection.Descending
              : SortDirection.Ascending
          }
          onClose={() => setArrangingAlbumId(null)}
          requestThumbnails={props.onRequestThumbnails}
        />
      )}
      {(canReorderFiles || previewOrder || savingOrder) && (
        <div className="flex flex-wrap items-center gap-2 px-3 pb-2">
          {previewOrder || savingOrder ? (
            <>
              {sequence ? (
                <>
                  <div className="mr-auto text-sm text-text-secondary">
                    <p>{t('albumOrder.sequenceHint')}</p>
                    <p role="status">
                      {t('albumOrder.sequenceProgress', { placed: sequence.placedCount, total: sequence.paths.length })}
                    </p>
                  </div>
                  <Button className="bg-surface" disabled={savingOrder || !canPlacePhoto} onClick={placeAlbumPhoto}>
                    {t('albumOrder.placeNext', { position: sequence.placedCount + 1 })}
                  </Button>
                  <Button
                    className="bg-surface"
                    disabled={savingOrder || !sequence.placedCount}
                    onClick={undoAlbumPhotoPlacement}
                  >
                    {t('albumOrder.undoPlacement')}
                  </Button>
                </>
              ) : (
                <p className="mr-auto text-sm text-text-secondary">
                  {t(orderDraft?.kind === 'album' ? 'albumOrder.inlineHint' : 'filenameOrder.hint')}
                </p>
              )}
              <Button
                className="bg-surface"
                disabled={savingOrder}
                onClick={() => setLibrary({ photoOrderDraft: null })}
              >
                {t('filenameOrder.cancel')}
              </Button>
              <Button
                disabled={
                  savingOrder ||
                  !previewOrder ||
                  (sequence
                    ? sequence.placedCount === 0
                    : previewOrder.every((path, index) => path === sourceOrder[index]))
                }
                onClick={() => {
                  if (previewOrder) {
                    void props.onSavePhotoOrder(
                      orderDraft?.kind === 'filename' && sortCriteria.order === SortDirection.Descending
                        ? [...previewOrder].reverse()
                        : previewOrder,
                    );
                  }
                }}
              >
                {t(savingOrder ? 'filenameOrder.saving' : 'filenameOrder.save')}
              </Button>
            </>
          ) : (
            <Button
              className="bg-surface"
              onClick={() =>
                setLibrary({ photoOrderDraft: { kind: 'filename', originalPaths: sourceOrder, paths: sourceOrder } })
              }
            >
              {t('filenameOrder.reorder')}
            </Button>
          )}
        </div>
      )}
      <EditingSetBar onOpen={props.onSelectAlbum} />

      {props.imageList.length > 0 ? (
        libraryDisplayMode === LibraryDisplayMode.Cull ? (
          <CullingView {...props} />
        ) : (
          <LibraryGrid
            {...props}
            imageList={displayingImages}
            libraryViewMode={
              sequence || sortCriteria.key === 'album_order' ? LibraryViewMode.Flat : props.libraryViewMode
            }
            libraryDisplayMode={libraryDisplayMode}
            sequencePositions={sequencePositions}
            selectionModeActive={selectionModeActive}
            thumbnailSizeOptions={THUMBNAIL_SIZE_STEPS}
          />
        )
      ) : props.aiTaggingJob || props.aiModelDownloadStatus || props.importState.status === Status.Importing ? (
        <div className="flex-1 flex flex-col items-center justify-center" onContextMenu={props.onEmptyAreaContextMenu}>
          <Loader2 className="h-12 w-12 text-secondary animate-spin mb-4" />
          <Text variant={TextVariants.heading} color={TextColors.secondary}>
            {props.aiModelDownloadStatus
              ? t('library.status.downloading', { status: props.aiModelDownloadStatus })
              : props.aiTaggingJob
                ? t('library.status.indexing', {
                    current: props.aiTaggingJob.progress.current,
                    total: props.aiTaggingJob.progress.total,
                  })
                : props.importState.status === Status.Importing &&
                    props.importState?.progress?.total &&
                    props.importState.progress.total > 0
                  ? t('library.status.importing', {
                      current: props.importState.progress?.current,
                      total: props.importState.progress?.total,
                    })
                  : t('library.status.processing')}
          </Text>
          <Text className="mt-2">{t('library.status.moment')}</Text>
        </div>
      ) : props.isLoading ? (
        <div className="flex-1" onContextMenu={props.onEmptyAreaContextMenu} />
      ) : !props.hasUnfilteredImages && activeAlbum ? (
        <div className="flex-1 flex flex-col items-center justify-center px-4 text-center">
          <Text variant={TextVariants.heading} color={TextColors.secondary}>
            {t(activeAlbum.editingSet ? 'editingSets.emptySet' : 'contextMenus.albums.empty')}
          </Text>
          {activeAlbum.editingSet && <Text className="mt-2">{t('editingSets.emptySetHelp')}</Text>}
        </div>
      ) : !props.hasUnfilteredImages && props.libraryViewMode === LibraryViewMode.Flat && props.currentFolderPath ? (
        <div className="flex-1 flex flex-col items-center justify-center text-center">
          <Folder className="h-12 w-12 mb-4 text-text-secondary" />
          <Text variant={TextVariants.heading} color={TextColors.secondary}>
            No photos directly in this folder
          </Text>
          <Text className="mt-2 mb-4 max-w-md">Its subfolders may contain photos.</Text>
          <Button
            className="rounded-md px-4 h-11 flex items-center justify-center"
            onClick={async () => {
              props.setLibraryViewMode(LibraryViewMode.Recursive);
              if (props.appSettings) {
                await props.onSettingsChange({ ...props.appSettings, libraryViewMode: LibraryViewMode.Recursive });
              }
              await props.onLibraryRefresh();
            }}
          >
            Show photos from subfolders
          </Button>
        </div>
      ) : searchCriteria.tags.length > 0 || searchCriteria.text ? (
        <div
          className="flex-1 flex flex-col items-center justify-center text-text-secondary text-center"
          onContextMenu={props.onEmptyAreaContextMenu}
        >
          <Search className="h-12 w-12 text-secondary mb-4" />
          <Text variant={TextVariants.heading} color={TextColors.secondary}>
            {t('library.search.noResults')}
          </Text>
          <Text className="mt-2 max-w-sm">
            {t('library.search.noResultsDesc')}
            {!props.appSettings?.enableAiTagging && t('library.search.noResultsAiHint')}
          </Text>
        </div>
      ) : (
        <div className="flex-1 flex flex-col items-center justify-center" onContextMenu={props.onEmptyAreaContextMenu}>
          {hasUnfilteredImages ? (
            <SlidersHorizontal className="h-12 w-12 mb-4 text-text-secondary" />
          ) : (
            <Images className="h-12 w-12 mb-4 text-text-secondary" />
          )}
          <Text>
            {hasUnfilteredImages
              ? t('library.filters.noMatch')
              : isAlbumOpen
                ? t('library.grid.emptyAlbum')
                : t('library.grid.emptyFolder')}
          </Text>
        </div>
      )}
      {props.isAndroid && (
        <Button
          className="absolute bottom-18 right-8 h-12 w-12 bg-accent text-button-text shadow-lg p-0 flex items-center justify-center z-50 border border-border-color/50"
          onClick={(e) => {
            e.stopPropagation();
            props.onImportClick();
          }}
          data-tooltip={t('library.tooltips.importImages')}
        >
          <FolderInput className="w-6 h-6" />
        </Button>
      )}
    </div>
  );
}
