import { createId } from '../id';
import {
  clipDuration,
  clipEnd,
  defaultClipLength,
  findClip,
  findRow,
  MIN_CLIP_SEC,
  overlaps,
  rowKindFor,
  sourceLength,
  transformOf,
} from '../timeline/timeline';
import type { TextKind } from '../style/brandKit';
import { cleanKeys, keysOfPart, type ClipKey } from '../motion/keyframes';
import { cleanMask, shiftMask, type ClipMask } from '../motion/mask';
import { createRow } from '../project/createProject';
import { nextRowName } from './rowCommands';
import { insertRowNextTo, landingRow, neighbourRows } from '../timeline/placement';
import type { Clip, ClipLook, ClipTransform, CropEdges, Version } from '../types/project';
import {
  assertUnlocked,
  CommandError,
  mapClip,
  mapRow,
  mediaById,
  type Command,
  type CommandContext,
} from './Command';

/**
 * Puts a clip of `duration` at `start` on `rowId`, or, if that spot is taken, on the row the
 * placement rules pick (the nearest free row above for pictures, below for sound; a new row
 * next to the target if none is free). The time never changes and nothing is overwritten.
 */
function placeClip(
  version: Version,
  rowId: string,
  clip: Clip,
  newRowId: string,
  ignoreId?: string,
): Version {
  const duration = clipDuration(clip);
  let landing = landingRow(version, rowId, clip.startSec, duration, ignoreId);
  let next = version;
  if (!landing) {
    const target = findRow(version, rowId)!;
    const made = insertRowNextTo(version, target.id, nextRowName(version, target.kind), newRowId);
    next = made.version;
    landing = made.row;
  }
  return mapRow(next, landing.id, (r) => ({ ...r, clips: [...r.clips, clip] }));
}

/**
 * Puts a media file on a row at a time. If the spot is taken, the clip keeps its time and lands
 * on the row above instead (made if needed), so it shows in front: nothing is overwritten.
 */
export class AddClip implements Command {
  readonly label = 'Add clip';
  /** Id of the clip this command creates (known before apply, so the UI can select it). */
  readonly clipId: string;
  /** Id for a new row, if the clip has to land on one. */
  private readonly spareRowId = createId('row');

  constructor(
    private readonly rowId: string,
    private readonly mediaId: string,
    private readonly startSec: number,
    clipId?: string,
  ) {
    this.clipId = clipId ?? createId('clip');
  }

  apply(version: Version, context: CommandContext): Version {
    const media = mediaById(context, this.mediaId);
    if (!media) throw new CommandError('That file is not in this project.');
    const row = findRow(version, this.rowId);
    if (!row) throw new CommandError('That row no longer exists.');
    assertUnlocked(row);
    if (row.kind !== rowKindFor(media.kind)) {
      throw new CommandError(
        media.kind === 'audio' ? 'Sound files go on a sound row.' : 'Videos and images go on a video row.',
      );
    }
    const length = defaultClipLength(media);
    const clip: Clip = {
      id: this.clipId,
      mediaId: media.id,
      startSec: Math.max(0, this.startSec),
      inSec: 0,
      outSec: length,
    };
    return placeClip(version, row.id, clip, this.spareRowId);
  }
}

/**
 * Moves a clip in time and/or to another row of the same kind. If the spot is taken it keeps
 * its time and lands on the row above (pictures) or below (sound), made if needed.
 */
export class MoveClip implements Command {
  readonly label = 'Move clip';
  private readonly spareRowId = createId('row');

  constructor(
    private readonly clipId: string,
    private readonly toRowId: string,
    private readonly startSec: number,
  ) {}

