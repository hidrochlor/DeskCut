import { MAX_CAPTIONS, SetCaptions } from '../commands/captionCommands';
import { SetFocus, SetVerticalLayout } from '../versions/versions';
import {
  AddClip,
  AddText,
  SetClipText,
  DeleteClips,
  MoveClip,
  RippleDelete,
  SetClipTransform,
  SetClipVolume,
  SetClipSound,
  SetClipLook,
  SetClipCrop,
  SplitClips,
  TrimClip,
  SetClipKeys,
  SetClipMask,
  DuplicateClip,
} from '../commands/clipCommands';
import { cleanMask } from '../motion/mask';
import { MAX_KEYS } from '../motion/keyframes';
import { ANIMATED_CHANNELS, EASES, type Ease } from '../motion/MotionSpec';
import { CommandError, type Command, type CommandContext } from '../commands/Command';
import { AddRow, SetAspect, SetRowFlag } from '../commands/rowCommands';
import { AddTransition } from '../commands/transitionCommands';
import { parseMotionSpec } from '../motion/parseMotionSpec';
import { createId } from '../id';
import { defaultRowFor } from '../timeline/placement';
import { SUPPORTED_OPS } from './ops';
import { formatTime } from '../project/resolution';
import { CORNER_TRANSFORM } from '../timeline/geometry';
import {
  clipAt,
  clipDuration,
  DEFAULT_TRANSFORM,
  findClip,
  rowKindFor,
  transformOf,
  versionDuration,
} from '../timeline/timeline';
import type { Project, Row, Version } from '../types/project';
import type { EditOp, ProposedChange, UnsupportedRequest } from '../types/proposals';

/**
 * The edit language AI apps use (P5), checked and turned into ordinary editor commands.
 * Everything here works on plain data, so the app's main process (when the AI proposes)
 * and the UI (when the user applies) agree on what an edit means.
 */

/** Edits people ask for that DeskCut doesn't do yet; reported honestly and logged. */
const NOT_YET: Record<string, string> = {
  add_captions: 'automatic captions from speech',
  auto_captions: 'automatic captions from speech',
  set_speed: 'speed changes',
  speed: 'speed changes',
  add_effect: 'effects',
};

export { SUPPORTED_OPS } from './ops';

/** An edit DeskCut doesn't have (yet). */
export class UnsupportedEdit extends Error {
  override name = 'UnsupportedEdit';
}

/* Reading the AI's JSON (untrusted) */

export interface ReadChanges {
  changes: ProposedChange[];
  unsupported: UnsupportedRequest[];
  /** Changes that can't be read at all, with the reason. */
  invalid: UnsupportedRequest[];
  /** Things DeskCut adjusted or ignored in a change that still works (e.g. a motion value out of range). */
  notes: UnsupportedRequest[];
}

/** Turns the AI's `changes` argument into checked data. Never throws. */
export function readChanges(raw: unknown): ReadChanges {
  const out: ReadChanges = { changes: [], unsupported: [], invalid: [], notes: [] };
  if (!Array.isArray(raw)) {
    out.invalid.push({ title: 'changes', reason: '"changes" must be a list.' });
    return out;
  }
  raw.slice(0, 50).forEach((item, i) => {
    const c = (item ?? {}) as Record<string, unknown>;
    const title =
      typeof c['title'] === 'string' && c['title'].trim()
        ? c['title'].trim().slice(0, 120)
        : `Change ${i + 1}`;
    const opsRaw = Array.isArray(c['ops']) ? c['ops'] : [];
    if (opsRaw.length === 0) {
      out.invalid.push({ title, reason: 'Each change needs a list of "ops".' });
      return;
    }
    const ops: EditOp[] = [];
    for (const o of opsRaw) {
      try {
        ops.push(readOp(o, (reason) => out.notes.push({ title, reason })));
      } catch (error) {
        if (error instanceof UnsupportedEdit) out.unsupported.push({ title, reason: error.message });
        else out.invalid.push({ title, reason: error instanceof Error ? error.message : String(error) });
        return;
      }
    }
    out.changes.push({
      id: createId('chg'),
      title,
      ...(typeof c['detail'] === 'string' && c['detail'].trim()
        ? { detail: c['detail'].trim().slice(0, 120) }
        : {}),
      ...(typeof c['requested'] === 'string' && c['requested'].trim()
        ? { requested: c['requested'].trim().slice(0, 120) }
        : {}),
      ops,
    });
  });
  return out;
}

