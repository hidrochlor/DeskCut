import {
  AddClip,
  ClipToRow,
  DeleteClips,
  DuplicateClip,
  RippleDelete,
  SetClipKeys,
  SplitClips,
} from '@shared/commands/clipCommands';
import { defaultRowFor } from '@shared/timeline/placement';
import { fullPose, keyAt, keyPoseAt, withKey, type ClipKey } from '@shared/motion/keyframes';
import { LIMITS, type Channel, type Ease } from '@shared/motion/MotionSpec';
import type { Clip } from '@shared/types/project';
import { CommandBundle, type Command } from '@shared/commands/Command';
import { AddRow, RemoveRow } from '@shared/commands/rowCommands';
import { activeVersion } from '@shared/project/createProject';
import {
  clipAt,
  clipDuration,
  clipEnd,
  findClip,
  findRow,
  rowKindFor,
  sortClips,
} from '@shared/timeline/timeline';
import type { Store } from '../core/Store';
import type { Actions } from './actions';
import type { AppState } from './AppState';

/**
 * Everyday edits that need a little thinking before they become a command
 * (which row, which clips). Shared by shortcuts, the timeline tools and the panels.
 */
export class EditOps {
  constructor(
    private readonly store: Store<AppState>,
    private readonly actions: Actions,
  ) {}

  /**
   * Puts a media file on the timeline. Without a row, it goes at the end of Main (the bottom
   * video row) or of the first sound row (made if there is none). With a row and a time, it lands
   * there; if that spot is taken it lands on the row above instead (placement rules).
   */
  addMedia(mediaId: string, target: { rowId?: string; atSec?: number } = {}): boolean {
    const state = this.store.get();
    const media = state.project.media.find((m) => m.id === mediaId);
    if (!media) return false;
    const version = activeVersion(state.project);
    const kind = rowKindFor(media.kind);

    const requested = target.rowId ? findRow(version, target.rowId) : null;
    let row = requested && requested.kind === kind && !requested.locked ? requested : null;
    row ??= defaultRowFor(version, kind);

    const commands: Command[] = [];
    let rowId = row?.id;
    if (!rowId) {
      const add = new AddRow(kind);
      commands.push(add);
      rowId = add.row.id;
    }
    const lastEnd = row ? Math.max(0, ...row.clips.map(clipEnd)) : 0;
    const start = target.atSec ?? lastEnd;
    const addClip = new AddClip(rowId, mediaId, start);
    commands.push(addClip);

    const ok = this.actions.execute(
      commands.length === 1 ? addClip : new CommandBundle('Add clip', commands),
    );
    if (ok) this.actions.selectClips([addClip.clipId]);
    return ok;
  }

  /** Splits the selected clips at the playhead, or every unlocked clip under it if nothing is selected. */
  splitAtPlayhead(): boolean {
    const state = this.store.get();
    const t = state.editor.playheadSec;
    const version = activeVersion(state.project);
    const selected = state.editor.selectedClipIds;
    const under = version.rows
      .filter((r) => !r.locked)
      .map((r) => clipAt(r, t))
      .filter((c) => c !== null);
    const ids = selected.length > 0 ? selected : under.map((c) => c.id);
    if (ids.length === 0) {
      this.actions.notify('Nothing to split here: put the playhead inside a clip.');
      return false;
    }
    return this.actions.execute(new SplitClips(ids, t));
  }

  deleteSelection(): boolean {
    const ids = this.store.get().editor.selectedClipIds;
    if (ids.length === 0) return false;
    return this.actions.execute(new DeleteClips(ids));
  }

  /** The bin buttons on rows (Layers, timeline). Says how to get it back. */
  deleteRow(rowId: string): boolean {
    const row = activeVersion(this.store.get().project).rows.find((r) => r.id === rowId);
    if (!row || !this.actions.execute(new RemoveRow(rowId))) return false;
    this.actions.notify(`Deleted ${row.name}. Ctrl+Z brings it back.`);
    return true;
  }

  /** The bin button on a text item. */
  deleteClip(clipId: string): boolean {
    return this.actions.execute(new DeleteClips([clipId]));
  }

  /** True if splitting at the playhead would do something (for enabling the Split button). */
  canSplit(): boolean {
    const state = this.store.get();
    const t = state.editor.playheadSec;
    return activeVersion(state.project).rows.some((r) => {
      const c = clipAt(r, t);
      return c !== null && !r.locked && t > c.startSec + 0.05 && t < clipEnd(c) - 0.05;
    });
  }

