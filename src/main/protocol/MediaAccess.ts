import { resolve } from 'node:path';
import type { MediaCache } from '../media/MediaCache';

/** Which local files the UI may load: imported originals and anything in the media cache. Nothing else. */
export class MediaAccess {
  private readonly allowed = new Set<string>();

  constructor(private readonly cache: MediaCache) {}

  allow(path: string): void {
    this.allowed.add(resolve(path));
  }

  isAllowed(path: string): boolean {
    const full = resolve(path);
    return this.allowed.has(full) || this.cache.contains(full);
  }
}