function readOp(raw: unknown, note: (reason: string) => void = () => undefined): EditOp {
  const o = (raw ?? {}) as Record<string, unknown>;
  const op = typeof o['op'] === 'string' ? o['op'] : '';
  const n = (key: string, required = true): number | undefined => {
    const v = o[key];
    if (typeof v === 'number' && Number.isFinite(v)) return v;
    if (required) throw new Error(`"${op}" needs a number "${key}".`);
    return undefined;
  };
  const s = (key: string, required = true): string | undefined => {
    const v = o[key];
    if (typeof v === 'string' && v.trim()) return v.trim();
    if (required) throw new Error(`"${op}" needs "${key}".`);
    return undefined;
  };
  /** An id for a clip this edit makes, so later edits can refer to it (letters, digits, _ and -). */
  const newId = (): string | undefined => {
    const v = o['id'];
    if (v === undefined) return undefined;
    if (typeof v !== 'string' || !/^[A-Za-z0-9_-]{3,60}$/.test(v))
      throw new Error(`"${op}": "id" must be 3–60 letters, digits, _ or -.`);
    return v;
  };
  const with_ = <T extends object>(base: T, extra: Record<string, unknown>): T => {
    for (const [k, v] of Object.entries(extra)) if (v !== undefined) (base as Record<string, unknown>)[k] = v;
    return base;
  };
  switch (op) {
    case 'delete_range':
      return with_(
        { op, from: n('from')!, to: n('to')! },
        { ripple: typeof o['ripple'] === 'boolean' ? o['ripple'] : undefined },
      );
    case 'split':
      return with_(
        { op, at: n('at')! },
        {
          rows: Array.isArray(o['rows'])
            ? o['rows'].filter((r): r is string => typeof r === 'string')
            : undefined,
        },
      );
    case 'trim_clip':
      return with_({ op, clip: s('clip')! }, { start: n('start', false), end: n('end', false) });
    case 'move_clip':
      return with_({ op, clip: s('clip')!, start: n('start')! }, { row: s('row', false) });
    case 'delete_clip':
      return { op, clip: s('clip')! };
    case 'set_clip': {
      const layout = s('layout', false);
      if (layout && !['full', 'corner', 'side_by_side'].includes(layout))
        throw new Error('"layout" must be "full", "corner" or "side_by_side".');
      return with_(
        { op, clip: s('clip')! },
        { layout, x: n('x', false), y: n('y', false), scale: n('scale', false), volume: n('volume', false) },
      );
    }
    case 'add_clip':
      return with_({ op, file: s('file')!, start: n('start')! }, { row: s('row', false), id: newId() });
    case 'duplicate_clip':
      return with_({ op, clip: s('clip')! }, { above: s('above', false), id: newId() });
    case 'add_row': {
      const kind = s('kind')!;
      if (kind !== 'video' && kind !== 'sound' && kind !== 'text')
        throw new Error('"kind" must be video, sound or text.');
      return with_({ op, kind }, { name: s('name', false) });
    }
    case 'set_row':
      if (typeof o['hidden'] !== 'boolean') throw new Error('"set_row" needs "hidden": true or false.');
      return { op, row: s('row')!, hidden: o['hidden'] };
    case 'set_shape': {
      const shape = s('shape')!;
      if (shape !== '16:9' && shape !== '9:16' && shape !== '1:1')
        throw new Error('"shape" must be 16:9, 9:16 or 1:1.');
      return { op, shape };
    }
    case 'add_text': {
      const kind = s('kind', false);
      if (kind && kind !== 'title' && kind !== 'caption' && kind !== 'callout')
        throw new Error('"kind" must be title, caption or callout.');
      return with_(
        { op, text: s('text')!.slice(0, 300), start: n('start')! },
        { length: n('length', false), kind, row: s('row', false), id: newId() },
      );
    }
    case 'keep':
      return { op, from: n('from')!, to: n('to')! };
    case 'set_layout': {
      const layout = s('layout')!;
      if (layout !== 'camera-top' && layout !== 'no-camera' && layout !== 'split')
        throw new Error('"layout" must be camera-top, no-camera or split.');
      return { op, layout };
    }
    case 'set_sound': {
      const b = (key: string): boolean | undefined => {
        const v = o[key];
        if (v === undefined) return undefined;
        if (typeof v !== 'boolean') throw new Error(`"${key}" must be true or false.`);
        return v;
      };
      const volume = n('volume', false);
      if (volume !== undefined && (volume < 0 || volume > 2)) throw new Error('"volume" must be 0..2.');
      const out = with_(
        { op, clip: s('clip')! },
        {
          volume,
          fadeIn: n('fadeIn', false),
          fadeOut: n('fadeOut', false),
          duck: b('duck'),
          denoise: b('denoise'),
        },
      );
      if (Object.keys(out).length <= 2)
        throw new Error('"set_sound" needs volume, fadeIn, fadeOut, duck or denoise.');
      return out;
    }
    case 'set_look': {
      const record = (key: string, allowed: readonly string[]): Record<string, number> | undefined => {
        const v = o[key];
        if (v === undefined) return undefined;
        if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error(`"${key}" must be an object.`);
        const out: Record<string, number> = {};
        for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
          if (!allowed.includes(k)) throw new Error(`"${key}" has no "${k}". It has: ${allowed.join(', ')}.`);
          if (typeof x !== 'number' || !Number.isFinite(x))
            throw new Error(`"${key}.${k}" must be a number.`);
          out[k] = x;
        }
        return out;
      };
      const look = record('look', ['radius', 'opacity', 'brightness', 'contrast', 'saturation', 'warmth']);
      const crop = record('crop', ['left', 'right', 'top', 'bottom']);
      if (!look && !crop) throw new Error('"set_look" needs "look" and/or "crop".');
      return with_({ op, clip: s('clip')! }, { look, crop });
    }
    case 'set_keyframes': {
      const raw = o['frames'];
      if (!Array.isArray(raw)) throw new Error('"set_keyframes" needs a list "frames" ([] removes them).');
      if (raw.length > MAX_KEYS) throw new Error(`"set_keyframes" takes at most ${MAX_KEYS} frames.`);
      const frames = raw.map((item, i) => {
        const f = (item ?? {}) as Record<string, unknown>;
        if (typeof f['at'] !== 'number' || !Number.isFinite(f['at']))
          throw new Error(`Frame ${i + 1} needs a number "at" (timeline seconds).`);
        const frame: Extract<EditOp, { op: 'set_keyframes' }>['frames'][number] = { at: f['at'] };
        for (const ch of ANIMATED_CHANNELS) {
          const v = f[ch];
          if (v === undefined) continue;
          if (typeof v !== 'number' || !Number.isFinite(v))
            throw new Error(`Frame ${i + 1}: "${ch}" must be a number.`);
          frame[ch as 'x' | 'y' | 'scale' | 'opacity'] = v;
        }
        for (const key of Object.keys(f))
          if (!['at', 'ease', ...ANIMATED_CHANNELS].includes(key))
            note(
              `Frame ${i + 1}: "${key}" can't be keyframed yet (only ${ANIMATED_CHANNELS.join(', ')}); it was left out.`,
            );
        if (f['ease'] !== undefined) {
          if (!EASES.includes(f['ease'] as Ease))
            throw new Error(`Frame ${i + 1}: "ease" must be one of ${EASES.join(', ')}.`);
          frame.ease = f['ease'] as Ease;
        }
        if (Object.keys(frame).filter((k) => k !== 'at' && k !== 'ease').length === 0)
          throw new Error(`Frame ${i + 1} sets nothing (give x, y, scale or opacity).`);
        return frame;
      });
      return { op, clip: s('clip')!, frames };
    }
    case 'set_mask': {
      const raw = o['mask'];
      if (raw === null) return { op, clip: s('clip')!, mask: null };
      if (!raw || typeof raw !== 'object' || Array.isArray(raw))
        throw new Error('"set_mask" needs "mask": an object, or null to remove it.');
      const m = raw as Record<string, unknown>;
      if (m['kind'] !== 'edge' && m['kind'] !== 'rect')
        throw new Error('"mask.kind" must be "edge" or "rect".');
      const framesRaw = m['frames'];
      if (framesRaw !== undefined && (!Array.isArray(framesRaw) || framesRaw.length > 64))
        throw new Error('"mask.frames" must be a list (at most 64).');
      // Read through the same cleaner the app uses, with timeline times kept for now.
      const keyed = (framesRaw as unknown[] | undefined)?.map((f, i) => {
        const r = (f ?? {}) as Record<string, unknown>;
        if (typeof r['time'] !== 'number' || !Number.isFinite(r['time']))
          throw new Error(`Mask frame ${i + 1} needs a number "time" (timeline seconds).`);
        return { ...r, t: r['time'] };
      });
      const clean = cleanMask({ ...m, keys: keyed }, note);
      if (!clean) throw new Error('"mask" is not a mask.');
      const { keys, ...rest } = clean;
      return {
        op,
        clip: s('clip')!,
        mask: { ...rest, ...(keys ? { frames: keys.map(({ t, ...k }) => ({ ...k, time: t })) } : {}) },
      };
    }
    case 'set_focus': {
      const raw = o['keys'];
      if (raw !== undefined && (!Array.isArray(raw) || raw.length > 200))
        throw new Error('"keys" must be a list of {at, x} (at most 200).');
      const keys = (raw as unknown[] | undefined)?.map((k) => {
        const q = (k ?? {}) as Record<string, unknown>;
        const at = Number(q['at']);
        const x = Number(q['x']);
        if (!Number.isFinite(at) || !Number.isFinite(x) || x < 0 || x > 1)
          throw new Error('Each key needs "at" (seconds) and "x" (0..1).');
        return { at, x };
      });
      const x = n('x', false);
      if (x !== undefined && (x < 0 || x > 1)) throw new Error('"x" must be 0..1.');
      if (x === undefined && !keys) throw new Error('"set_focus" needs "x" or "keys".');
      return with_({ op, clip: s('clip')! }, { x, keys });
    }
    case 'add_transition': {
      const type = s('type', false);
      let motion;
      if (o['motion'] !== undefined) {
        const parsed = parseMotionSpec(o['motion']);
        for (const issue of parsed.issues) note(issue);
        if (!parsed.spec)
          throw new Error(`The motion can't be used: ${parsed.issues.join(' ') || 'it is empty.'}`);
        motion = parsed.spec;
      } else if (!type) {
        throw new Error('"add_transition" needs a "type" (a built-in name) or a "motion" you made.');
      }
      return with_(
        { op, row: s('row')!, at: n('at')! },
        { type: motion ? undefined : type, motion, duration: n('duration', false) },
      );
    }
    case 'set_captions': {
      const list = o['phrases'];
      if (!Array.isArray(list) || list.length > MAX_CAPTIONS)
        throw new Error('"phrases" must be a list of caption lines.');
      const phrases = list.map((p: unknown) => {
        const q = (p ?? {}) as Record<string, unknown>;
        const start = Number(q['start']);
        const end = Number(q['end']);
        if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start || typeof q['text'] !== 'string')
          throw new Error('Each caption line needs start, end and text.');
        return { start, end, text: q['text'].slice(0, 300) };
      });
      return { op, from: s('from')!, phrases };
    }
    case 'set_text': {
      const kind = s('kind', false);
      if (kind && kind !== 'title' && kind !== 'caption' && kind !== 'callout')
        throw new Error('"kind" must be title, caption or callout.');
      return with_({ op, clip: s('clip')! }, { text: s('text', false)?.slice(0, 300), kind });
    }
    default:
      if (NOT_YET[op]) throw new UnsupportedEdit(`DeskCut can't do ${NOT_YET[op]} yet.`);
      throw new UnsupportedEdit(
        `DeskCut has no edit called "${op}". Edits it has: ${SUPPORTED_OPS.join(', ')}.`,
      );
  }
}

