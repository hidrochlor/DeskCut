import { RippleDelete } from '../commands/clipCommands';
import { CommandError, type Command } from '../commands/Command';
import { SetAspect } from '../commands/rowCommands';
import { createId } from '../id';
import { VERTICAL_BANDS, simplifyFocus } from '../timeline/geometry';
import { clipEnd, sortClips, transformOf, versionDuration } from '../timeline/timeline';
import type {
  AspectRatio,
  Clip,
  FocusKey,
  Row,
  Version,
  VersionSource,
  VerticalLayout,
  VerticalSettings,
} from '../types/project';

/** A stretch of the timeline, in seconds. */
export interface Range {
  from: number;
  to: number;
}

export const DEFAULT_VERTICAL: VerticalSettings = { layout: 'camera-top', follow: false, showZones: true };

/** Shortest piece worth keeping when picking moments. */
const MIN_RANGE = 0.2;

/** Next free version name: "Short", "Short 2"… */
export function nextVersionName(versions: readonly Version[], base: string): string {
  const taken = new Set(versions.map((v) => v.name));
  if (!taken.has(base)) return base;
  for (let n = 2; ; n += 1) if (!taken.has(`${base} ${n}`)) return `${base} ${n}`;
}

/**
 * A copy of a version with fresh ids. Each row remembers the row it came from (`from`), and
 * caption rows keep pointing at their (copied) speech row.
 */
export function copyVersion(version: Version, name: string): Version {
  const rowIds = new Map(version.rows.map((r) => [r.id, createId('row')]));
  return {
    ...version,
    id: createId('ver'),
    name,
    rows: version.rows.map((r) => ({
      ...r,
      id: rowIds.get(r.id)!,
      from: r.id,
      clips: r.clips.map((c) => ({ ...c, id: createId('clip') })),
      ...(r.captionsFrom ? { captionsFrom: rowIds.get(r.captionsFrom) ?? r.captionsFrom } : {}),
    })),
    transitions: version.transitions.map((t) => ({
      ...t,
      id: createId('tr'),
      rowId: rowIds.get(t.rowId) ?? t.rowId,
    })),
  };
}

/** Removes everything outside the ranges and closes the gaps (the moments play one after another). */
export function keepRanges(version: Version, ranges: readonly Range[]): Version {
  const keep = mergeRanges(ranges);
  if (keep.length === 0) throw new CommandError('Pick at least one stretch to keep.');
  const end = versionDuration(version);
  const gaps: Range[] = [];
  let at = 0;
  for (const r of keep) {
    if (r.from - at >= MIN_RANGE) gaps.push({ from: at, to: r.from });
    at = Math.max(at, r.to);
  }
  if (end - at >= MIN_RANGE) gaps.push({ from: at, to: end });
  let out = version;
  // Latest first, so earlier times stay where they were.
  for (const g of gaps.reverse()) out = new RippleDelete(g.from, g.to).apply(out);
  return out;
}

export function mergeRanges(ranges: readonly Range[]): Range[] {
  const sorted = ranges
    .map((r) => ({ from: Math.max(0, Math.min(r.from, r.to)), to: Math.max(r.from, r.to) }))
    .filter((r) => r.to - r.from >= MIN_RANGE)
    .sort((a, b) => a.from - b.from);
  const out: Range[] = [];
  for (const r of sorted) {
    const last = out.at(-1);
    if (last && r.from <= last.to + 1e-6) last.to = Math.max(last.to, r.to);
    else out.push({ ...r });
  }
  return out;
}

/** Picture rows the layouts work with: the main picture (lowest) and the camera above it. */
export function layoutRows(version: Version): { main: Row | null; camera: Row | null } {
  const pictures = version.rows.filter((r) => r.kind === 'video' && r.clips.some((c) => c.mediaId));
  const main = pictures.at(-1) ?? null;
  const camera = pictures.length > 1 ? pictures.at(-2)! : null;
  return { main, camera };
}

/**
 * Puts the main picture and the camera in their strips for a layout; the camera row is
 * hidden with "No camera". Where each strip looks (x, y, focus) is kept.
 */
