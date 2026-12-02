import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import type { AppSettings } from '@shared/ipc';
import { isRecord, runMigrations, type Migration } from '@shared/schema/migrations';
import { parseRecent } from '../projects/recentProjects';

export const SETTINGS_SCHEMA_VERSION = 1;

export const settingsMigrations: readonly Migration[] = [
  {
    from: 0,
    to: 1,
    note: 'Add schemaVersion and the watched folder setting.',
    up: (data) => ({ watchFolder: null, ...data }),
  },
];

export function defaultSettings(): AppSettings {
  return { schemaVersion: SETTINGS_SCHEMA_VERSION, watchFolder: null };
}

/** App-wide settings in one JSON file. Unknown fields from newer versions are kept on save. */
export interface SettingsDefaults {
  /** Used while the user hasn't picked a projects folder. */
  projectsFolder: string;
}

export class SettingsStore {
  private data: Record<string, unknown>;

  constructor(
    private readonly file: string,
    private readonly defaults: SettingsDefaults = { projectsFolder: 'DeskCut' },
  ) {
    this.data = this.read();
  }

  get(): AppSettings {
    const watchFolder = typeof this.data['watchFolder'] === 'string' ? this.data['watchFolder'] : null;
    return {
      schemaVersion: SETTINGS_SCHEMA_VERSION,
      watchFolder,
      recentProjects: parseRecent(this.data['recentProjects']),
      projectsFolder:
        typeof this.data['projectsFolder'] === 'string' && this.data['projectsFolder']
          ? this.data['projectsFolder']
          : this.defaults.projectsFolder,
    };
  }

  /** `projectsFolder: null` goes back to the default. */
  update(
    patch: Partial<Omit<AppSettings, 'schemaVersion' | 'projectsFolder'>> & {
      projectsFolder?: string | null;
    },
  ): AppSettings {
    this.data = { ...this.data, ...patch, schemaVersion: SETTINGS_SCHEMA_VERSION };
    this.write();
    return this.get();
  }

  private read(): Record<string, unknown> {
    if (!existsSync(this.file)) return { ...defaultSettings() };
    try {
      const raw: unknown = JSON.parse(readFileSync(this.file, 'utf8'));
      return runMigrations(isRecord(raw) ? raw : {}, settingsMigrations, SETTINGS_SCHEMA_VERSION);
    } catch (error) {
      console.error('Settings file could not be read; using defaults.', error);
      return { ...defaultSettings() };
    }
  }

  /** Writes to a temporary file first, so a crash mid-write never leaves a broken settings file. */
  private write(): void {
    mkdirSync(dirname(this.file), { recursive: true });
    const temp = `${this.file}.tmp`;
    writeFileSync(temp, JSON.stringify(this.data, null, 2));
    renameSync(temp, this.file);
  }
}