  apply(version: Version): Version {
    const found = findClip(version, this.clipId);
    if (!found) throw new CommandError('That clip no longer exists.');
    const target = findRow(version, this.toRowId);
    if (!target) throw new CommandError('That row no longer exists.');
    assertUnlocked(found.row);
    assertUnlocked(target);
    if (target.kind !== found.row.kind)
      throw new CommandError(`Clips can't move between ${found.row.kind} and ${target.kind} rows.`);

    const moved: Clip = { ...found.clip, startSec: Math.max(0, this.startSec) };
    const without = mapRow(version, found.row.id, (r) => ({
      ...r,
      clips: r.clips.filter((c) => c.id !== this.clipId),
    }));
    return placeClip(without, target.id, moved, this.spareRowId);
  }
}

/**
 * Bring to front / Send back: moves a picture clip one row up or down at the same time.
 * Up: the nearest row above that is free there, or a new row directly above. Down: the nearest
 * row below that is free there; if there is none (it is on Main, or Main is taken there) it says
 * so instead of overwriting.
 */
export class ClipToRow implements Command {
  readonly label: string;
  private readonly spareRowId = createId('row');

  constructor(
    private readonly clipId: string,
    private readonly direction: 'front' | 'back',
  ) {
    this.label = direction === 'front' ? 'Bring to front' : 'Send back';
  }

  apply(version: Version): Version {
    const found = findClip(version, this.clipId);
    if (!found) throw new CommandError('That clip no longer exists.');
    const { row, clip } = found;
    assertUnlocked(row);
    if (row.kind === 'sound') throw new CommandError('Sound rows all play together: none is in front.');
    const duration = clipDuration(clip);
    const candidates = neighbourRows(version, row.id, this.direction === 'front' ? 'up' : 'down');
    const free = candidates.find((r) => !r.locked && !overlaps(r, clip.startSec, duration));
    const without = mapRow(version, row.id, (r) => ({
      ...r,
      clips: r.clips.filter((c) => c.id !== clip.id),
    }));
    if (free) return mapRow(without, free.id, (r) => ({ ...r, clips: [...r.clips, clip] }));
    if (this.direction === 'back') {
      if (candidates.length === 0) throw new CommandError(`It is already on the bottom row.`);
      throw new CommandError(
        `${candidates[0]!.name} already has a clip there. Move that one first, or this one in time.`,
      );
    }
    const made = insertRowNextTo(without, row.id, nextRowName(version, row.kind), this.spareRowId);
    return mapRow(made.version, made.row.id, (r) => ({ ...r, clips: [...r.clips, clip] }));
  }
}

/**
 * Changes where a clip begins or ends. Trimming the start keeps the picture in place
 * (the clip's start moves together with its in-point). Limited by the source length
 * and by neighbouring clips.
 */
export class TrimClip implements Command {
  readonly label = 'Trim clip';

  constructor(
    private readonly clipId: string,
    private readonly edge: 'start' | 'end',
    /** New timeline time for that edge. */
    private readonly timeSec: number,
  ) {}

  apply(version: Version, context: CommandContext): Version {
    const found = findClip(version, this.clipId);
    if (!found) throw new CommandError('That clip no longer exists.');
    const { clip, row } = found;
    const media = mediaById(context, clip.mediaId);
    const maxOut = sourceLength(media);
    const others = row.clips.filter((c) => c.id !== clip.id);

    return mapClip(version, clip.id, (c) => {
      if (this.edge === 'start') {
        const prevEnd = Math.max(0, ...others.filter((o) => o.startSec < c.startSec).map(clipEnd));
        const earliest = Math.max(prevEnd, c.startSec - c.inSec);
        const latest = clipEnd(c) - MIN_CLIP_SEC;
        const start = clamp(this.timeSec, earliest, latest);
        const delta = start - c.startSec;
        return {
          ...c,
          startSec: start,
          inSec: c.inSec + delta,
          ...keysOfPart(c.keys, delta, clipDuration(c)),
          ...shiftMask(c.mask, delta),
        };
      }
      const nextStart = Math.min(
        Number.POSITIVE_INFINITY,
        ...others.filter((o) => o.startSec >= clipEnd(c) - 1e-6).map((o) => o.startSec),
      );
      const end = clamp(
        this.timeSec,
        c.startSec + MIN_CLIP_SEC,
        Math.min(nextStart, c.startSec + (maxOut - c.inSec)),
      );
      return { ...c, outSec: c.inSec + (end - c.startSec), ...keysOfPart(c.keys, 0, end - c.startSec) };
    });
  }
}

