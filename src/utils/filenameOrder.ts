const nameCollator = new Intl.Collator(undefined, { numeric: true });

export function getPhotoFilename(path: string): string {
  return path.split(/[\\/]/).pop() || path;
}

export function comparePhotoFilenames(a: string, b: string): number {
  return nameCollator.compare(a, b) || a.localeCompare(b);
}

export function getOrderFolder(path: string): string {
  const slash = path.lastIndexOf('/');
  return path.slice(0, (slash === -1 ? path.lastIndexOf('\\') : slash) + 1);
}

export interface PhotoOrderDrag {
  path: string;
  moving: Set<string>;
  positions: Map<string, number>;
}

export function getPhotoDropSide(drag: PhotoOrderDrag | null, targetPath: string): 'before' | 'after' | undefined {
  if (!drag || drag.moving.has(targetPath)) return;
  const from = drag.positions.get(drag.path);
  const to = drag.positions.get(targetPath);
  if (from === undefined || to === undefined) return;
  return from < to ? 'after' : 'before';
}

export function movePhotosInOrder(
  paths: string[],
  selectedPaths: string[],
  draggedPath: string,
  targetPath: string,
): string[] {
  const from = paths.indexOf(draggedPath);
  const to = paths.indexOf(targetPath);
  if (from === -1 || to === -1 || from === to) return paths;

  const moving = new Set(selectedPaths.includes(draggedPath) ? selectedPaths : [draggedPath]);
  if (moving.has(targetPath)) return paths;

  const block = paths.filter((path) => moving.has(path));
  const remaining = paths.filter((path) => !moving.has(path));
  const insertAt = remaining.indexOf(targetPath) + (from < to ? 1 : 0);
  return [...remaining.slice(0, insertAt), ...block, ...remaining.slice(insertAt)];
}

export function remapOrderedPhotoPath(path: string, renames: Record<string, string>): string {
  const index = path.lastIndexOf('?vc=');
  const base = index === -1 ? path : path.slice(0, index);
  return renames[base] ? renames[base] + (index === -1 ? '' : path.slice(index)) : path;
}
