import { createRow } from '../project/createProject';
import type { Clip, MediaItem, Row, RowKind, Version } from '../types/project';
import { pictureBox } from './geometry';
import { clipEnd, overlaps, transformOf, versionDuration } from './timeline';

/**
 * Where clips go on the timeline, and which picture is in front (see ARCHITECTURE.md, "Timeline
 * placement rules"). One rule: a higher row is in front, only where clips overlap in time.
 * The bottom video row is Main, the story.
 */

export interface Span {
  from: number;
  to: number;
}

/** Main: the bottom video row. Everything added from Media lands at its end. */
export function mainRow(version: Version): Row | null {
  for (let i = version.rows.length - 1; i >= 0; i -= 1) {
    const row = version.rows[i]!;
    if (row.kind === 'video') return row;
  }
  return null;
}

/** Where a new clip goes when nothing says where: the end of Main (videos, images) or of the first free sound row. */
export function defaultRowFor(version: Version, kind: RowKind): Row | null {
  if (kind === 'video') {
    const main = mainRow(version);
    if (main && !main.locked) return main;
    // Main is locked: the lowest unlocked video row instead.
    return [...version.rows].reverse().find((r) => r.kind === 'video' && !r.locked) ?? null;
  }
  return version.rows.find((r) => r.kind === kind && !r.locked) ?? null;
}

/**
 * The row a clip lands on when dropped on `rowId` at `start`: that row if the spot is free.
 * If it is taken, the nearest unlocked row of the same kind in the right direction that is free
 * there: above for pictures (so it shows in front), below for sound (sound rows all play
 * together, and new ones go at the bottom). Null means no row fits: make a new one.
 */
export function landingRow(
  version: Version,
  rowId: string,
  start: number,
  duration: number,
  ignoreId?: string,
): Row | null {
  const index = version.rows.findIndex((r) => r.id === rowId);
  const target = version.rows[index];
  if (!target) return null;
  if (!overlaps(target, start, duration, ignoreId)) return target;
  const step = target.kind === 'sound' ? 1 : -1;
  for (let i = index + step; i >= 0 && i < version.rows.length; i += step) {
    const row = version.rows[i]!;
    if (row.kind !== target.kind) continue;
    if (row.locked) continue;
    if (!overlaps(row, start, duration, ignoreId)) return row;
  }
  return null;
}

/**
 * Adds an empty row next to `beside`: directly above it for pictures, directly below for sound.
 * Returns the new version and row.
 */
export function insertRowNextTo(
  version: Version,
  besideId: string,
  name: string,
  rowId?: string,
): { version: Version; row: Row } {
  const index = version.rows.findIndex((r) => r.id === besideId);
  const beside = version.rows[index];
  if (!beside) throw new Error('No such row.');
  const row: Row = { ...createRow(beside.kind, name), ...(rowId ? { id: rowId } : {}) };
  const rows = [...version.rows];
  rows.splice(beside.kind === 'sound' ? index + 1 : index, 0, row);
  return { version: { ...version, rows }, row };
}

/** The rows of the same kind above (pictures: in front) or below, nearest first. */
export function neighbourRows(version: Version, rowId: string, direction: 'up' | 'down'): Row[] {
  const index = version.rows.findIndex((r) => r.id === rowId);
  const row = version.rows[index];
  if (!row) return [];
  const out: Row[] = [];
  const step = direction === 'up' ? -1 : 1;
  for (let i = index + step; i >= 0 && i < version.rows.length; i += step) {
    if (version.rows[i]!.kind === row.kind) out.push(version.rows[i]!);
  }
  return out;
}

/**
 * True if this clip hides everything under it while it shows: it fills the whole frame and
 * nothing about it lets the rows below show through (no see-through, mask, strip, crop gap or
 * movement). Clips with keyframes may move, so they never count as covering.
 */
export function coversFrame(clip: Clip, media: MediaItem | undefined, version: Version): boolean {
  const t = transformOf(clip);
  if (t.band || clip.mask || (clip.keys && clip.keys.length > 0)) return false;
  if (clip.look?.opacity !== undefined && clip.look.opacity < 1) return false;
  if (clip.look?.radius) return false;
  const box = pictureBox(media, version.aspect, t);
  const e = 1e-3;
  return box.left <= e && box.top <= e && box.left + box.width >= 1 - e && box.top + box.height >= 1 - e;
}

/**
 * The parts of a picture clip hidden behind clips on visible video rows above it, in timeline
 * seconds, merged and sorted. Shown hatched on the timeline.
 */
export function hiddenSpans(
  version: Version,
  media: readonly MediaItem[],
  rowId: string,
  clip: Clip,
): Span[] {
  const index = version.rows.findIndex((r) => r.id === rowId);
  if (index < 0 || version.rows[index]!.kind !== 'video') return [];
  const byId = new Map(media.map((m) => [m.id, m]));
  const from = clip.startSec;
  const to = clipEnd(clip);
  const spans: Span[] = [];
  for (let i = 0; i < index; i += 1) {
    const row = version.rows[i]!;
    if (row.kind !== 'video' || row.hidden) continue;
    for (const c of row.clips) {
      const a = Math.max(from, c.startSec);
      const b = Math.min(to, clipEnd(c));
      if (b - a < 1e-6) continue;
      if (!coversFrame(c, c.mediaId ? byId.get(c.mediaId) : undefined, version)) continue;
      spans.push({ from: a, to: b });
    }
  }
  return merge(spans);
}

/**
 * Stretches with no picture at all (every visible video row is empty there), from 0 to the end
 * of the version. They play as black, so the timeline marks them on Main.
 */
export function blackSpans(version: Version): Span[] {
  const end = versionDuration(version);
  if (end <= 0) return [];
  const filled = merge(
    version.rows
      .filter((r) => r.kind === 'video' && !r.hidden)
      .flatMap((r) => r.clips.map((c) => ({ from: c.startSec, to: clipEnd(c) }))),
  );
  const gaps: Span[] = [];
  let at = 0;
  for (const s of filled) {
    if (s.from - at > 1e-3) gaps.push({ from: at, to: s.from });
    at = Math.max(at, s.to);
  }
  if (end - at > 1e-3) gaps.push({ from: at, to: end });
  return gaps;
}

function merge(spans: Span[]): Span[] {
  const sorted = [...spans].sort((a, b) => a.from - b.from);
  const out: Span[] = [];
  for (const s of sorted) {
    const last = out[out.length - 1];
    if (last && s.from <= last.to + 1e-6) last.to = Math.max(last.to, s.to);
    else out.push({ ...s });
  }
  return out;
}