/* Turning edits into commands */

function rowRef(version: Version, ref: string): Row {
  const lower = ref.toLowerCase();
  const row = version.rows.find((r) => r.id === ref || r.name.toLowerCase() === lower);
  if (!row)
    throw new CommandError(`No row "${ref}". Rows: ${version.rows.map((r) => `"${r.name}"`).join(', ')}.`);
  return row;
}

function clipRef(version: Version, id: string): ReturnType<typeof findClip> & object {
  const found = findClip(version, id);
  if (!found) throw new CommandError(`No clip "${id}" (clip ids come from get_timeline).`);
  return found;
}

function fileRef(project: Project, ref: string): string {
  const lower = ref.toLowerCase();
  const item = project.media.find((m) => m.id === ref || (m.name ?? '').toLowerCase() === lower);
  if (!item) throw new CommandError(`No imported file "${ref}".`);
  return item.id;
}

/** The commands for one edit, checked against the version as it is at that moment. */
export function opToCommands(project: Project, version: Version, op: EditOp): Command[] {
  const freshId = (id: string | undefined): void => {
    if (id && findClip(version, id))
      throw new CommandError(`A clip "${id}" already exists; pick another "id".`);
  };
  const length = versionDuration(version);
  const inside = (t: number, label: string): void => {
    if (t < 0 || t > length + 1e-6)
      throw new CommandError(`${label} ${t.toFixed(2)} s is outside the video (0–${length.toFixed(2)} s).`);
  };
  switch (op.op) {
    case 'delete_range':
      inside(op.from, 'Start');
      inside(op.to, 'End');
      if (op.to <= op.from) throw new CommandError('"to" must come after "from".');
      return [new RippleDelete(op.from, op.to, op.ripple ?? true)];
    case 'split': {
      inside(op.at, 'Split point');
      const rows = op.rows?.length
        ? op.rows.map((r) => rowRef(version, r))
        : version.rows.filter((r) => !r.locked);
      const ids = rows.map((r) => clipAt(r, op.at)?.id).filter((id): id is string => Boolean(id));
      if (ids.length === 0) throw new CommandError(`Nothing to split at ${formatTime(op.at)}.`);
      return [new SplitClips(ids, op.at)];
    }
    case 'trim_clip': {
      clipRef(version, op.clip);
      const commands: Command[] = [];
      if (op.start !== undefined) commands.push(new TrimClip(op.clip, 'start', op.start));
      if (op.end !== undefined) commands.push(new TrimClip(op.clip, 'end', op.end));
      if (commands.length === 0) throw new CommandError('"trim_clip" needs "start" and/or "end".');
      return commands;
    }
    case 'move_clip': {
      const found = clipRef(version, op.clip);
      const row = op.row ? rowRef(version, op.row) : found.row;
      return [new MoveClip(op.clip, row.id, Math.max(0, op.start))];
    }
    case 'delete_clip':
      clipRef(version, op.clip);
      return [new DeleteClips([op.clip])];
    case 'set_clip': {
      const found = clipRef(version, op.clip);
      const commands: Command[] = [];
      const t = transformOf(found.clip);
      const preset =
        op.layout === 'full'
          ? DEFAULT_TRANSFORM
          : op.layout === 'corner'
            ? CORNER_TRANSFORM
            : op.layout === 'side_by_side'
              ? { x: 0.75, y: 0.5, scale: 0.5 }
              : t;
      const next = { x: op.x ?? preset.x, y: op.y ?? preset.y, scale: op.scale ?? preset.scale };
      if (op.layout || op.x !== undefined || op.y !== undefined || op.scale !== undefined) {
        if (found.row.kind !== 'video') throw new CommandError('Position and size only apply to video rows.');
        if (t.band)
          throw new CommandError(
            'This picture is in a vertical layout: use set_layout for the layout and set_focus to aim its crop.',
          );
        commands.push(new SetClipTransform(op.clip, next));
      }
      if (op.volume !== undefined) commands.push(new SetClipVolume(op.clip, op.volume));
      if (commands.length === 0) throw new CommandError('"set_clip" needs a layout, x, y, scale or volume.');
      return commands;
    }
    case 'add_clip': {
      const mediaId = fileRef(project, op.file);
      const item = project.media.find((m) => m.id === mediaId)!;
      // No row given: Main (the bottom video row) for pictures, the first sound row for sound.
      const row = op.row ? rowRef(version, op.row) : defaultRowFor(version, rowKindFor(item.kind));
      if (!row) throw new CommandError(`No unlocked ${rowKindFor(item.kind)} row to put "${item.name}" on.`);
      freshId(op.id);
      return [new AddClip(row.id, mediaId, Math.max(0, op.start), op.id)];
    }
    case 'duplicate_clip': {
      const found = clipRef(version, op.clip);
      freshId(op.id);
      let above: string | undefined;
      if (op.above) above = findClip(version, op.above)?.row.id ?? rowRef(version, op.above).id;
      if (
        above &&
        version.rows.find((r) => r.id === above)?.kind !== found.row.kind &&
        found.row.kind === 'sound'
      )
        throw new CommandError('A sound copy can only go among sound rows.');
      return [new DuplicateClip(op.clip, above, op.id)];
    }
    case 'add_row':
      return [new AddRow(op.kind, op.name)];
    case 'set_row':
      return [new SetRowFlag(rowRef(version, op.row).id, 'hidden', op.hidden)];
    case 'set_shape':
      return [new SetAspect(op.shape)];
    case 'add_text': {
      inside(op.start, 'Start');
      const kind = op.kind ?? 'title';
      freshId(op.id);
      const text = (rowId: string): AddText => new AddText(rowId, op.text, kind, op.start, op.length, op.id);
      if (op.row) return [text(rowRef(version, op.row).id)];
      const row = version.rows.find((r) => r.kind === 'text' && !r.locked);
      if (row) return [text(row.id)];
      // No text row yet: make one (it goes on top).
      const add = new AddRow('text');
      return [add, text(add.row.id)];
    }
    case 'add_transition': {
      inside(op.at, 'Transition');
      const row = rowRef(version, op.row);
      return [
        new AddTransition(row.id, op.at, op.motion?.id ?? op.type ?? '', op.duration, undefined, op.motion),
      ];
    }
    case 'set_captions':
      return [new SetCaptions(rowRef(version, op.from).id, op.phrases)];
    case 'keep':
      // Moments for a new version: checked here, used by makeVersion when applied.
      inside(op.from, 'Start');
      inside(op.to, 'End');
      if (op.to - op.from < 0.2) throw new CommandError('A moment must be at least 0.2 s long.');
      return [];
    case 'set_layout':
      if (version.aspect !== '9:16') throw new CommandError('Layouts are for vertical (9:16) versions.');
      return [new SetVerticalLayout(op.layout)];
    case 'set_sound': {
      const found = clipRef(version, op.clip);
      if (found.row.kind === 'text') throw new CommandError('Text has no sound.');
      const commands: Command[] = [];
      if (op.volume !== undefined) commands.push(new SetClipVolume(op.clip, op.volume));
      const patch = {
        ...(op.fadeIn !== undefined ? { fadeInSec: op.fadeIn } : {}),
        ...(op.fadeOut !== undefined ? { fadeOutSec: op.fadeOut } : {}),
        ...(op.duck !== undefined ? { duck: op.duck } : {}),
        ...(op.denoise !== undefined ? { denoise: op.denoise } : {}),
      };
      if (Object.keys(patch).length) commands.push(new SetClipSound(op.clip, patch));
      return commands;
    }
    case 'set_look': {
      const found = clipRef(version, op.clip);
      if (found.row.kind !== 'video')
        throw new CommandError('Only pictures have a look (corners, colour, crop).');
      const commands: Command[] = [];
      if (op.look) commands.push(new SetClipLook(op.clip, op.look));
      if (op.crop) commands.push(new SetClipCrop(op.clip, op.crop));
      return commands;
    }
    case 'set_mask': {
      const found = clipRef(version, op.clip);
      if (found.row.kind === 'sound') throw new CommandError('Sound clips have no picture to mask.');
      if (found.clip.transform?.band)
        throw new CommandError('Pictures in a vertical layout strip can’t have a mask yet.');
      if (!op.mask) return [new SetClipMask(op.clip, null)];
      const { frames, ...rest } = op.mask;
      const keys = frames?.map(({ time, ...k }) => ({ ...k, t: time - found.clip.startSec }));
      return [new SetClipMask(op.clip, { ...rest, ...(keys?.length ? { keys } : {}) }, 'Mask')];
    }
    case 'set_keyframes': {
      const found = clipRef(version, op.clip);
      if (found.row.kind === 'sound')
        throw new CommandError('Sound clips have no keyframes (use set_sound).');
      if (found.clip.transform?.band)
        throw new CommandError('Pictures in a vertical layout strip move with set_focus, not keyframes.');
      const length = clipDuration(found.clip);
      const keys = op.frames.map((f) => {
        const { at, ease, ...pose } = f;
        return { t: at - found.clip.startSec, pose, ...(ease ? { ease } : {}) };
      });
      const outside = keys.filter((k) => k.t < -0.05 || k.t > length + 0.05);
      if (outside.length > 0)
        throw new CommandError(
          `${outside.length} frame(s) fall outside that clip (it runs ${found.clip.startSec.toFixed(2)}–${(found.clip.startSec + length).toFixed(2)} s on the timeline).`,
        );
      return [new SetClipKeys(op.clip, keys, op.frames.length ? 'Keyframes' : 'Remove keyframes')];
    }
    case 'set_focus': {
      const found = clipRef(version, op.clip);
      if (!found.clip.transform?.band)
        throw new CommandError('Only pictures in a vertical layout have a crop (use set_layout first).');
      const keys = op.keys
        ?.map((k) => ({ s: found.clip.inSec + (k.at - found.clip.startSec), x: k.x }))
        .filter((k) => k.s >= found.clip.inSec - 1e-6 && k.s <= found.clip.outSec + 1e-6)
        .sort((a, b) => a.s - b.s);
      if (op.keys && (!keys || keys.length === 0))
        throw new CommandError(
          'None of the keys fall inside that clip (use timeline times from get_timeline).',
        );
      return [
        new SetFocus(op.clip, {
          ...(op.x !== undefined ? { x: op.x } : {}),
          ...(keys ? { keys } : { keys: null }),
        }),
      ];
    }
    case 'set_text': {
      const found = clipRef(version, op.clip);
      if (found.clip.text === undefined) throw new CommandError('That clip is not text.');
      if (op.text === undefined && op.kind === undefined)
        throw new CommandError('"set_text" needs "text" and/or "kind".');
      return [
        new SetClipText(op.clip, {
          ...(op.text !== undefined ? { text: op.text } : {}),
          ...(op.kind ? { kind: op.kind } : {}),
        }),
      ];
    }
  }
}

