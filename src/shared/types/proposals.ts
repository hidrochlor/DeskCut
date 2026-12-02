/**
 * Edits an AI app suggests (P5). Each change is one checkbox in Review and holds one or more
 * edit operations. All times refer to the timeline as it was when the AI looked at it.
 */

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
  | { op: 'add_clip'; file: string; start: number; row?: string }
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
    }
  | { op: 'set_text'; clip: string; text?: string; kind?: 'title' | 'caption' | 'callout' }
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
}

/** Something a user asked their AI for that DeskCut couldn't do: the roadmap, in users' words. */
export interface RequestedFeature {
  text: string;
  at: string;
}
