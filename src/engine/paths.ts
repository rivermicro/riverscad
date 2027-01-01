// Paths in the engine's file system. Used in the worker too, so no Node modules.

/** Resolves `.` and `..`. A relative path keeps any leading `..`. */
export function normalize(file: string): string {
  const absolute = file.startsWith('/');
  const parts: string[] = [];
  for (const part of file.split('/')) {
    if (part === '' || part === '.') continue;
    if (part !== '..') parts.push(part);
    else if (parts.length && parts[parts.length - 1] !== '..') parts.pop();
    else if (!absolute) parts.push(part);
  }
  return (absolute ? '/' : '') + parts.join('/');
}

/**
 * Splits an engine path into the folder it belongs to (0 for the project, then the
 * libraries in order) and the rest. Undefined if it is in neither, or climbs out.
 */
export function locate(file: string): { path: string; folder: number; relative: string } | undefined {
  const path = normalize(file);
  const match = /^\/(?:project|libraries\/(\d+))\/(.+)$/.exec(path);
  if (!match) return undefined;
  return { path, folder: match[1] === undefined ? 0 : Number(match[1]) + 1, relative: match[2] };
}
