import { create } from 'zustand';
import {
  FilterCriteria,
  ImageFile,
  RawStatus,
  SortCriteria,
  SortDirection,
  Album,
  AlbumItem,
  ColumnWidths,
} from '../types/library';
import { Adjustments, INITIAL_ADJUSTMENTS } from '../utils/adjustments';
import type { PhotoOrderDrag } from '../utils/filenameOrder';

export interface NavHistoryItem {
  type: 'folder' | 'album';
  path: string;
  albumName?: string;
  images?: string[];
}

interface SearchCriteria {
  tags: string[];
  text: string;
  mode: 'AND' | 'OR';
}

type PhotoOrderDraft = { originalPaths: string[]; paths: string[] } & (
  | { kind: 'filename' | 'album' }
  | { kind: 'sequence'; placedCount: number }
);

export interface TargetAlbumFeedback {
  action: 'added' | 'removed';
  albumId: string;
  token: number;
}

const ALBUM_ORDER: SortCriteria = { key: 'album_order', order: SortDirection.Ascending };

const normalizeSortCriteria = (criteria: SortCriteria): SortCriteria =>
  criteria.key === 'manual_order' || criteria.key === ALBUM_ORDER.key
    ? { key: 'name', order: SortDirection.Ascending }
    : criteria;

export function getViewSortCriteria(state: LibraryState): SortCriteria {
  const album = findAlbum(state.albumTree, state.activeAlbumId);
  if (!album) return state.sortCriteria;
  return state.albumSortOverrides[album.id] ?? ALBUM_ORDER;
}

interface LibraryState {
  // Paths & Trees
  rootPaths: string[];
  cardBrowseRoot: string | null;
  currentFolderPath: string | null;
  expandedFolders: Set<string>;
  folderTrees: any[];
  pinnedFolderTrees: any[];

  // Albums
  albumTree: AlbumItem[];
  activeAlbumId: string | null;
  targetAlbumId: string | null;
  targetAlbumFeedback: TargetAlbumFeedback | null;
  expandedAlbumGroups: Set<string>;

  // Images & Selection
  imageList: Array<ImageFile>;
  imageRatings: Record<string, number>;
  exifByPath: Record<string, Record<string, string>>;
  multiSelectedPaths: Array<string>;
  selectionAnchorPath: string | null;
  libraryActivePath: string | null;
  libraryActiveAdjustments: Adjustments;
  photoOrderPending: boolean;
  photoOrderDraft: PhotoOrderDraft | null;
  photoOrderDrag: PhotoOrderDrag | null;

  // Sorting & Filtering
  sortCriteria: SortCriteria;
  albumSortOverrides: Record<string, SortCriteria>;
  filterCriteria: FilterCriteria;
  albumRawStatus: RawStatus;
  searchCriteria: SearchCriteria;

  // UI State specific to the Library View
  isTreeLoading: boolean;
  isViewLoading: boolean;
  libraryScrollTop: number;
  listColumnWidths: ColumnWidths;
  libraryColumnCount: number;
  libraryGridRows: Array<Array<{ path: string; center: number }>>;

  // Navigation History
  navHistory: NavHistoryItem[];
  navIndex: number;

  // Actions
  setLibrary: (updater: Partial<LibraryState> | ((state: LibraryState) => Partial<LibraryState>)) => void;
  clearSelection: () => void;
  setFilterCriteria: (criteria: Partial<FilterCriteria> | ((prev: FilterCriteria) => FilterCriteria)) => void;
  setSearchCriteria: (criteria: Partial<SearchCriteria> | ((prev: SearchCriteria) => SearchCriteria)) => void;
  setSortCriteria: (criteria: Partial<SortCriteria> | ((prev: SortCriteria) => SortCriteria)) => void;
  setViewSortCriteria: (criteria: Partial<SortCriteria> | ((prev: SortCriteria) => SortCriteria)) => void;
  pushNavHistory: (item: NavHistoryItem) => void;
  placeAlbumPhoto: () => void;
  undoAlbumPhotoPlacement: () => void;
}

