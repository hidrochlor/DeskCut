/**
 * The project file: everything DeskCut knows about one video project.
 *
 * Compatibility rules (see docs/CONVENTIONS.md):
 * - Add fields, don't rename or repurpose them.
 * - New optional fields need no migration. New required fields or changed shapes mean bumping
 *   PROJECT_SCHEMA_VERSION and adding a migration step.
 */

import type { ClipKey } from '../motion/keyframes';
import type { ClipMask } from '../motion/mask';
import type { Recipe } from '../recipes/recipe';
import type { MotionSpec } from '../motion/MotionSpec';
import type { MediaInfo } from './media';
import type { Proposal, RequestedFeature } from './proposals';
import type { StyleOverrides, TextKind } from '../style/brandKit';

export const PROJECT_SCHEMA_VERSION = 1;

/** What the user said they're making. Only changes what the AI looks for first. */
export type ProjectType = 'talking' | 'gaming' | 'tutorial' | 'event' | 'other';

export type AspectRatio = '16:9' | '9:16' | '1:1';

/** Picture rows draw over the rows below them; sound rows all play together. */
export type RowKind = 'video' | 'sound' | 'text';

export type MediaKind = 'video' | 'audio' | 'image';

export interface MediaItem {
  id: string;
  /** Absolute path of the original file. Originals are never modified. */
  path: string;
  kind: MediaKind;
  durationSec?: number;

  // Added in P1. All optional, so v1 files without them still load.
  /** File name shown in the UI. */
  name?: string;
  sizeBytes?: number;
  /** Detects moved or changed files: hash of path, size and modified time. */
  fingerprint?: string;
  /** ISO date string. */
  addedAt?: string;
  info?: MediaInfo;
  /** Generated files in the app's cache folder. */
  thumbnailPath?: string;
  /** Light editing copy used for smooth preview. Export always uses the original. */
  proxyPath?: string;
  waveformPath?: string;
}

/**
 * Where a picture sits in the frame. x/y are the centre as a fraction of the frame (0..1);
 * scale is the picture's width as a fraction of the frame width (1 = fills the width).
 */
export interface ClipTransform {
  x: number;
  y: number;
  scale: number;
  /**
   * P7 (vertical layouts): the picture fills this strip of the frame, cropped to it. x / y are
   * then the point of the picture kept in the middle of the strip (0..1 of the picture), and
   * scale is a zoom (1 = just fills the strip).
   */
  band?: FrameBand;
  /** P7 "follow the action": where the strip looks over time. Overrides x while set. */
  focus?: FocusKey[];
  /** P8: edges trimmed off the picture (not used in strips). */
  crop?: CropEdges;
}

/** A full-width strip of the frame, as fractions of its height. */
export interface FrameBand {
  top: number;
  height: number;
}

/** At `s` seconds into the source file, look at `x` (0..1 of the picture's width). */
export interface FocusKey {
  s: number;
  x: number;
}

/** P7: how a vertical version arranges the camera and the main picture. */
export type VerticalLayout = 'camera-top' | 'no-camera' | 'split';

export interface VerticalSettings {
  layout: VerticalLayout;
  /** The crop follows where things happen (from the picture's motion, or the AI). */
  follow: boolean;
  /** Shows where phone apps put their buttons (preview only). */
  showZones: boolean;
}

/** P7: a version made from another one, so it can bring in that version's newer changes. */
export interface VersionSource {
  versionId: string;
  /** Which parts were kept, by file and file time (survives edits that move them). Empty = all. */
  moments: Array<{ mediaId: string; inSec: number; outSec: number }>;
  /** When it was made or last brought up to date (ISO). */
  at: string;
}

export interface Clip {
  id: string;
  /** Source media; absent for text clips. */
  mediaId?: string;
  /** Text content; only for text clips. */
  text?: string;
  /** Added in P6: what a text clip is for (title, caption, callout). Default title. */
  textKind?: TextKind;
  /** Where the clip starts on the timeline. */
  startSec: number;
  /** Part of the source that is used. For images, inSec is 0 and outSec is how long it shows. */
  inSec: number;
  outSec: number;

  // Added in P2. Optional: missing means the default.
  /** Picture position; default is centred and fitted to the frame. */
  transform?: ClipTransform;
  /** 0..2, default 1. */
  volume?: number;

  // Added in P8. Optional: missing means off.
  /** Sound fades in over this many seconds at the start of the clip. */
  fadeInSec?: number;
  /** Sound fades out over this many seconds at the end of the clip. */
  fadeOutSec?: number;
  /** "Lower it when someone talks": quieter while other rows have speech (music rows). */
  duck?: boolean;
  /** Clean up background noise (hiss, fans, hum) in the export. */
  denoise?: boolean;
  /** How the picture looks: rounded corners, see-through, colour fix. */
  look?: ClipLook;

  // Added in P9. Optional: missing means no keyframes (so older files open unchanged).
  /** Poses at moments in the clip (pictures and text); see shared/motion/keyframes.ts. */
  keys?: ClipKey[];
  /** Hides part of the picture (edge or box, feathered, animatable); see shared/motion/mask.ts. */
  mask?: ClipMask;
  /** P9: the recipe run that made or last shaped this clip; shown as a badge, and lets it be removed. */
  recipe?: ClipRecipe;
}

export interface ClipLook {
  /** Rounded corners: radius as a fraction of the picture's shorter side (0..0.5). */
  radius?: number;
  /** 0 = invisible, 1 = solid. */
  opacity?: number;
  /** 1 = unchanged. 0.5..1.5. */
  brightness?: number;
  /** 1 = unchanged. 0.5..1.5. */
  contrast?: number;
  /** 1 = unchanged, 0 = grey. 0..2. */
  saturation?: number;
  /** 0 = unchanged; -1 cooler (bluer) .. 1 warmer (more orange). */
  warmth?: number;
}

