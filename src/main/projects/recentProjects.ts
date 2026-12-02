import type { RecentProject } from '@shared/ipc';

export const RECENT_KEPT = 8;

/** Puts a project at the top of the Recent list (replacing its old entry) and trims the list. */
export function addRecent(list: readonly RecentProject[], entry: RecentProject): RecentProject[] {
  const key = normalise(entry.folder);
  return [entry, ...list.filter((r) => normalise(r.folder) !== key)].slice(0, RECENT_KEPT);
}

/** Reads the list from settings, dropping anything malformed (settings files can be hand-edited). */
export function parseRecent(value: unknown): RecentProject[] {
  if (!Array.isArray(value)) return [];
  return value.filter(
    (r): r is RecentProject =>
      typeof r === 'object' &&
      r !== null &&
      typeof (r as RecentProject).folder === 'string' &&
      typeof (r as RecentProject).name === 'string',
  );
}

export function normalise(folder: string): string {
  return folder.replace(/[\\/]+$/, '').toLowerCase();
}
