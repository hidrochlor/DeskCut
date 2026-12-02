/**
 * The project file: everything DeskCut knows about one video project.
 *
 * Compatibility rules (see docs/CONVENTIONS.md):
 * - Add fields, don't rename or repurpose them.
 * - New optional fields need no migration. New required fields or changed shapes mean bumping
 *   PROJECT_SCHEMA_VERSION and adding a migration step.
 */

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
}

export interface Transition {
  id: string;
  rowId: string;
  atSec: number;
  /** An id from the capabilities registry, e.g. "fade". */
  type: string;
  direction?: 'left' | 'right' | 'up' | 'down';
  durationSec: number;
}

/** A cut of the project (e.g. "Full cut", "60 s Short"). Versions share media, not edits. */
export interface Version {
  id: string;
  name: string;
  aspect: AspectRatio;
  /** Top to bottom, as shown in the timeline. */
  rows: Row[];
  transitions: Transition[];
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
}

export const DEFAULT_AI_PERMISSIONS: AiPermissions = {
  readTimeline: true,
  soundLevels: true,
  frames: true,
  speech: true,
  autoApply: false,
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
}