/** Cuts clips in two at a time. Clips the time doesn't fall inside are left alone. */
export class SplitClips implements Command {
  readonly label = 'Split clip';

  constructor(
    private readonly clipIds: readonly string[],
    private readonly atSec: number,
  ) {}

  apply(version: Version): Version {
    let next = version;
    let split = 0;
    for (const id of this.clipIds) {
      const found = findClip(next, id);
      if (!found) continue;
      const { clip, row } = found;
      if (this.atSec <= clip.startSec + MIN_CLIP_SEC || this.atSec >= clipEnd(clip) - MIN_CLIP_SEC) continue;
      assertUnlocked(row);
      const cutIn = clip.inSec + (this.atSec - clip.startSec);
      const at = this.atSec - clip.startSec;
      const left: Clip = { ...clip, outSec: cutIn, ...keysOfPart(clip.keys, 0, at) };
      const right: Clip = {
        ...clip,
        id: createId('clip'),
        startSec: this.atSec,
        inSec: cutIn,
        ...keysOfPart(clip.keys, at, clipDuration(clip)),
        ...shiftMask(clip.mask, at),
      };
      next = mapRow(next, row.id, (r) => ({
        ...r,
        clips: r.clips.flatMap((c) => (c.id === clip.id ? [left, right] : [c])),
      }));
      split += 1;
    }
    if (split === 0) throw new CommandError('Nothing to split here: put the playhead inside a clip.');
    return next;
  }
}

export class DeleteClips implements Command {
  readonly label: string;

  constructor(private readonly clipIds: readonly string[]) {
    this.label = clipIds.length > 1 ? `Delete ${clipIds.length} clips` : 'Delete clip';
  }

  apply(version: Version): Version {
    const ids = new Set(this.clipIds);
    for (const row of version.rows) if (row.clips.some((c) => ids.has(c.id))) assertUnlocked(row);
    let removed = 0;
    const rows = version.rows.map((r) => {
      const clips = r.clips.filter((c) => !ids.has(c.id));
      removed += r.clips.length - clips.length;
      return clips.length === r.clips.length ? r : { ...r, clips };
    });
    if (removed === 0) throw new CommandError('Nothing selected to delete.');
    return { ...version, rows };
  }
}

export class SetClipTransform implements Command {
  readonly label = 'Move picture';

  constructor(
    private readonly clipId: string,
    private readonly transform: ClipTransform,
  ) {}

  apply(version: Version): Version {
    const t = this.transform;
    const safe: ClipTransform = {
      x: clamp(t.x, -0.5, 1.5),
      y: clamp(t.y, -0.5, 1.5),
      scale: clamp(t.scale, 0.05, 4),
    };
    return mapClip(version, this.clipId, (c) => ({ ...c, transform: safe }));
  }
}

export class SetClipVolume implements Command {
  readonly label = 'Change volume';

  constructor(
    private readonly clipId: string,
    private readonly volume: number,
  ) {}

  apply(version: Version): Version {
    return mapClip(version, this.clipId, (c) => ({ ...c, volume: clamp(this.volume, 0, 2) }));
  }
}

export interface SoundPatch {
  fadeInSec?: number;
  fadeOutSec?: number;
  duck?: boolean;
  denoise?: boolean;
}

/** Fades, "lower it when someone talks" and noise clean-up for a clip's sound (P8). */
export class SetClipSound implements Command {
  readonly label: string;

  constructor(
    private readonly clipId: string,
    private readonly patch: SoundPatch,
  ) {
    this.label =
      patch.duck !== undefined
        ? patch.duck
          ? 'Lower music when someone talks'
          : 'Stop lowering music'
        : patch.denoise !== undefined
          ? 'Clean up noise'
          : 'Change fades';
  }

