import { existsSync, mkdirSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { TEXT_KEY } from '@shared/style/textImage';

const PNG = [0x89, 0x50, 0x4e, 0x47];
const MAX_BYTES = 20_000_000;

/** Drawn text clips (PNG), one file per look, shared by export and the AI's still frames. */
export class TextCache {
  constructor(private readonly dir: string) {}

  path(key: string): string | null {
    if (!TEXT_KEY.test(key)) return null;
    const file = join(this.dir, `${key}.png`);
    return existsSync(file) ? file : null;
  }

  store(key: string, png: Uint8Array): string {
    if (!TEXT_KEY.test(key)) throw new Error('Bad text picture name.');
    if (png.length > MAX_BYTES || !PNG.every((b, i) => png[i] === b)) throw new Error('Not a PNG picture.');
    mkdirSync(this.dir, { recursive: true });
    const file = join(this.dir, `${key}.png`);
    if (existsSync(file)) return file;
    const temp = `${file}.tmp`;
    writeFileSync(temp, png);
    renameSync(temp, file);
    return file;
  }
}