export function applyVerticalLayout(version: Version, layout: VerticalLayout): Version {
  const { main, camera } = layoutRows(version);
  const bands = VERTICAL_BANDS[layout];
  const place = (row: Row, band: { top: number; height: number }): Row => ({
    ...row,
    clips: row.clips.map((c) => {
      const t = transformOf(c);
      const keep = t.band ? { x: t.x, y: t.y, scale: t.scale } : { x: 0.5, y: 0.5, scale: 1 };
      return { ...c, transform: { ...keep, band, ...(t.focus ? { focus: t.focus } : {}) } };
    }),
  });
  return {
    ...version,
    vertical: { ...DEFAULT_VERTICAL, ...version.vertical, layout },
    rows: version.rows.map((r) => {
      if (main && r.id === main.id) return place(r, bands.main);
      if (camera && r.id === camera.id) {
        if (!bands.camera) return { ...r, hidden: true };
        return { ...place(r, bands.camera), hidden: false };
      }
      return r;
    }),
  };
}

/** Back to a normal frame: strips and focus paths are removed. */
function clearBands(version: Version): Version {
  return new SetAspect(version.aspect === '9:16' ? '16:9' : version.aspect).apply({
    ...version,
    aspect: '9:16',
  });
}

/** Where moments sit in the files the main row plays, so they can be found again after edits. */
export function anchorMoments(version: Version, ranges: readonly Range[]): VersionSource['moments'] {
  const { main } = layoutRows(version);
  if (!main) return [];
  const out: VersionSource['moments'] = [];
  for (const r of mergeRanges(ranges)) {
    for (const c of sortClips(main.clips)) {
      if (!c.mediaId) continue;
      const from = Math.max(r.from, c.startSec);
      const to = Math.min(r.to, clipEnd(c));
      if (to - from < MIN_RANGE) continue;
      out.push({
        mediaId: c.mediaId,
        inSec: c.inSec + (from - c.startSec),
        outSec: c.inSec + (to - c.startSec),
      });
    }
  }
  return out;
}

/** Where anchored moments are on a version's timeline now. */
export function rangesFor(version: Version, moments: VersionSource['moments']): Range[] {
  const { main } = layoutRows(version);
  if (!main) return [];
  const out: Range[] = [];
  for (const m of moments) {
    for (const c of sortClips(main.clips)) {
      if (c.mediaId !== m.mediaId) continue;
      const a = Math.max(m.inSec, c.inSec);
      const b = Math.min(m.outSec, c.outSec);
      if (b - a < MIN_RANGE) continue;
      out.push({ from: c.startSec + (a - c.inSec), to: c.startSec + (b - c.inSec) });
    }
  }
  return mergeRanges(out);
}

export interface ShortOptions {
  name: string;
  aspect?: AspectRatio;
  /** Stretches of the source to keep; none = all of it. */
  ranges?: readonly Range[];
  layout?: VerticalLayout;
  now?: string;
}

/** A new version made from `source`: the chosen moments, in the vertical layout. */
export function makeVersion(source: Version, options: ShortOptions): Version {
  const aspect = options.aspect ?? '9:16';
  let v = copyVersion(source, options.name);
  if (options.ranges && options.ranges.length > 0) v = keepRanges(v, options.ranges);
  v = { ...v, aspect };
  const { camera } = layoutRows(v);
  if (aspect === '9:16') v = applyVerticalLayout(v, options.layout ?? (camera ? 'camera-top' : 'no-camera'));
  else v = clearBands(v);
  return {
    ...v,
    source: {
      versionId: source.id,
      moments: options.ranges?.length ? anchorMoments(source, options.ranges) : [],
      at: options.now ?? new Date().toISOString(),
    },
  };
}

/**
 * "Bring in new changes": remakes the rows copied from the source with the source as it is now
 * (same moments, same layout, same focus per file), and keeps rows this version added itself.
 */
