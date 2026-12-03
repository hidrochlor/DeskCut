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

/** One short line about a file: "4:55 · 1920×1080 · 60 fps", "3:12 · audio", "2400×1080". */
export function describeMedia(item: MediaItem): string {
  const info = item.info;
  if (item.kind === 'image') return info?.width && info.height ? `${info.width}×${info.height}` : 'image';
  const parts: string[] = [];
  if (item.durationSec) parts.push(formatTime(item.durationSec));
  if (item.kind === 'audio') parts.push('audio');
  else {
    if (info?.width && info.height) parts.push(`${info.width}×${info.height}`);
    if (info?.fps) parts.push(`${formatFps(info.fps)} fps`);
  }
  return parts.join(' · ');
}

/** 60 → "60", 29.97 → "29.97", 23.976 → "23.98". */
export function formatFps(fps: number): string {
  const whole = Math.round(fps);
  return Math.abs(fps - whole) < 0.01 ? String(whole) : String(Math.round(fps * 100) / 100);
}

/** "C:\Users\me\Videos\Recordings" → "Videos › Recordings" */
export function shortFolder(path: string): string {
  const parts = path.split(/[\\/]/).filter(Boolean);
  return parts.slice(-2).join(' › ') || path;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "just now", "12 min ago", "today", "yesterday", "3 days ago", "last week", "Nov 14". */
export function relativeDay(iso: string, now: Date = new Date()): string {
  const then = new Date(iso);
  if (Number.isNaN(then.getTime())) return '';
  const minutes = Math.round((now.getTime() - then.getTime()) / 60000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes} min ago`;
  const startOfDay = (d: Date): number => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const days = Math.round((startOfDay(now) - startOfDay(then)) / 86_400_000);
  if (days <= 0) return 'today';
  if (days === 1) return 'yesterday';
  if (days < 7) return `${days} days ago`;
  if (days < 14) return 'last week';
  const label = `${MONTHS[then.getMonth()]} ${then.getDate()}`;
  return then.getFullYear() === now.getFullYear() ? label : `${label}, ${then.getFullYear()}`;
}
