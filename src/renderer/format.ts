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

/** One short line about a file: "4:55 · 1920×1080 · 60 fps" or "3:12 · audio" or "2400×1080 · image". */
export function describeMedia(item: MediaItem): string {
  const parts: string[] = [];
  const info = item.info;
  if (item.kind !== 'image' && item.durationSec) parts.push(formatTime(item.durationSec));
  if (info?.width && info.height) parts.push(`${info.width}×${info.height}`);
  if (item.kind === 'video' && info?.fps) parts.push(`${Math.round(info.fps)} fps`);
  if (item.kind === 'audio') parts.push('audio');
  if (item.kind === 'image') parts.push('image');
  return parts.join(' · ');
}

/** Total length of all video and audio files. */
export function totalFootageSec(items: readonly MediaItem[]): number {
  return items.reduce((sum, m) => sum + (m.kind === 'image' ? 0 : (m.durationSec ?? 0)), 0);
}