  /** Start times of every clip edge, sorted, for jumping between cuts. */
  cutPoints(): number[] {
    const version = activeVersion(this.store.get().project);
    const points = new Set<number>([0]);
    for (const row of version.rows)
      for (const c of sortClips(row.clips)) points.add(c.startSec).add(clipEnd(c));
    return [...points].sort((a, b) => a - b);
  }

  /** Copies the selected clip onto a new row right above its own (look, keys and mask too), and selects the copy. */
  /** Bring to front (one row up, same time) or Send back (one row down) for the selected clip. */
  restackSelected(direction: 'front' | 'back'): boolean {
    const ids = this.store.get().editor.selectedClipIds;
    if (ids.length !== 1) {
      this.actions.notify('Select one picture or text clip first.');
      return false;
    }
    return this.actions.execute(new ClipToRow(ids[0]!, direction));
  }

  /** Closes a black gap: removes that empty stretch so everything after it slides left. */
  closeGap(from: number, to: number): boolean {
    return this.actions.execute(new RippleDelete(from, to, true, 'Close gap'));
  }

  duplicateSelected(): boolean {
    const ids = this.store.get().editor.selectedClipIds;
    if (ids.length !== 1) return false;
    const copy = new DuplicateClip(ids[0]!);
    if (!this.actions.execute(copy)) return false;
    this.actions.selectClips([copy.clipId]);
    return true;
  }

  /* Keyframes (P9) */

  /**
   * The selected picture or text clip under the playhead, with the playhead's time inside it
   * and the key there (if any). Null when keyframes can't be set right now.
   */
  keyframeTarget(): { clip: Clip; t: number; key: ClipKey | undefined } | null {
    const state = this.store.get();
    const ids = state.editor.selectedClipIds;
    if (ids.length !== 1) return null;
    const found = findClip(activeVersion(state.project), ids[0]!);
    if (!found || found.row.kind === 'sound' || found.row.locked) return null;
    const { clip } = found;
    const t = state.editor.playheadSec - clip.startSec;
    if (t < -1e-6 || t > clipDuration(clip) + 1e-6) return null;
    const time = Math.min(Math.max(t, 0), clipDuration(clip));
    return { clip, t: time, key: keyAt(clip.keys, time) };
  }

  /** Adds a keyframe at the playhead holding what shows now, or removes the one that is there. */
  toggleKeyframe(): boolean {
    const target = this.keyframeTarget();
    if (!target) return false;
    const { clip, t, key } = target;
    const keys = key
      ? (clip.keys ?? []).filter((k) => k !== key)
      : withKey(clip.keys, t, fullPose(keyPoseAt(clip.keys, t)));
    return this.actions.execute(new SetClipKeys(clip.id, keys, key ? 'Remove keyframe' : 'Add keyframe'));
  }

  /** How every move between this clip's keyframes eases. */
  setKeyframeEase(clipId: string, ease: Ease): boolean {
    const found = findClip(activeVersion(this.store.get().project), clipId);
    if (!found?.clip.keys?.length) return false;
    const keys = found.clip.keys.map((k) => ({ ...k, ease }));
    return this.actions.execute(new SetClipKeys(clipId, keys, 'Change keyframe easing'));
  }

  /**
   * Sets one channel (rotation, blur…) at the playhead: into the key there, or a new key with
   * just that channel. `mergeKey` makes a drag one undo step.
   */
  setKeyChannel(channel: Channel, value: number, mergeKey?: string): boolean {
    const target = this.keyframeTarget();
    if (!target) return false;
    const [lo, hi] = LIMITS[channel];
    const v = Math.round(Math.min(Math.max(value, lo), hi) * 10000) / 10000;
    const keys = withKey(target.clip.keys, target.t, { [channel]: v });
    return this.actions.execute(
      new SetClipKeys(
        target.clip.id,
        keys,
        channel === 'rotation' ? 'Rotate' : channel === 'blur' ? 'Blur' : 'Keyframe',
      ),
      mergeKey ? { mergeKey } : {},
    );
  }

  clearKeyframes(clipId: string): boolean {
    return this.actions.execute(new SetClipKeys(clipId, [], 'Remove keyframes'));
  }
}
