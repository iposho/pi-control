/** Имя файла или папки без пути: «home/posho/bin/» → «bin/». */
export function entryName(path: string): string {
  const trimmed = path.endsWith('/') ? path.slice(0, -1) : path;
  return trimmed.slice(trimmed.lastIndexOf('/') + 1) + (path.endsWith('/') ? '/' : '');
}

/** Папка уровнем выше: «home/posho/bin/» → «home/posho/»; у корня — пустая строка. */
export function parentDir(dir: string): string {
  const trimmed = dir.replace(/\/+$/, '');
  const slash = trimmed.lastIndexOf('/');
  return slash === -1 ? '' : trimmed.slice(0, slash + 1);
}
