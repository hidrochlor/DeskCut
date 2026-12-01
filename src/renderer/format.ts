import { formatTime } from '@shared/project/resolution';
import type { MediaItem } from '@shared/types/project';

/** 1536 → "1.5 KB" */
export function formatBytes(bytes: number): string {
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value >= 10 || unit === 0 ? Math.round(value) : value.toFixed(1)} ${units[unit]}`;
}

/** One short line about a file: "4:55 · 1080p60", "3:12 · audio", "2400×1080". */
export function describeMedia(item: MediaItem): string {
  const info = item.info;
  if (item.kind === 'image') return info?.width && info.height ? `${info.width}×${info.height}` : 'image';
  const parts: string[] = [];
  if (item.durationSec) parts.push(formatTime(item.durationSec));
  if (item.kind === 'audio') parts.push('audio');
  else if (info?.width && info.height) {
    const lines = Math.min(info.width, info.height);
    parts.push(`${lines}p${info.fps ? Math.round(info.fps) : ''}`);
  }
  return parts.join(' · ');
}

/** "C:\Users\me\Videos\Recordings" → "Videos › Recordings" */
export function shortFolder(path: string): string {
  const parts = path.split(/[\\/]/).filter(Boolean);
  return parts.slice(-2).join(' › ') || path;
}

/** Total length of all video and audio files. */
export function totalFootageSec(items: readonly MediaItem[]): number {
  return items.reduce((sum, m) => sum + (m.kind === 'image' ? 0 : (m.durationSec ?? 0)), 0);
}