  apply(version: Version): Version {
    return mapClip(version, this.clipId, (c, row) => {
      if (row.kind === 'text') throw new CommandError('Text has no sound.');
      const next: Clip = { ...c };
      const fade = (key: 'fadeInSec' | 'fadeOutSec', v: number | undefined): void => {
        if (v === undefined) return;
        const sec = clamp(v, 0, 10);
        if (sec > 0) next[key] = Math.round(sec * 100) / 100;
        else delete next[key];
      };
      fade('fadeInSec', this.patch.fadeInSec);
      fade('fadeOutSec', this.patch.fadeOutSec);
      for (const key of ['duck', 'denoise'] as const) {
        const v = this.patch[key];
        if (v === undefined) continue;
        if (v) next[key] = true;
        else delete next[key];
      }
      return next;
    });
  }
}

/**
 * Replaces a clip's keyframes (P9). Keys are cleaned (sorted, inside the clip, clamped);
 * an empty list removes them. Pictures and text only.
 */
export class SetClipKeys implements Command {
  readonly label: string;

  constructor(
    private readonly clipId: string,
    private readonly keys: readonly ClipKey[],
    label = 'Change keyframes',
  ) {
    this.label = label;
  }

  apply(version: Version): Version {
    return mapClip(version, this.clipId, (c, row) => {
      if (row.kind === 'sound') throw new CommandError('Sound clips have no keyframes.');
      const keys = cleanKeys(this.keys, clipDuration(c));
      const next: Clip = { ...c };
      if (keys.length > 0) next.keys = keys;
      else delete next.keys;
      return next;
    });
  }
}

/**
 * Copies a clip onto a new row of the same kind, with the same timing and everything else
 * (look, keyframes, mask). The row goes right above the clip's own row, or above another row
 * (`aboveRowId`), e.g. above a text row so the copy covers part of the text (P9).
 */
export class DuplicateClip implements Command {
  readonly label = 'Copy to a new row';
  readonly clipId: string;
  readonly rowId: string;

  constructor(
    private readonly sourceId: string,
    private readonly aboveRowId?: string,
    clipId?: string,
  ) {
    this.clipId = clipId ?? createId('clip');
    this.rowId = createId('row');
  }

  apply(version: Version): Version {
    const found = findClip(version, this.sourceId);
    if (!found) throw new CommandError('That clip no longer exists.');
    if (findClip(version, this.clipId)) throw new CommandError(`A clip "${this.clipId}" already exists.`);
    const { clip, row } = found;
    const above = this.aboveRowId ?? row.id;
    const index = version.rows.findIndex((r) => r.id === above);
    if (index < 0) throw new CommandError('That row no longer exists.');
    // A copy isn't part of the recipe that made the original (a recipe run tags its own copies).
    const copy: Clip = { ...clip, id: this.clipId };
    delete copy.recipe;
    const newRow = {
      ...createRow(row.kind, nextRowName(version, row.kind)),
      id: this.rowId,
      clips: [copy],
    };
    const rows = [...version.rows];
    rows.splice(index, 0, newRow);
    return { ...version, rows };
  }
}

/** Sets or removes (null) a clip's mask (P9). The mask is cleaned first. Pictures and text only. */
export class SetClipMask implements Command {
  readonly label: string;

  constructor(
    private readonly clipId: string,
    private readonly mask: ClipMask | null,
    label?: string,
  ) {
    this.label = label ?? (mask ? 'Change mask' : 'Remove mask');
  }

  apply(version: Version): Version {
    return mapClip(version, this.clipId, (c, row) => {
      if (row.kind === 'sound') throw new CommandError('Sound clips have no picture to mask.');
      if (c.transform?.band)
        throw new CommandError('Pictures in a vertical layout strip can’t have a mask yet.');
      const mask = this.mask ? cleanMask(this.mask) : null;
      const next: Clip = { ...c };
      if (mask) next.mask = mask;
      else delete next.mask;
      return next;
    });
  }
}

