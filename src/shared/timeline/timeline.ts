import type { Clip, ClipTransform, MediaItem, MediaKind, Row, RowKind, Version } from '../types/project';

/** The smallest clip allowed, in seconds (about two frames at 60 fps). */
export const MIN_CLIP_SEC = 0.05;
/** How long a dropped image shows by default. */
export const DEFAULT_IMAGE_SEC = 5;

export const DEFAULT_TRANSFORM: ClipTransform = { x: 0.5, y: 0.5, scale: 1 };

export function clipDuration(clip: Clip): number {
  return Math.max(0, clip.outSec - clip.inSec);
}

export function clipEnd(clip: Clip): number {
  return clip.startSec + clipDuration(clip);
}

export function transformOf(clip: Clip): ClipTransform {
  return clip.transform ?? DEFAULT_TRANSFORM;
}

/** Length of a version: where its last clip ends. */
export function versionDuration(version: Version): number {
  let end = 0;
  for (const row of version.rows) for (const clip of row.clips) end = Math.max(end, clipEnd(clip));
  return end;
}

/** The row kind a media file belongs on. Video and images are pictures; video clips carry their own sound. */
export function rowKindFor(kind: MediaKind): RowKind {
  return kind === 'audio' ? 'sound' : 'video';
}

export function isPictureRow(row: Row): boolean {
  return row.kind === 'video' || row.kind === 'text';
}

export function findClip(version: Version, clipId: string): { row: Row; clip: Clip } | null {
  for (const row of version.rows) {
    const clip = row.clips.find((c) => c.id === clipId);
    if (clip) return { row, clip };
  }
  return null;
}

export function findRow(version: Version, rowId: string): Row | null {
  return version.rows.find((r) => r.id === rowId) ?? null;
}

/** The clip on a row that covers time t (start inclusive, end exclusive). */
export function clipAt(row: Row, t: number): Clip | null {
  return row.clips.find((c) => t >= c.startSec && t < clipEnd(c)) ?? null;
}

export function sortClips(clips: readonly Clip[]): Clip[] {
  return [...clips].sort((a, b) => a.startSec - b.startSec);
}

/** True if [start, start+duration) overlaps any clip on the row except `ignoreId`. */
export function overlaps(row: Row, start: number, duration: number, ignoreId?: string): boolean {
  const end = start + duration;
  return row.clips.some((c) => c.id !== ignoreId && start < clipEnd(c) - 1e-6 && end > c.startSec + 1e-6);
}

/**
 * Nearest start time to `desired` where a clip of `duration` fits on the row without overlapping.
 * There is always an answer: right after the last clip always fits.
 */
export function nearestFreeStart(row: Row, desired: number, duration: number, ignoreId?: string): number {
  const others = sortClips(row.clips.filter((c) => c.id !== ignoreId));
  const want = Math.max(0, desired);
  if (!overlaps({ ...row, clips: others }, want, duration)) return want;

  // Candidate gaps: before the first clip and after every clip.
  const candidates: number[] = [0, ...others.map(clipEnd)];
  for (const c of others) candidates.push(c.startSec - duration);
  let best = Number.POSITIVE_INFINITY;
  let bestStart = others.length > 0 ? clipEnd(others[others.length - 1]!) : 0;
  for (const start of candidates) {
    if (start < 0) continue;
    if (overlaps({ ...row, clips: others }, start, duration)) continue;
    const distance = Math.abs(start - want);
    if (distance < best) {
      best = distance;
      bestStart = start;
    }
  }
  return bestStart;
}

/** How long a new clip from this media lasts. */
export function defaultClipLength(media: MediaItem): number {
  if (media.kind === 'image') return DEFAULT_IMAGE_SEC;
  return Math.max(MIN_CLIP_SEC, media.durationSec ?? media.info?.durationSec ?? DEFAULT_IMAGE_SEC);
}

/** Longest a clip from this media can be (images: unlimited). */
export function sourceLength(media: MediaItem | undefined): number {
  if (!media || media.kind === 'image') return Number.POSITIVE_INFINITY;
  return media.durationSec ?? media.info?.durationSec ?? Number.POSITIVE_INFINITY;
}

/** Times worth snapping to: clip edges on every row, the playhead, and zero. */
export function snapPoints(
  version: Version,
  playheadSec: number,
  ignoreClipIds: readonly string[] = [],
): number[] {
  const points = new Set<number>([0, playheadSec]);
  for (const row of version.rows) {
    for (const clip of row.clips) {
      if (ignoreClipIds.includes(clip.id)) continue;
      points.add(clip.startSec);
      points.add(clipEnd(clip));
    }
  }
  return [...points];
}

/** Moves `value` to the closest snap point within `threshold`, else returns it unchanged. */
export function snap(value: number, points: readonly number[], threshold: number): number {
  let best = value;
  let distance = threshold;
  for (const p of points) {
    const d = Math.abs(p - value);
    if (d <= distance) {
      distance = d;
      best = p;
    }
  }
  return best;
}
