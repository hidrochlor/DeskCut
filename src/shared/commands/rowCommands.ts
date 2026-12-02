import { createRow } from '../project/createProject';
import type { AspectRatio, Row, RowKind, Version } from '../types/project';
import { CommandError, mapRow, type Command } from './Command';

const KIND_NAME: Record<RowKind, string> = { video: 'Video', sound: 'Sound', text: 'Text' };

/** Next free default name: "Video 2", "Sound 3"… */
export function nextRowName(version: Version, kind: RowKind): string {
  const base = KIND_NAME[kind];
  const taken = new Set(version.rows.map((r) => r.name));
  for (let n = 1; ; n += 1) {
    const name = kind === 'text' && n === 1 ? base : `${base} ${n}`;
    if (!taken.has(name)) return name;
  }
}

/**
 * Adds a row. New picture rows go on top of the other picture rows (so they show over them);
 * new sound rows go at the bottom.
 */
export class AddRow implements Command {
  readonly label: string;
  readonly row: Row;

  constructor(kind: RowKind, name?: string, rowId?: string) {
    this.label = `Add ${KIND_NAME[kind].toLowerCase()} row`;
    this.row = { ...createRow(kind, name ?? ''), ...(rowId ? { id: rowId } : {}) };
  }

  apply(version: Version): Version {
    const row: Row = { ...this.row, name: this.row.name || nextRowName(version, this.row.kind) };
    const rows = [...version.rows];
    if (row.kind === 'sound') {
      rows.push(row);
    } else {
      const firstPicture = rows.findIndex((r) => r.kind === row.kind);
      rows.splice(firstPicture >= 0 ? firstPicture : 0, 0, row);
    }
    return { ...version, rows };
  }
}

export class RemoveRow implements Command {
  readonly label = 'Delete row';

  constructor(private readonly rowId: string) {}

  apply(version: Version): Version {
    const row = version.rows.find((r) => r.id === this.rowId);
    if (!row) throw new CommandError('That row no longer exists.');
    if (row.locked) throw new CommandError(`"${row.name}" is locked. Unlock it first.`);
    if (version.rows.filter((r) => r.kind === 'video').length === 1 && row.kind === 'video') {
      throw new CommandError('A version needs at least one video row.');
    }
    return { ...version, rows: version.rows.filter((r) => r.id !== this.rowId) };
  }
}

export class RenameRow implements Command {
  readonly label = 'Rename row';

  constructor(
    private readonly rowId: string,
    private readonly name: string,
  ) {}

  apply(version: Version): Version {
    const name = this.name.trim();
    if (!name) throw new CommandError('A row needs a name.');
    return mapRow(version, this.rowId, (r) => ({ ...r, name: name.slice(0, 40) }));
  }
}

/** Hide (pictures) / mute (sound), or lock a row against edits. */
export class SetRowFlag implements Command {
  readonly label: string;

  constructor(
    private readonly rowId: string,
    private readonly flag: 'hidden' | 'locked',
    private readonly value: boolean,
  ) {
    this.label = flag === 'hidden' ? (value ? 'Hide row' : 'Show row') : value ? 'Lock row' : 'Unlock row';
  }

  apply(version: Version): Version {
    return mapRow(version, this.rowId, (r) => ({ ...r, [this.flag]: this.value }));
  }
}

/** Moves a row up (-1) or down (+1). Higher picture rows show on top. */
export class MoveRow implements Command {
  readonly label = 'Reorder rows';

  constructor(
    private readonly rowId: string,
    private readonly direction: -1 | 1,
  ) {}

  apply(version: Version): Version {
    const index = version.rows.findIndex((r) => r.id === this.rowId);
    if (index < 0) throw new CommandError('That row no longer exists.');
    const target = index + this.direction;
    if (target < 0 || target >= version.rows.length) return version;
    const rows = [...version.rows];
    const [row] = rows.splice(index, 1);
    rows.splice(target, 0, row!);
    return { ...version, rows };
  }
}

/**
 * Moves a row to a position in the list (drag and drop in Layers).
 * Picture rows always stay above sound rows.
 */
export class MoveRowTo implements Command {
  readonly label = 'Reorder rows';

  constructor(
    private readonly rowId: string,
    private readonly toIndex: number,
  ) {}

  apply(version: Version): Version {
    const index = version.rows.findIndex((r) => r.id === this.rowId);
    if (index < 0) throw new CommandError('That row no longer exists.');
    const rows = [...version.rows];
    const [row] = rows.splice(index, 1);
    const pictures = rows.filter((r) => r.kind !== 'sound').length;
    const [min, max] = row!.kind === 'sound' ? [pictures, rows.length] : [0, pictures];
    const target = Math.min(max, Math.max(min, Math.round(this.toIndex)));
    if (target === index) return version;
    rows.splice(target, 0, row!);
    return { ...version, rows };
  }
}

export class SetAspect implements Command {
  readonly label = 'Change video shape';

  constructor(private readonly aspect: AspectRatio) {}

  apply(version: Version): Version {
    if (version.aspect === this.aspect) return version;
    if (this.aspect === '9:16') return { ...version, aspect: this.aspect };
    // Strips belong to vertical layouts: leaving 9:16 puts pictures back to fitting the frame.
    return {
      ...version,
      aspect: this.aspect,
      rows: version.rows.map((r) =>
        r.clips.some((c) => c.transform?.band)
          ? {
              ...r,
              clips: r.clips.map((c) =>
                c.transform?.band ? { ...c, transform: { x: 0.5, y: 0.5, scale: 1 } } : c,
              ),
            }
          : r,
      ),
    };
  }
}