export const useLibraryStore = create<LibraryState>((set) => ({
  rootPaths: [],
  cardBrowseRoot: null,
  currentFolderPath: null,
  expandedFolders: new Set<string>(),
  folderTrees: [],
  pinnedFolderTrees: [],

  albumTree: [],
  activeAlbumId: null,
  targetAlbumId: null,
  targetAlbumFeedback: null,
  expandedAlbumGroups: new Set<string>(),

  imageList: [],
  imageRatings: {},
  exifByPath: {},
  multiSelectedPaths: [],
  selectionAnchorPath: null,
  libraryActivePath: null,
  libraryActiveAdjustments: INITIAL_ADJUSTMENTS,
  photoOrderPending: false,
  photoOrderDraft: null,
  photoOrderDrag: null,

  sortCriteria: { key: 'name', order: SortDirection.Ascending },
  albumSortOverrides: {},
  filterCriteria: { colors: [], rating: 0, rawStatus: RawStatus.All },
  albumRawStatus: RawStatus.All,
  searchCriteria: { tags: [], text: '', mode: 'OR' },

  isTreeLoading: false,
  isViewLoading: false,
  libraryScrollTop: 0,
  libraryColumnCount: 1,
  libraryGridRows: [],
  listColumnWidths: {
    thumbnail: 4,
    name: 20,
    date: 15,
    rating: 8,
    color: 8,
    shutter: 10,
    aperture: 10,
    iso: 10,
    focal: 15,
  },

  navHistory: [],
  navIndex: -1,

  setLibrary: (updater) => set((state) => (typeof updater === 'function' ? updater(state) : updater)),

  placeAlbumPhoto: () =>
    set((state) => {
      const { photoOrderDraft: draft, photoOrderPending, libraryActivePath: path } = state;
      if (draft?.kind !== 'sequence' || photoOrderPending || !path) return state;
      const index = draft.paths.indexOf(path);
      if (index < draft.placedCount || !state.libraryGridRows.some((row) => row.some((item) => item.path === path))) {
        return state;
      }
      const paths = draft.paths.slice();
      paths.splice(index, 1);
      paths.splice(draft.placedCount, 0, path);
      return { photoOrderDraft: { ...draft, paths, placedCount: draft.placedCount + 1 } };
    }),

  undoAlbumPhotoPlacement: () =>
    set((state) => {
      const { photoOrderDraft: draft, photoOrderPending } = state;
      if (draft?.kind !== 'sequence' || photoOrderPending || draft.placedCount === 0) return state;
      const placed = draft.paths.slice(0, draft.placedCount - 1);
      const placedSet = new Set(placed);
      const paths = [...placed, ...draft.originalPaths.filter((path) => !placedSet.has(path))];
      return { photoOrderDraft: { ...draft, paths, placedCount: placed.length } };
    }),

  clearSelection: () => set({ multiSelectedPaths: [], libraryActivePath: null }),

  setFilterCriteria: (criteria) =>
    set((state) => {
      const filterCriteria =
        typeof criteria === 'function' ? criteria(state.filterCriteria) : { ...state.filterCriteria, ...criteria };
      return {
        filterCriteria,
        albumRawStatus: state.activeAlbumId ? (filterCriteria.rawStatus ?? RawStatus.All) : state.albumRawStatus,
      };
    }),

  setSearchCriteria: (criteria) =>
    set((state) => ({
      searchCriteria:
        typeof criteria === 'function' ? criteria(state.searchCriteria) : { ...state.searchCriteria, ...criteria },
    })),

  setSortCriteria: (criteria) =>
    set((state) => ({
      sortCriteria: normalizeSortCriteria(
        typeof criteria === 'function' ? criteria(state.sortCriteria) : { ...state.sortCriteria, ...criteria },
      ),
    })),

  setViewSortCriteria: (criteria) =>
    set((state) => {
      const album = findAlbum(state.albumTree, state.activeAlbumId);
      const previous = album ? (state.albumSortOverrides[album.id] ?? ALBUM_ORDER) : state.sortCriteria;
      const next = typeof criteria === 'function' ? criteria(previous) : { ...previous, ...criteria };
      return album
        ? { albumSortOverrides: { ...state.albumSortOverrides, [album.id]: next } }
        : { sortCriteria: normalizeSortCriteria(next) };
    }),

  pushNavHistory: (item) =>
    set((state) => {
      const current = state.navHistory[state.navIndex];
      if (current && current.path === item.path && current.type === item.type) return state;

      const newHistory = state.navHistory.slice(0, state.navIndex + 1);
      newHistory.push(item);
      return { navHistory: newHistory, navIndex: newHistory.length - 1 };
    }),
}));

export const findAlbum = (items: Array<AlbumItem>, id: string | null): Album | null => {
  for (const item of items) {
    const found = item.type === 'album' ? (item.id === id ? item : null) : findAlbum(item.children, id);
    if (found) return found;
  }
  return null;
};

export const selectionWith = (path: string) => {
  const { multiSelectedPaths } = useLibraryStore.getState();
  return multiSelectedPaths.includes(path) ? multiSelectedPaths : [path];
};
