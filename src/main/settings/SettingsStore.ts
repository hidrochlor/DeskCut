import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import type { AppSettings } from '@shared/ipc';
import { isRecord, runMigrations, type Migration } from '@shared/schema/migrations';
import { parseRecent } from '../projects/recentProjects';
import { parseKit } from '@shared/style/brandKit';
import { parseRecipes } from '@shared/recipes/recipe';
import { isSpeechLanguage } from '@shared/speech/transcript';
import type { ExportDefaults, SpeechSettings } from '@shared/ipc';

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
      brandKit: parseKit(this.data['brandKit']),
      speech: parseSpeech(this.data['speech']),
      exportDefaults: parseExportDefaults(this.data['exportDefaults']),
      recipes: parseRecipes(this.data['recipes']),
      ...(typeof this.data['lastImportFolder'] === 'string'
        ? { lastImportFolder: this.data['lastImportFolder'] }
        : {}),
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

  /**
   * The secret an AI app's MCP program must send. Made on first use, kept in this file only
   * (never sent to the UI as part of the settings).
   */
  aiKey(): string {
    const key = this.data['aiKey'];
    return typeof key === 'string' && key.startsWith('dk-') ? key : this.newAiKey();
  }

  newAiKey(): string {
    const key = makeKey();
    this.data = { ...this.data, aiKey: key, schemaVersion: SETTINGS_SCHEMA_VERSION };
    this.write();
    return key;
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

const KEY_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';

/** "dk-7Q4K-M2XP-91LA-ZX3C": 16 random characters, no look-alikes (0/O, 1/I). */
export function makeKey(): string {
  const bytes = randomBytes(16);
  const chars = Array.from(bytes, (b) => KEY_ALPHABET[b % KEY_ALPHABET.length]).join('');
  return `dk-${chars.match(/.{4}/g)?.join('-') ?? chars}`;
}

/** Speech-to-text choices; anything unknown falls back to the fast model and detection. */
export function parseSpeech(raw: unknown): SpeechSettings {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  return {
    model: r['model'] === 'small' ? 'small' : 'base',
    language: isSpeechLanguage(r['language']) ? r['language'] : 'auto',
  };
}

/** What the Export panel starts with; unknown values fall back to 1080p with Quick Sync. */
export function parseExportDefaults(raw: unknown): ExportDefaults {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const quality = r['quality'] === '720p' || r['quality'] === 'original' ? r['quality'] : '1080p';
  return { quality, hardware: r['hardware'] !== false };
}
