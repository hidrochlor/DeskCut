import { mediaUrl } from '@shared/media/mediaUrl';
import type { WaveformData } from '@shared/types/media';

export interface Peaks {
  peaksPerSecond: number;
  /** Levels 0..255. */
  data: Uint8Array;
}

/**
 * Loads waveform files written by the media preparer, once per file.
 * Failures resolve to null (the clip just shows without a waveform).
 */
export class WaveformCache {
  private readonly loaded = new Map<string, Promise<Peaks | null>>();

  constructor(private readonly load: (url: string) => Promise<unknown> = fetchJson) {}

  get(path: string): Promise<Peaks | null> {
    let entry = this.loaded.get(path);
    if (!entry) {
      entry = this.load(mediaUrl(path))
        .then((json) => decode(json))
        .catch(() => null);
      this.loaded.set(path, entry);
    }
    return entry;
  }
}

async function fetchJson(url: string): Promise<unknown> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
}

export function decode(json: unknown): Peaks | null {
  const w = json as Partial<WaveformData> | null;
  if (!w || w.version !== 1 || typeof w.data !== 'string' || !w.peaksPerSecond) return null;
  const bin = atob(w.data);
  const data = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) data[i] = bin.charCodeAt(i);
  return { peaksPerSecond: w.peaksPerSecond, data };
}

/** Largest canvas drawn per clip; wider clips are stretched (still looks right at that density). */
const MAX_CANVAS_PX = 4096;

/** Draws the part of the waveform between inSec and outSec, mirrored around the middle. */
export function drawPeaks(
  canvas: HTMLCanvasElement,
  peaks: Peaks,
  inSec: number,
  outSec: number,
  cssWidth: number,
): void {
  const width = Math.max(1, Math.min(MAX_CANVAS_PX, Math.round(cssWidth)));
  const height = canvas.clientHeight || 24;
  canvas.width = width;
  canvas.height = height;
  const g = canvas.getContext('2d');
  if (!g) return;
  g.clearRect(0, 0, width, height);
  g.fillStyle = getComputedStyle(canvas).color || '#fff';
  const span = outSec - inSec;
  const mid = height / 2;
  for (let x = 0; x < width; x += 1) {
    const from = Math.floor((inSec + (x / width) * span) * peaks.peaksPerSecond);
    const to = Math.max(from + 1, Math.floor((inSec + ((x + 1) / width) * span) * peaks.peaksPerSecond));
    let peak = 0;
    for (let i = from; i < to && i < peaks.data.length; i += 1) peak = Math.max(peak, peaks.data[i] ?? 0);
    const half = Math.max(0.5, (peak / 255) * mid);
    g.fillRect(x, mid - half, 1, half * 2);
  }
}
