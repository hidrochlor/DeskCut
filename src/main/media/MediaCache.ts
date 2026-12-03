import { createHash } from 'node:crypto';
import { existsSync, mkdirSync } from 'node:fs';
import { join, resolve, sep } from 'node:path';

/**
 * Where generated files live: one folder per source file, named by its fingerprint.
 * Re-importing the same unchanged file reuses what was already made.
 *   <cache>/<fingerprint>/thumb.jpg · proxy.mp4 · waveform.json
 */
export class MediaCache {
  readonly root: string;

  constructor(root: string) {
    this.root = resolve(root);
    mkdirSync(this.root, { recursive: true });
  }

  static fingerprint(path: string, sizeBytes: number, modifiedMs: number): string {
    return createHash('sha1')
      .update(`${path}|${sizeBytes}|${Math.round(modifiedMs)}`)
      .digest('hex')
      .slice(0, 20);
  }

  folderFor(fingerprint: string): string {
    const folder = join(this.root, fingerprint);
    mkdirSync(folder, { recursive: true });
    return folder;
  }

  thumbnailPath(fingerprint: string): string {
    return join(this.folderFor(fingerprint), 'thumb.jpg');
  }

  proxyPath(fingerprint: string): string {
    return join(this.folderFor(fingerprint), 'proxy.mp4');
  }

  /** Full-size JPG of a photo the preview can't show (HEIC/HEIF). */
  photoPath(fingerprint: string): string {
    return join(this.folderFor(fingerprint), 'photo.jpg');
  }

  waveformPath(fingerprint: string): string {
    return join(this.folderFor(fingerprint), 'waveform.json');
  }

  /** Path of a finished file, or null. Unfinished files are written under a temporary name. */
  existing(path: string): string | null {
    return existsSync(path) ? path : null;
  }

  contains(path: string): boolean {
    const full = resolve(path);
    return full === this.root || full.startsWith(this.root + sep);
  }
}
