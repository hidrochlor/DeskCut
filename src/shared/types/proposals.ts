import type { ClipMask, MaskKey } from '../motion/mask';
/**
 * Edits an AI app suggests (P5). Each change is one checkbox in Review and holds one or more
 * edit operations. All times refer to the timeline as it was when the AI looked at it.
 */
import type { AspectRatio, VerticalLayout } from './project';

import type { MotionSpec } from '../motion/MotionSpec';

export type EditOp =
  | { op: 'delete_range'; from: number; to: number; ripple?: boolean }
  | { op: 'split'; at: number; rows?: string[] }
  | { op: 'trim_clip'; clip: string; start?: number; end?: number }
  | { op: 'move_clip'; clip: string; start: number; row?: string }
  | { op: 'delete_clip'; clip: string }
  | {
      op: 'set_clip';
      clip: string;
      layout?: 'full' | 'corner' | 'side_by_side';
      x?: number;
      y?: number;
      scale?: number;
      volume?: number;
    }
  /** `id` (P9): name the new clip so a later edit in the same proposal can refer to it. */
  | { op: 'add_clip'; file: string; start: number; row?: string; id?: string }
  | { op: 'add_row'; kind: 'video' | 'sound' | 'text'; name?: string }
  | { op: 'set_row'; row: string; hidden: boolean }
  | { op: 'set_shape'; shape: '16:9' | '9:16' | '1:1' }
  | {
      op: 'add_text';
      text: string;
      start: number;
      length?: number;
      kind?: 'title' | 'caption' | 'callout';
      row?: string;
      /** P9: name the new clip so a later edit in the same proposal can refer to it. */
      id?: string;
    }
  | { op: 'set_text'; clip: string; text?: string; kind?: 'title' | 'caption' | 'callout' }
  /** P7: a moment to keep in a new version (only in proposals with `newVersion`). */
  | { op: 'keep'; from: number; to: number }
  /** P7: vertical layout of a 9:16 version. */
  | { op: 'set_layout'; layout: 'camera-top' | 'no-camera' | 'split' }
  /** P7: where a strip's crop looks; `keys` (timeline times) make it move. */
  | { op: 'set_focus'; clip: string; x?: number; keys?: Array<{ at: number; x: number }> }
  /**
   * A transition at a cut. `type` names one of DeskCut's own; `motion` is a motion the AI made
   * (already cleaned by DeskCut), and then the transition uses it.
   */
  | { op: 'add_transition'; row: string; at: number; type?: string; motion?: MotionSpec; duration?: number }
  /** P8: a clip's sound: volume 0..2, fades in seconds, lower it while someone talks, clean up noise. */
  | {
      op: 'set_sound';
      clip: string;
      volume?: number;
      fadeIn?: number;
      fadeOut?: number;
      duck?: boolean;
      denoise?: boolean;
    }
  /** P8: a picture's look and trimmed edges. */
  | {
      op: 'set_look';
      clip: string;
      look?: Partial<
        Record<'radius' | 'opacity' | 'brightness' | 'contrast' | 'saturation' | 'warmth', number>
      >;
      crop?: Partial<Record<'left' | 'right' | 'top' | 'bottom', number>>;
    }
  /**
   * P9: a clip's keyframes, replacing any it had (an empty list removes them). `at` is timeline
   * seconds; x / y move it (fractions of the frame), scale sizes it, opacity fades it, rotation
   * turns it (degrees clockwise), blur softens it (fraction of the frame height).
   */
  | {
      op: 'set_keyframes';
      clip: string;
      frames: Array<{
        at: number;
        x?: number;
        y?: number;
        scale?: number;
        opacity?: number;
        rotation?: number;
        blur?: number;
        ease?: 'linear' | 'in' | 'out' | 'inOut' | 'outBack' | 'inBack';
      }>;
    }
  /**
   * P9: a clip's mask (null removes it). `frames` animate it: `time` is timeline seconds (a mask
   * has its own `at`: where its line sits).
   */
  | {
      op: 'set_mask';
      clip: string;
      mask: (Omit<ClipMask, 'keys'> & { frames?: Array<Omit<MaskKey, 't'> & { time: number }> }) | null;
    }
  /**
   * P9: copy a clip onto a new row (same timing, look, keyframes, mask). The row goes right above
   * the clip's row, or above `above` (a row, or a clip whose row it means). `id` names the copy.
   */
  | { op: 'duplicate_clip'; clip: string; above?: string; id?: string }
  /** Auto captions: DeskCut turns the AI's `add_captions` into this, using the transcript. */
  | { op: 'set_captions'; from: string; phrases: Array<{ start: number; end: number; text: string }> };

export interface ProposedChange {
  id: string;
  title: string;
  /** Short extra line, e.g. "−2:06" or "4 stretches". Filled in by DeskCut when the AI leaves it out. */
  detail?: string;
  /** The user's own words when the AI had to translate them ("fade in left"). Shows "≈ closest match". */
  requested?: string;
  ops: EditOp[];
}

export interface UnsupportedRequest {
  title: string;
  reason: string;
}

export type ProposalStatus = 'pending' | 'applied' | 'discarded';

export interface Proposal {
  id: string;
  versionId: string;
  summary: string;
  /** What the user asked for, in their words, when the AI passes it on. */
  request?: string;
  /** ISO time. */
  createdAt: string;
  /** Name of the AI app. */
  client?: string;
  changes: ProposedChange[];
  /** Things the AI was asked for that DeskCut can't do (yet). */
  unsupported: UnsupportedRequest[];
  status: ProposalStatus;
  /**
   * P7: the changes are moments (`keep`) for a new version made from `versionId`, e.g. a
   * 60 s Short. Applying makes that version; the original stays as it is.
   */
  newVersion?: { name: string; aspect: AspectRatio; layout?: VerticalLayout };
}

/** Something a user asked their AI for that DeskCut couldn't do: the roadmap, in users' words. */
export interface RequestedFeature {
  text: string;
  at: string;
}
