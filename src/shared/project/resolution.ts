import type { AspectRatio, ProjectSettings } from '../types/project';

/** Output size for a version shape, based on the project's long side. 1920×1080 → 1080×1920 for 9:16. */
export function resolutionFor(
  settings: ProjectSettings,
  aspect: AspectRatio,
): { width: number; height: number } {
  const long = Math.max(settings.width, settings.height);
  const short = Math.min(settings.width, settings.height);
  switch (aspect) {
    case '16:9':
      return { width: long, height: short };
    case '9:16':
      return { width: short, height: long };
    case '1:1':
      return { width: short, height: short };
  }
}

/** 75.5 → "1:15", 3725 → "1:02:05" */
export function formatTime(totalSec: number): string {
  const s = Math.max(0, Math.floor(totalSec));
  const hours = Math.floor(s / 3600);
  const minutes = Math.floor((s % 3600) / 60);
  const seconds = String(s % 60).padStart(2, '0');
  return hours > 0 ? `${hours}:${String(minutes).padStart(2, '0')}:${seconds}` : `${minutes}:${seconds}`;
}
