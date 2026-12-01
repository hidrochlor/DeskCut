/** Unique ids for projects, rows, clips. Works in Electron main, renderer and tests. */
export function createId(prefix = ''): string {
  const raw = globalThis.crypto.randomUUID();
  return prefix ? `${prefix}_${raw}` : raw;
}