/**
 * Applies changes to a version. Times refer to the version as it is now, so every other edit
 * runs first and the cuts (delete_range) last, latest first, so earlier times don't move.
 */
export function applyChanges(
  project: Project,
  version: Version,
  changes: readonly ProposedChange[],
): Version {
  const ops = changes.flatMap((c) => c.ops);
  const others = ops.filter((o) => o.op !== 'delete_range');
  const cuts = ops
    .filter((o): o is Extract<EditOp, { op: 'delete_range' }> => o.op === 'delete_range')
    .sort((a, b) => b.from - a.from);
  const context = { media: project.media };
  let next = version;
  for (const op of [...others, ...cuts]) {
    for (const command of opToCommands(project, next, op)) next = command.apply(next, context);
  }
  return next;
}

/** The selected changes as one undoable editor command. Checked again when it runs. */
export class ApplyChanges implements Command {
  constructor(
    readonly label: string,
    private readonly project: Project,
    private readonly changes: readonly ProposedChange[],
  ) {}

  apply(version: Version, context: CommandContext): Version {
    return applyChanges({ ...this.project, media: [...context.media] }, version, this.changes);
  }
}

export interface Checked {
  accepted: ProposedChange[];
  rejected: UnsupportedRequest[];
}

/** Tries every change on its own; keeps the ones that work and says why the others don't. */
export function checkChanges(
  project: Project,
  version: Version,
  changes: readonly ProposedChange[],
): Checked {
  const out: Checked = { accepted: [], rejected: [] };
  for (const change of changes) {
    try {
      const before = versionDuration(version);
      const after = versionDuration(applyChanges(project, version, [change]));
      const detail =
        change.detail ??
        (Math.abs(after - before) >= 0.5
          ? `${after < before ? '−' : '+'}${formatTime(Math.abs(after - before))}`
          : undefined);
      out.accepted.push({ ...change, ...(detail ? { detail } : {}) });
    } catch (error) {
      out.rejected.push({
        title: change.title,
        reason: error instanceof Error ? error.message : String(error),
      });
    }
  }
  return out;
}

/** Stretches the selected changes would remove (for the hatched preview), on the current timeline. */
export function removedRanges(
  changes: readonly ProposedChange[],
  length?: number,
): Array<{ from: number; to: number }> {
  const keeps = changes
    .flatMap((c) => c.ops)
    .filter((o): o is Extract<EditOp, { op: 'keep' }> => o.op === 'keep');
  if (keeps.length > 0 && length !== undefined) {
    // A new version from moments: everything else would be left out.
    const out: Array<{ from: number; to: number }> = [];
    let at = 0;
    for (const k of [...keeps].sort((a, b) => a.from - b.from)) {
      if (k.from > at) out.push({ from: at, to: k.from });
      at = Math.max(at, k.to);
    }
    if (length > at) out.push({ from: at, to: length });
    return out;
  }
  return changes
    .flatMap((c) => c.ops)
    .filter((o): o is Extract<EditOp, { op: 'delete_range' }> => o.op === 'delete_range')
    .map((o) => ({ from: Math.min(o.from, o.to), to: Math.max(o.from, o.to) }))
    .sort((a, b) => a.from - b.from);
}