export function rebuildFrom(version: Version, source: Version, now?: string): Version {
  if (!version.source) throw new CommandError('This version was not made from another one.');
  const ranges = version.source.moments.length ? rangesFor(source, version.source.moments) : [];
  if (version.source.moments.length && ranges.length === 0)
    throw new CommandError(`The moments this version was made from are no longer in "${source.name}".`);
  let fresh = copyVersion(source, version.name);
  if (ranges.length) fresh = keepRanges(fresh, ranges);
  fresh = { ...fresh, aspect: version.aspect };
  if (version.vertical && version.aspect === '9:16')
    fresh = applyVerticalLayout(fresh, version.vertical.layout);
  else fresh = clearBands(fresh);

  // Keep where each strip looked, per file.
  const focusOf = new Map<string, Clip['transform']>();
  for (const r of version.rows)
    for (const c of r.clips)
      if (c.mediaId && c.transform?.band) focusOf.set(`${r.from}|${c.mediaId}`, c.transform);
  const rows: Row[] = fresh.rows.map((r) => ({
    ...r,
    clips: r.clips.map((c) => {
      const old = c.mediaId ? focusOf.get(`${r.from}|${c.mediaId}`) : undefined;
      if (!old || !c.transform?.band) return c;
      return {
        ...c,
        transform: {
          ...c.transform,
          x: old.x,
          y: old.y,
          scale: old.scale,
          ...(old.focus ? { focus: old.focus } : {}),
        },
      };
    }),
  }));
  // Rows this version added (no `from`) stay, on top as before.
  const own = version.rows.filter((r) => !r.from);
  // Transitions are never dropped: the source's come along, and this version's own stay
  // (moved to the remade row they belonged to). One that no longer sits at a cut just rests.
  const newRowFor = new Map(rows.map((r) => [r.from, r.id]));
  const ownIds = new Set(own.map((r) => r.id));
  const kept = version.transitions.flatMap((t) => {
    if (ownIds.has(t.rowId)) return [t];
    const from = version.rows.find((r) => r.id === t.rowId)?.from;
    const rowId = from ? newRowFor.get(from) : undefined;
    if (!rowId) return [t];
    const twin = fresh.transitions.some((f) => f.rowId === rowId && Math.abs(f.atSec - t.atSec) < 0.05);
    return twin ? [] : [{ ...t, rowId }];
  });
  return {
    ...version,
    rows: [...own, ...rows],
    transitions: [...fresh.transitions, ...kept],
    source: { ...version.source, at: now ?? new Date().toISOString() },
  };
}

/* Commands (one undo step each) */

export class SetVerticalLayout implements Command {
  readonly label = 'Change layout';
  constructor(private readonly layout: VerticalLayout) {}
  apply(version: Version): Version {
    if (version.aspect !== '9:16') throw new CommandError('Layouts are for vertical (9:16) versions.');
    return applyVerticalLayout(version, this.layout);
  }
}

export class SetVerticalOptions implements Command {
  readonly label: string;
  constructor(private readonly patch: Partial<Pick<VerticalSettings, 'follow' | 'showZones'>>) {
    this.label =
      patch.follow !== undefined
        ? patch.follow
          ? 'Follow the action'
          : 'Stop following the action'
        : 'App button zones';
  }
  apply(version: Version): Version {
    return { ...version, vertical: { ...DEFAULT_VERTICAL, ...version.vertical, ...this.patch } };
  }
}

/** Where a strip looks: a fixed point (dragging), or a path over time (follow / the AI). */
export class SetFocus implements Command {
  readonly label = 'Move crop';
  constructor(
    private readonly clipId: string,
    private readonly focus: { x?: number; y?: number; keys?: FocusKey[] | null },
  ) {}
  apply(version: Version): Version {
    let found = false;
    const rows = version.rows.map((r) => {
      if (!r.clips.some((c) => c.id === this.clipId)) return r;
      found = true;
      if (r.locked) throw new CommandError(`"${r.name}" is locked. Unlock it in Layers to edit it.`);
      return {
        ...r,
        clips: r.clips.map((c) => {
          if (c.id !== this.clipId) return c;
          const t = transformOf(c);
          if (!t.band) throw new CommandError('Only pictures in a vertical layout have a crop to move.');
          const keys = this.focus.keys === undefined ? t.focus : this.focus.keys;
          const rest = { x: t.x, y: t.y, scale: t.scale, band: t.band };
          return {
            ...c,
            transform: {
              ...rest,
              ...(this.focus.x !== undefined ? { x: clamp01(this.focus.x) } : {}),
              ...(this.focus.y !== undefined ? { y: clamp01(this.focus.y) } : {}),
              ...(keys && keys.length ? { focus: simplifyFocus(keys) } : {}),
            },
          };
        }),
      };
    });
    if (!found) throw new CommandError('That clip no longer exists.');
    return { ...version, rows };
  }
}

function clamp01(v: number): number {
  return Math.min(1, Math.max(0, v));
}
