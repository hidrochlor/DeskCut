import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';

export interface FfmpegPaths {
  ffmpeg: string;
  ffprobe: string;
}

/**
 * Finds the FFmpeg programs. Order: explicit paths (settings/tests) → bundled npm packages → system PATH.
 * Bundled binaries can't run from inside an Electron archive, so "app.asar" is swapped for "app.asar.unpacked".
 */
export class FfmpegLocator {
  constructor(private readonly overrides: Partial<FfmpegPaths> = {}) {}

  locate(): FfmpegPaths {
    return {
      ffmpeg: this.overrides.ffmpeg ?? bundled(() => loadFfmpegStatic()) ?? 'ffmpeg',
      ffprobe: this.overrides.ffprobe ?? bundled(() => loadFfprobeStatic()) ?? 'ffprobe',
    };
  }
}

const requireFromHere = createRequire(__filename);

function loadFfmpegStatic(): string | null {
  const path = requireFromHere('ffmpeg-static') as string | null;
  return typeof path === 'string' ? path : null;
}

function loadFfprobeStatic(): string | null {
  const mod = requireFromHere('ffprobe-static') as { path?: string };
  return typeof mod.path === 'string' ? mod.path : null;
}

function bundled(load: () => string | null): string | null {
  try {
    const raw = load();
    if (!raw) return null;
    const path = raw.replace(/app\.asar([\\/])/, 'app.asar.unpacked$1');
    return existsSync(path) ? path : null;
  } catch {
    return null;
  }
}
