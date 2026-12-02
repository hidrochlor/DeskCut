import { createId } from '../id';
import type { Phrase } from '../speech/transcript';
import type { Clip, Row, Version } from '../types/project';
import { CommandError, type Command } from './Command';

/** More lines than this is not a caption track any more. */
export const MAX_CAPTIONS = 3000;

/**
 * Puts automatic captions for one row's speech on their own text row ("Captions"), replacing
 * the ones made before for that row. One undo step. The row sits on top of the other text.
 */
export class SetCaptions implements Command {
  readonly label = 'Auto captions';
  readonly rowId: string;
  private readonly clips: Clip[];

  constructor(
    private readonly sourceRowId: string,
    phrases: readonly Phrase[],
    rowId?: string,
  ) {
    if (phrases.length > MAX_CAPTIONS) throw new CommandError(`Too many caption lines (${phrases.length}).`);
    this.rowId = rowId ?? createId('row');
    this.clips = phrases
      .filter((p) => p.text.trim() && Number.isFinite(p.start) && p.end > p.start && p.start >= 0)
      .map((p) => ({
        id: createId('clip'),
        startSec: p.start,
        inSec: 0,
        outSec: p.end - p.start,
        text: p.text.trim().slice(0, 300),
        textKind: 'caption' as const,
      }));
  }

  apply(version: Version): Version {
    const source = version.rows.find((r) => r.id === this.sourceRowId);
    if (!source) throw new CommandError('The row with the speech no longer exists.');
    const existing = version.rows.find((r) => r.kind === 'text' && r.captionsFrom === this.sourceRowId);
    if (existing?.locked) throw new CommandError(`"${existing.name}" is locked. Unlock it first.`);
    if (existing) {
      return {
        ...version,
        rows: version.rows.map((r) => (r.id === existing.id ? { ...r, clips: this.clips } : r)),
      };
    }
    const taken = new Set(version.rows.map((r) => r.name));
    let name = 'Captions';
    for (let n = 2; taken.has(name); n += 1) name = `Captions ${n}`;
    const row: Row = {
      id: this.rowId,
      kind: 'text',
      name,
      hidden: false,
      locked: false,
      clips: this.clips,
      captionsFrom: this.sourceRowId,
    };
    return { ...version, rows: [row, ...version.rows] };
  }
}
