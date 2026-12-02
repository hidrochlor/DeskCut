import { createId } from '../id';
import { findBuiltinMotion } from '../motion/builtins';
import { CUT_TOLERANCE_SEC } from '../motion/motionWindows';
import { MAX_PHASE_SECONDS, type MotionSpec } from '../motion/MotionSpec';
import { parseMotionSpec } from '../motion/parseMotionSpec';
import { clipEnd, findRow } from '../timeline/timeline';
import type { Version } from '../types/project';
import { assertUnlocked, CommandError, type Command } from './Command';

const MIN_TRANSITION_SEC = 0.1;
export const DEFAULT_TRANSITION_SEC = 0.6;

/**
 * Puts a transition at a cut (or at the very start or end of a clip) on a picture row.
 * One transition per spot: adding another replaces it.
 */
export class AddTransition implements Command {
  readonly label = 'Add transition';
  readonly transitionId: string;

  constructor(
    private readonly rowId: string,
    private readonly atSec: number,
    private readonly type: string,
    private readonly durationSec: number = DEFAULT_TRANSITION_SEC,
    transitionId?: string,
    /** A motion that isn't one of DeskCut's own (from an AI app); `type` is then its id. */
    private readonly motion?: MotionSpec,
  ) {
    this.transitionId = transitionId ?? createId('trn');
  }

  apply(version: Version): Version {
    const row = findRow(version, this.rowId);
    if (!row) throw new CommandError('That row no longer exists.');
    assertUnlocked(row);
    if (row.kind !== 'video') throw new CommandError('Transitions go on picture rows with video or images.');
    let motion: MotionSpec | undefined;
    if (this.motion) {
      // Checked again here: whoever made it, only a valid spec gets onto the timeline.
      motion = parseMotionSpec(this.motion).spec ?? undefined;
      if (!motion) throw new CommandError('That motion is not valid.');
    } else if (!findBuiltinMotion(this.type)) {
      throw new CommandError(`DeskCut has no transition called "${this.type}".`);
    }
    const atEdge = row.clips.some(
      (c) =>
        Math.abs(c.startSec - this.atSec) <= CUT_TOLERANCE_SEC ||
        Math.abs(clipEnd(c) - this.atSec) <= CUT_TOLERANCE_SEC,
    );
    if (!atEdge) throw new CommandError('A transition goes where a clip starts or ends.');
    const durationSec = Math.min(
      MAX_PHASE_SECONDS * 2,
      Math.max(
        MIN_TRANSITION_SEC,
        Number.isFinite(this.durationSec) ? this.durationSec : DEFAULT_TRANSITION_SEC,
      ),
    );
    const kept = version.transitions.filter(
      (t) => !(t.rowId === this.rowId && Math.abs(t.atSec - this.atSec) <= CUT_TOLERANCE_SEC),
    );
    return {
      ...version,
      transitions: [
        ...kept,
        {
          id: this.transitionId,
          rowId: this.rowId,
          atSec: this.atSec,
          type: motion?.id ?? this.type,
          durationSec,
          ...(motion ? { motion } : {}),
        },
      ],
    };
  }
}

/** Takes away the transition at a spot on a row. */
export class RemoveTransition implements Command {
  readonly label = 'Remove transition';

  constructor(
    private readonly rowId: string,
    private readonly atSec: number,
  ) {}

  apply(version: Version): Version {
    const row = findRow(version, this.rowId);
    if (!row) throw new CommandError('That row no longer exists.');
    assertUnlocked(row);
    const transitions = version.transitions.filter(
      (t) => !(t.rowId === this.rowId && Math.abs(t.atSec - this.atSec) <= CUT_TOLERANCE_SEC),
    );
    if (transitions.length === version.transitions.length)
      throw new CommandError('There is no transition there.');
    return { ...version, transitions };
  }
}
