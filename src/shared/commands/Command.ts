import type { Clip, MediaItem, Row, Version } from '../types/project';

/**
 * One edit to a version. Every change, by the user or (later) the AI, is a Command.
 *
 * Commands are pure: `apply` returns a new Version and never changes the one it was given.
 * That makes undo simple (History keeps the version from before) and lets the same
 * commands be checked and replayed anywhere: UI, tests, and the MCP tools in P4/P5.
 * A command that can't apply throws CommandError with a reason a person (or AI) can read.
 */
export interface Command {
  /** Short, plain description: "Move clip", "Split clip". Shown next to Undo. */
  readonly label: string;
  apply(version: Version, context: CommandContext): Version;
}

export interface CommandContext {
  media: readonly MediaItem[];
}

export class CommandError extends Error {
  override name = 'CommandError';
}

/* Helpers for writing commands immutably. */

export function mapRow(version: Version, rowId: string, fn: (row: Row) => Row): Version {
  let found = false;
  const rows = version.rows.map((r) => {
    if (r.id !== rowId) return r;
    found = true;
    return fn(r);
  });
  if (!found) throw new CommandError('That row no longer exists.');
  return { ...version, rows };
}

export function mapClip(version: Version, clipId: string, fn: (clip: Clip, row: Row) => Clip): Version {
  for (const row of version.rows) {
    if (row.clips.some((c) => c.id === clipId)) {
      assertUnlocked(row);
      return mapRow(version, row.id, (r) => ({
        ...r,
        clips: r.clips.map((c) => (c.id === clipId ? fn(c, r) : c)),
      }));
    }
  }
  throw new CommandError('That clip no longer exists.');
}

export function assertUnlocked(row: Row): void {
  if (row.locked) throw new CommandError(`"${row.name}" is locked. Unlock it in Layers to edit it.`);
}

export function mediaById(context: CommandContext, id: string | undefined): MediaItem | undefined {
  return id ? context.media.find((m) => m.id === id) : undefined;
}

/**
 * Several commands as one undo step, applied in order; if any fails, none apply.
 * Used for compound edits now and for AI proposals later.
 */
export class CommandBundle implements Command {
  constructor(
    readonly label: string,
    private readonly commands: readonly Command[],
  ) {}

  apply(version: Version, context: CommandContext): Version {
    return this.commands.reduce((v, command) => command.apply(v, context), version);
  }
}
