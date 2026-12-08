import type { Project, Version } from '../types/project';
import type { Command, CommandContext } from './Command';

/**
 * Undo/redo. Each entry remembers the versions from before and after one command
 * (or one bundle, like an AI proposal). Only edit lists are undone: imported media stays.
 *
 * Because commands never change data in place, keeping old versions is cheap: unchanged
 * rows and clips are shared between entries, not copied.
 */

export const HISTORY_LIMIT = 200;
/** Edits with the same merge key within this time become one undo step (e.g. dragging a slider). */
export const MERGE_WINDOW_MS = 1500;

/** Who made a step: shown in the History panel. */
export type HistorySource = 'you' | 'ai';

export interface HistoryEntry {
  label: string;
  before: Version[];
  after: Version[];
  mergeKey?: string;
  at: number;
  /** Who made it; missing means you. */
  source?: HistorySource;
  /** The single edits inside one step (an applied AI proposal lists its change titles). */
  steps?: string[];
}

/** Extra facts about a step, for the History panel. */
export interface HistoryMeta {
  source?: HistorySource;
  steps?: string[];
}

export interface HistoryState {
  past: HistoryEntry[];
  future: HistoryEntry[];
}

export const emptyHistory = (): HistoryState => ({ past: [], future: [] });

export interface ExecuteOptions extends HistoryMeta {
  mergeKey?: string;
  now?: number;
}

export interface ExecuteResult {
  project: Project;
  history: HistoryState;
}

/** Applies a command to the project's active version and records it. Throws CommandError if it can't apply. */
export function execute(
  project: Project,
  history: HistoryState,
  command: Command,
  options: ExecuteOptions = {},
): ExecuteResult {
  const context: CommandContext = { media: project.media };
  const current = activeOf(project);
  const updated = command.apply(current, context);
  if (updated === current) return { project, history };

  const versions = project.versions.map((v) => (v.id === current.id ? updated : v));
  const now = options.now ?? Date.now();
  const top = history.past[history.past.length - 1];
  const merge =
    options.mergeKey !== undefined && top?.mergeKey === options.mergeKey && now - top.at <= MERGE_WINDOW_MS;

  const entry: HistoryEntry = merge
    ? { ...top, after: versions, at: now }
    : {
        label: command.label,
        before: project.versions,
        after: versions,
        at: now,
        ...(options.mergeKey !== undefined ? { mergeKey: options.mergeKey } : {}),
        ...meta(options),
      };
  const past = merge ? [...history.past.slice(0, -1), entry] : [...history.past, entry].slice(-HISTORY_LIMIT);

  return { project: { ...project, versions }, history: { past, future: [] } };
}

/**
 * Records a change to the list of versions (e.g. "As new version"), so it can be undone like any edit.
 */
export function executeVersions(
  project: Project,
  history: HistoryState,
  label: string,
  versions: Version[],
  activeVersionId: string,
  now = Date.now(),
  extra: HistoryMeta = {},
): ExecuteResult {
  const entry: HistoryEntry = { label, before: project.versions, after: versions, at: now, ...meta(extra) };
  return {
    project: { ...project, versions, activeVersionId },
    history: { past: [...history.past, entry].slice(-HISTORY_LIMIT), future: [] },
  };
}

export function undo(project: Project, history: HistoryState): ExecuteResult {
  const entry = history.past[history.past.length - 1];
  if (!entry) return { project, history };
  return {
    project: restore(project, entry.before),
    history: { past: history.past.slice(0, -1), future: [entry, ...history.future] },
  };
}

export function redo(project: Project, history: HistoryState): ExecuteResult {
  const [entry, ...rest] = history.future;
  if (!entry) return { project, history };
  return {
    project: restore(project, entry.after),
    history: { past: [...history.past, entry], future: rest },
  };
}

function meta(m: HistoryMeta): HistoryMeta {
  return {
    ...(m.source && m.source !== 'you' ? { source: m.source } : {}),
    ...(m.steps && m.steps.length > 0 ? { steps: [...m.steps] } : {}),
  };
}

function restore(project: Project, versions: Version[]): Project {
  const activeVersionId = versions.some((v) => v.id === project.activeVersionId)
    ? project.activeVersionId
    : (versions[0]?.id ?? project.activeVersionId);
  return { ...project, versions, activeVersionId };
}

function activeOf(project: Project): Version {
  const v = project.versions.find((x) => x.id === project.activeVersionId) ?? project.versions[0];
  if (!v) throw new Error('Project has no versions.');
  return v;
}
