/**
 * The project file: everything DeskCut knows about one video project.
 *
 * Compatibility rules (see docs/CONVENTIONS.md):
 * - Add fields, don't rename or repurpose them. New optional fields need a default in a migration.
 * - Changing the shape means bumping PROJECT_SCHEMA_VERSION and adding a migration.
 */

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
}

export interface Clip {
  id: string;
  /** Source media; absent for text clips. */
  mediaId?: string;
  /** Text content; only for text clips. */
  text?: string;
  /** Where the clip starts on the timeline. */
  startSec: number;
  /** Part of the source that is used. */
  inSec: number;
  outSec: number;
}

export interface Row {
  id: string;
  kind: RowKind;
  name: string;
  hidden: boolean;
  locked: boolean;
  clips: Clip[];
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
}
