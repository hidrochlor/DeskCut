import type { DockSide, PanelDocks } from '../state/AppState';

/** How the editor window is laid out; kept on this computer between sessions. */
export interface LayoutData {
  schemaVersion: 1;
  /** Height of the timeline panel in px; null = the default. */
  timelineHeight: number | null;
  /** Folded down to its tool row. */
  timelineCollapsed: boolean;
  /** Width of each dock column in px; null = the default. */
  dockWidth: Record<DockSide, number | null>;
  docks: PanelDocks;
}

const KEY = 'deskcut.layout';

export function defaultLayout(): LayoutData {
  return {
    schemaVersion: 1,
    timelineHeight: null,
    timelineCollapsed: false,
    dockWidth: { left: null, right: null },
    docks: { left: null, right: null },
  };
}

/**
 * Reads and writes the window layout in local storage. Storage can be missing or blocked
 * (private window, tests); then the defaults are used and nothing is kept.
 */
export class LayoutPrefs {
  private data: LayoutData;

  constructor(private readonly storage: Storage | null = safeStorage()) {
    this.data = this.read();
  }

  get(): Readonly<LayoutData> {
    return this.data;
  }

  update(patch: Partial<Omit<LayoutData, 'schemaVersion'>>): void {
    this.data = { ...this.data, ...patch };
    try {
      this.storage?.setItem(KEY, JSON.stringify(this.data));
    } catch {
      // Full or blocked storage: the layout just isn't remembered.
    }
  }

  private read(): LayoutData {
    const base = defaultLayout();
    try {
      const raw = this.storage?.getItem(KEY);
      if (!raw) return base;
      const saved = JSON.parse(raw) as Partial<LayoutData> & Record<string, unknown>;
      if (saved.schemaVersion !== 1) return base;
      return {
        // Keep fields a newer version may have added.
        ...saved,
        schemaVersion: 1,
        timelineHeight: positive(saved.timelineHeight),
        timelineCollapsed: saved.timelineCollapsed === true,
        dockWidth: {
          left: positive(saved.dockWidth?.left),
          right: positive(saved.dockWidth?.right),
        },
        docks: { left: idOrNull(saved.docks?.left), right: idOrNull(saved.docks?.right) },
      };
    } catch {
      return base;
    }
  }
}

function positive(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : null;
}

function idOrNull(v: unknown): string | null {
  return typeof v === 'string' && v.length > 0 ? v : null;
}

function safeStorage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}
