import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { TEXT_KEY } from '@shared/style/textImage';
import type { Box } from '@shared/timeline/geometry';

const PNG = [0x89, 0x50, 0x4e, 0x47];
const MAX_BYTES = 20_000_000;

/**
 * Drawn text clips (PNG), one file per look, shared by export and the AI's still frames. Next to
 * each picture, where its text sits (`<key>.box.json`), so the export can turn text about itself.
 */
export class TextCache {
  constructor(private readonly dir: string) {}

  path(key: string): string | null {
    if (!TEXT_KEY.test(key)) return null;
    const file = join(this.dir, `${key}.png`);
    return existsSync(file) ? file : null;
  }

  /** Where the text sits in a stored picture (fractions of the frame), when it was saved. */
  static boxNextTo(pngPath: string): Box | null {
    try {
      return parseBox(JSON.parse(readFileSync(pngPath.replace(/\.png$/, '.box.json'), 'utf8')));
    } catch {
      return null;
    }
  }

  store(key: string, png: Uint8Array, box?: unknown): string {
    if (!TEXT_KEY.test(key)) throw new Error('Bad text picture name.');
    if (png.length > MAX_BYTES || !PNG.every((b, i) => png[i] === b)) throw new Error('Not a PNG picture.');
    mkdirSync(this.dir, { recursive: true });
    const file = join(this.dir, `${key}.png`);
    const where = parseBox(box);
    const boxFile = join(this.dir, `${key}.box.json`);
    if (where && !existsSync(boxFile)) writeFileSync(boxFile, JSON.stringify(where));
    if (existsSync(file)) return file;
    const temp = `${file}.tmp`;
    writeFileSync(temp, png);
    renameSync(temp, file);
    return file;
  }
}

function parseBox(raw: unknown): Box | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const out: Record<string, number> = {};
  for (const k of ['left', 'top', 'width', 'height']) {
    const v = r[k];
    if (typeof v !== 'number' || !Number.isFinite(v) || v < -1 || v > 2) return null;
    out[k] = v;
  }
  return out as unknown as Box;
}