/** Rounded corners, see-through and colour fix for a picture (P8). Values outside range are clamped. */
export class SetClipLook implements Command {
  readonly label = 'Change look';

  constructor(
    private readonly clipId: string,
    private readonly patch: ClipLook,
  ) {}

  apply(version: Version): Version {
    return mapClip(version, this.clipId, (c, row) => {
      if (row.kind !== 'video') throw new CommandError('Only pictures have a look.');
      const merged = cleanLook({ ...c.look, ...this.patch });
      const next: Clip = { ...c };
      if (merged) next.look = merged;
      else delete next.look;
      return next;
    });
  }
}

/** Drops values that are the default, clamps the rest; undefined when nothing is left. */
export function cleanLook(look: ClipLook | undefined): ClipLook | undefined {
  if (!look) return undefined;
  const out: ClipLook = {};
  const put = (key: keyof ClipLook, lo: number, hi: number, def: number): void => {
    const v = look[key];
    if (typeof v !== 'number' || !Number.isFinite(v)) return;
    const c = Math.round(clamp(v, lo, hi) * 1000) / 1000;
    if (Math.abs(c - def) > 1e-6) out[key] = c;
  };
  put('radius', 0, 0.5, 0);
  put('opacity', 0, 1, 1);
  put('brightness', 0.5, 1.5, 1);
  put('contrast', 0.5, 1.5, 1);
  put('saturation', 0, 2, 1);
  put('warmth', -1, 1, 0);
  return Object.keys(out).length ? out : undefined;
}

/** Trims the edges off a picture (fractions of its size; at least 10% stays in each direction). */
export class SetClipCrop implements Command {
  readonly label = 'Crop edges';

  constructor(
    private readonly clipId: string,
    private readonly crop: Partial<CropEdges> | null,
  ) {}

  apply(version: Version): Version {
    return mapClip(version, this.clipId, (c, row) => {
      if (row.kind !== 'video') throw new CommandError('Only pictures can be cropped.');
      const t = transformOf(c);
      if (t.band) throw new CommandError('Pictures in a vertical layout are cropped by their strip.');
      const { crop: old, ...rest } = t;
      if (this.crop === null) return { ...c, transform: rest };
      const e = { left: 0, right: 0, top: 0, bottom: 0, ...old, ...this.crop };
      for (const k of ['left', 'right', 'top', 'bottom'] as const) e[k] = clamp(e[k], 0, 0.45);
      if (e.left + e.right > 0.9) e.right = 0.9 - e.left;
      if (e.top + e.bottom > 0.9) e.bottom = 0.9 - e.top;
      const any = e.left + e.right + e.top + e.bottom > 1e-4;
      return { ...c, transform: any ? { ...rest, crop: e } : rest };
    });
  }
}

