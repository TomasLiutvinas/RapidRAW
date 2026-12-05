import type { Album, AlbumItem } from '../components/ui/AppProperties';

export function findAlbum(items: AlbumItem[], id: string | null): Album | undefined {
  if (id === null) return;
  for (const item of items) {
    if (item.type === 'album' && item.id === id) return item;
    if (item.type === 'group') {
      const found = findAlbum(item.children, id);
      if (found) return found;
    }
  }
}

export function applyAlbumOrder(images: string[], orderedPaths: string[]): string[] {
  const current = new Set(images);
  const reordered = [...new Set(orderedPaths)].filter((path) => current.has(path));
  const moving = new Set(reordered);
  let index = 0;
  return [...current].map((path) => (moving.has(path) ? reordered[index++] : path));
}

export function getFinishedAlbumOptions(items: AlbumItem[], prefix = ''): { label: string; value: string }[] {
  return items.flatMap((item) => {
    const label = prefix + item.name;
    if (item.type === 'group') return getFinishedAlbumOptions(item.children, label + ' / ');
    return item.editingSet ? [] : [{ label, value: item.id }];
  });
}
