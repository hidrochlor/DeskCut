import { createId } from '../id';
import type { Clip, ClipRecipe, Version } from '../types/project';
import { CommandError, type Command, type CommandContext } from './Command';

/** Fields a recipe run may change on a clip that is put back on removal (never id or recipe). */
const SKIP = new Set(['id', 'recipe']);

/**
 * Runs a recipe's edits (usually one ApplyChanges) and tags every clip they made or changed
 * with the run, so the timeline can show it and RemoveRecipe can take it back later. Clips are
 * immutable, so "changed" is simply "not the same object as before".
 */
export class ApplyRecipe implements Command {
  readonly label: string;
  readonly run = createId('run');

  constructor(
    private readonly name: string,
    private readonly edits: Command,
  ) {
    this.label = name;
  }

  apply(version: Version, context: CommandContext): Version {
    const untouched = new Set(version.rows.flatMap((r) => r.clips));
    const oldRows = new Set(version.rows.map((r) => r.id));
    const byId = new Map(version.rows.flatMap((r) => r.clips.map((c) => [c.id, c] as const)));
    const after = this.edits.apply(version, context);
    const tag = (clip: Clip, rowId: string): Clip => {
      const old = byId.get(clip.id);
      if (!old) {
        const newRow = !oldRows.has(rowId);
        return {
          ...clip,
          recipe: { name: this.name, run: this.run, made: true, ...(newRow ? { newRow } : {}) },
        };
      }
      const before: Record<string, unknown> = {};
      const unset: string[] = [];
      const keys = new Set([...Object.keys(old), ...Object.keys(clip)]);
      for (const k of keys) {
        if (SKIP.has(k)) continue;
        const was = (old as unknown as Record<string, unknown>)[k];
        const now = (clip as unknown as Record<string, unknown>)[k];
        if (was === now) continue;
        if (was === undefined) unset.push(k);
        else before[k] = was;
      }
      const recipe: ClipRecipe = {
        name: this.name,
        run: this.run,
        ...(Object.keys(before).length ? { before } : {}),
        ...(unset.length ? { unset } : {}),
      };
      return { ...clip, recipe };
    };
    return {
      ...after,
      rows: after.rows.map((row) =>
        row.clips.some((c) => !untouched.has(c))
          ? { ...row, clips: row.clips.map((c) => (untouched.has(c) ? c : tag(c, row.id))) }
          : row,
      ),
    };
  }
}

/**
 * Takes one recipe run off: clips it made are deleted (and rows left empty by that), clips it
 * changed get back the fields it changed. Anything you changed since on other fields stays.
 */
export class RemoveRecipe implements Command {
  readonly label: string;

  constructor(
    private readonly run: string,
    name: string,
  ) {
    this.label = `Remove ${name}`;
  }

  apply(version: Version): Version {
    let found = false;
    const rows = version.rows.flatMap((row) => {
      if (!row.clips.some((c) => c.recipe?.run === this.run)) return [row];
      found = true;
      if (row.locked) throw new CommandError(`${row.name} is locked. Unlock it first.`);
      const clips = row.clips.flatMap((clip): Clip[] => {
        const r = clip.recipe;
        if (r?.run !== this.run) return [clip];
        if (r.made) return [];
        const back = { ...clip, ...(r.before ?? {}) } as Record<string, unknown>;
        for (const k of r.unset ?? []) delete back[k];
        delete back['recipe'];
        return [back as unknown as Clip];
      });
      // A row the run itself added goes once its clips are gone; rows that were already there stay.
      return clips.length === 0 && row.clips.every((c) => c.recipe?.run === this.run && c.recipe.newRow)
        ? []
        : [{ ...row, clips }];
    });
    if (!found) throw new CommandError('That recipe is no longer on the timeline.');
    return { ...version, rows };
  }
}