/** True if the clip could sit at `start` on `row` without overlapping (used for drag previews). */
export function fitsAt(
  version: Version,
  rowId: string,
  start: number,
  duration: number,
  ignoreId?: string,
): boolean {
  const row = findRow(version, rowId);
  return Boolean(row) && !overlaps(row!, start, duration, ignoreId);
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/**
 * Removes a stretch of time from every row (the "cut the slow parts" edit). Clips are cut at
 * both ends of the stretch; with `ripple` everything after it moves left to close the gap.
 * Locked rows that have anything at or after the cut stop it, since closing the gap would
 * move the other rows out of step with them.
 */
export class RippleDelete implements Command {
  readonly label: string;

  constructor(
    private readonly from: number,
    private readonly to: number,
    private readonly ripple = true,
    label = 'Remove a stretch',
  ) {
    this.label = label;
  }

  apply(version: Version): Version {
    const from = Math.max(0, Math.min(this.from, this.to));
    const to = Math.max(this.from, this.to);
    if (to - from < MIN_CLIP_SEC) throw new CommandError('The stretch to remove is too short.');
    const gap = this.ripple ? to - from : 0;

    for (const row of version.rows) {
      if (!row.locked) continue;
      const affected = row.clips.some((c) =>
        this.ripple ? clipEnd(c) > from + 1e-6 : clipEnd(c) > from && c.startSec < to,
      );
      if (affected) {
        throw new CommandError(
          `"${row.name}" is locked. Unlock it first, or the cut would move the other rows out of step with it.`,
        );
      }
    }

    let changed = false;
    const rows = version.rows.map((row) => {
      if (row.locked) return row;
      const clips: Clip[] = [];
      for (const c of row.clips) {
        const s = c.startSec;
        const e = clipEnd(c);
        if (e <= from + 1e-6) {
          clips.push(c);
          continue;
        }
        changed = true;
        if (s >= to - 1e-6) {
          clips.push(gap > 0 ? { ...c, startSec: s - gap } : c);
          continue;
        }
        const left =
          s < from ? { ...c, outSec: c.inSec + (from - s), ...keysOfPart(c.keys, 0, from - s) } : null;
        const right =
          e > to
            ? {
                ...c,
                id: left ? createId('clip') : c.id,
                startSec: to - gap,
                inSec: c.inSec + (to - s),
                ...keysOfPart(c.keys, to - s, e - s),
                ...shiftMask(c.mask, to - s),
              }
            : null;
        if (left && clipDuration(left) >= MIN_CLIP_SEC) clips.push(left);
        if (right && clipDuration(right) >= MIN_CLIP_SEC) clips.push(right);
      }
      return clips.length === row.clips.length && clips.every((c, i) => c === row.clips[i])
        ? row
        : { ...row, clips };
    });
    if (!changed) throw new CommandError('Nothing on the timeline in that stretch.');
    return { ...version, rows };
  }
}

/** Default length of a new text clip. */
export const DEFAULT_TEXT_SEC = 3;

/** Adds a text clip (title, caption or callout) on a text row. */
export class AddText implements Command {
  readonly label = 'Add text';
  readonly clipId: string;
  private readonly spareRowId = createId('row');

  constructor(
    private readonly rowId: string,
    private readonly text: string,
    private readonly kind: TextKind,
    private readonly startSec: number,
    private readonly lengthSec = DEFAULT_TEXT_SEC,
    clipId?: string,
  ) {
    this.clipId = clipId ?? createId('clip');
  }

  apply(version: Version): Version {
    const row = findRow(version, this.rowId);
    if (!row) throw new CommandError('That row no longer exists.');
    assertUnlocked(row);
    if (row.kind !== 'text') throw new CommandError('Text goes on a text row.');
    const text = this.text.trim().slice(0, 300);
    if (!text) throw new CommandError('The text is empty.');
    const length = Math.max(MIN_CLIP_SEC, this.lengthSec);
    const clip: Clip = {
      id: this.clipId,
      text,
      textKind: this.kind,
      startSec: Math.max(0, this.startSec),
      inSec: 0,
      outSec: length,
    };
    // Another text already there: this one goes on a text row above, so both show.
    return placeClip(version, row.id, clip, this.spareRowId);
  }
}

/** Changes the words or the kind of a text clip. */
export class SetClipText implements Command {
  readonly label = 'Edit text';

  constructor(
    private readonly clipId: string,
    private readonly patch: { text?: string; kind?: TextKind },
  ) {}

  apply(version: Version): Version {
    return mapClip(version, this.clipId, (clip) => {
      if (clip.text === undefined) throw new CommandError('That clip is not text.');
      const text = this.patch.text !== undefined ? this.patch.text.slice(0, 300) : clip.text;
      if (!text.trim()) throw new CommandError('The text is empty. Delete the clip instead.');
      return { ...clip, text, textKind: this.patch.kind ?? clip.textKind ?? 'title' };
    });
  }
}