/** Edges trimmed off a picture, as fractions of its width / height. */
export interface CropEdges {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

export interface Row {
  id: string;
  kind: RowKind;
  name: string;
  hidden: boolean;
  locked: boolean;
  clips: Clip[];
  /** Text rows made by Auto captions (P6b): the row whose speech they show. */
  captionsFrom?: string;
  /** P7: in a version made from another, the row it was copied from. */
  from?: string;
}

/**
 * Which recipe run touched a clip. `made`: the run created the clip (removing deletes it).
 * Otherwise `before` holds the fields the run changed, as they were, and `unset` the ones it
 * added, so removing puts back exactly those and nothing you changed since.
 */
export interface ClipRecipe {
  name: string;
  run: string;
  made?: boolean;
  /** The run also made the row this clip sits on (removing then deletes the row too). */
  newRow?: boolean;
  before?: Partial<Record<keyof Clip, unknown>>;
  unset?: string[];
}

export interface Transition {
  id: string;
  rowId: string;
  atSec: number;
  /** An id from the capabilities registry, e.g. "fade". */
  type: string;
  direction?: 'left' | 'right' | 'up' | 'down';
  durationSec: number;
  /**
   * Added in P8: the motion itself, when it isn't one of DeskCut's own (made by an AI app).
   * Stored here so the transition carries everything it needs: undo, copies of a version and
   * export all see the same data.
   */
  motion?: MotionSpec;
}

/** A cut of the project (e.g. "Full cut", "60 s Short"). Versions share media, not edits. */
export interface Version {
  id: string;
  name: string;
  aspect: AspectRatio;
  /** Top to bottom, as shown in the timeline. */
  rows: Row[];
  transitions: Transition[];
  /** P7: layout of a vertical (9:16) version. */
  vertical?: VerticalSettings;
  /** P7: the version this one was made from. */
  source?: VersionSource;
}

export interface ProjectSettings {
  width: number;
  height: number;
  fps: number;
}

/** What a connected AI app may do in this project (Connect screen). */
export interface AiPermissions {
  readTimeline: boolean;
  soundLevels: boolean;
  frames: boolean;
  /** Read what's said (speech-to-text on this PC, P6b). Optional so older projects load. */
  speech?: boolean;
  /** Proposals are applied without review (P5). Off by default. */
  autoApply: boolean;
  /** Edits only follow a plan: the board needs steps, and each proposal is for one step. On by default. */
  boardFirst?: boolean;
}

export const DEFAULT_AI_PERMISSIONS: AiPermissions = {
  readTimeline: true,
  soundLevels: true,
  frames: true,
  speech: true,
  autoApply: false,
  boardFirst: true,
};

export interface Project {
  schemaVersion: typeof PROJECT_SCHEMA_VERSION;
  id: string;
  name: string;
  type: ProjectType;
  /** ISO date string. */
  createdAt: string;
  settings: ProjectSettings;
  media: MediaItem[];
  versions: Version[];
  activeVersionId: string;
  /** Added in P4. Missing means the defaults. */
  ai?: AiPermissions;
  /** Added in P5: edits suggested by an AI app (recent ones only). */
  proposals?: Proposal[];
  /** Added in P5: things asked for that DeskCut can't do yet. */
  requestedFeatures?: RequestedFeature[];
  /** Added in P6: this video's changes to the brand kit. Missing keys follow the kit. */
  style?: StyleOverrides;
  /** P9: recipes saved for this project (named combinations of edits; see shared/recipes). */
  recipes?: Recipe[];
  /** P10: the board (what this video is, written out as edit.md for the AI). Missing = empty. */
  board?: ProjectBoard;
}

/** One part of the story, with how long it should run. */
export interface BoardPart {
  name: string;
  /** Target length in seconds. */
  sec: number;
}

/** A moment that must stay in the video. */
export interface BoardMoment {
  /** Time on the timeline (s). */
  at: number;
  note: string;
  /** Who added it; missing = the AI. */
  by?: 'you' | 'ai';
}

/** A reference picture, kept small inside the project file. */
export interface BoardPicture {
  /** A `data:image/…;base64,` URL. */
  data: string;
  note: string;
}

export type BoardStepState = 'next' | 'later' | 'review' | 'done';

export interface BoardStep {
  title: string;
  state: BoardStepState;
}

/**
 * P10: the board. Plain data you and your AI fill in; DeskCut writes it out as edit.md for the
 * AI and never reads that file back. "Checked by DeskCut" is not stored: it is worked out from
 * what DeskCut can do (shared/board/board.ts).
 */
export interface ProjectBoard {
  goal?: string;
  /** Mood words: "energetic", "clean". */
  words?: string[];
  /** Target length range in seconds. */
  target?: { min: number; max: number };
  story?: BoardPart[];
  keep?: BoardMoment[];
  /** What it should feel like: "thumbnail style I like", a link. */
  refs?: string[];
  /** Pictures that show what it should feel like. */
  pictures?: BoardPicture[];
  look?: string;
  sound?: string;
  steps?: BoardStep[];
  notes?: string;
  /** What the AI will do instead of something DeskCut can't do yet, by the asked-for text. */
  instead?: Record<string, string>;
  /** ISO time of the last change, and who made it. */
  updatedAt?: string;
  updatedBy?: 'you' | 'ai';
}
