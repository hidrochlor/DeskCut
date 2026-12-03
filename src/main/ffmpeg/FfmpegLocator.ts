import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';

export interface FfmpegPaths {
  ffmpeg: string;
  ffprobe: string;
}

/**
 * Finds the FFmpeg programs. Order: explicit paths (settings/tests) → vendor/ffmpeg (FFmpeg 7.1 on
 * Windows, fetched by scripts/ensure-binaries.mjs; needed for HEIC photos) → bundled npm packages
 * (FFmpeg 6.1, older ffprobe) → system PATH.
 * Bundled binaries can't run from inside an Electron archive, so "app.asar" is swapped for "app.asar.unpacked".
 */
export class FfmpegLocator {
  constructor(private readonly overrides: Partial<FfmpegPaths> = {}) {}

  locate(): FfmpegPaths {
    return {
      ffmpeg:
        this.overrides.ffmpeg ??
        bundled(() => vendored('ffmpeg')) ??
        bundled(() => loadFfmpegStatic()) ??
        'ffmpeg',
      ffprobe:
        this.overrides.ffprobe ??
        bundled(() => vendored('ffprobe')) ??
        bundled(() => loadFfprobeStatic()) ??
        'ffprobe',
    };
  }
}

const requireFromHere = createRequire(__filename);

/**
 * vendor/ffmpeg at the project root. The built main process runs from out/main, the sources
 * (tests) from src/main/ffmpeg, so look a few folders up.
 */
function vendored(program: 'ffmpeg' | 'ffprobe'): string | null {
  if (process.platform !== 'win32') return null;
  for (const up of [2, 3]) {
    const parts: string[] = Array.from({ length: up }, () => '..');
    const path = join(__dirname, ...parts, 'vendor', 'ffmpeg', `${program}.exe`);
    if (existsSync(path)) return path;
  }
  return null;
}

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
