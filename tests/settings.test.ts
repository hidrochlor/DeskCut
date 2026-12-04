// @vitest-environment node
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseExportDefaults, SettingsStore } from '../src/main/settings/SettingsStore';
import { DEFAULT_KIT, parseKit } from '../src/shared/style/brandKit';

const tempFile = (): string => join(mkdtempSync(join(tmpdir(), 'deskcut-settings-')), 'settings.json');

describe('SettingsStore', () => {
  it('starts with defaults when there is no file', () => {
    expect(new SettingsStore(tempFile()).get()).toEqual({
      schemaVersion: 1,
      watchFolder: null,
      recentProjects: [],
      projectsFolder: 'DeskCut',
      brandKit: DEFAULT_KIT,
      speech: { model: 'base', language: 'auto' },
      exportDefaults: { quality: '1080p', hardware: true },
      recipes: [],
    });
  });

  it('keeps recipes for all projects, dropping broken ones', () => {
    const file = tempFile();
    const recipe = { name: 'Fade up', params: [], steps: [{ op: 'set_shape', shape: '1:1' }] };
    new SettingsStore(file).update({ recipes: [recipe as never, { name: 'Broken', steps: [] } as never] });
    expect(new SettingsStore(file).get().recipes?.map((r) => r.id)).toEqual(['fade-up']);
  });

  it('saves the brand kit, cleaning anything it does not understand', () => {
    const file = tempFile();
    const store = new SettingsStore(file);
    store.update({
      brandKit: parseKit({ accent: '#123456', headingFont: 'Comic Sans', rules: ['Fades only'] }),
    });
    const kit = new SettingsStore(file).get().brandKit!;
    expect(kit.accent).toBe('#123456');
    expect(kit.headingFont).toBe(DEFAULT_KIT.headingFont);
    expect(kit.rules).toEqual([{ text: 'Fades only', on: true }]);
  });

  it('uses the default projects folder until one is picked, and can go back to it', () => {
    const file = tempFile();
    const store = new SettingsStore(file, { projectsFolder: 'C:\\Users\\me\\Videos\\DeskCut' });
    expect(store.get().projectsFolder).toBe('C:\\Users\\me\\Videos\\DeskCut');
    store.update({ projectsFolder: 'D:\\Edits' });
    expect(new SettingsStore(file).get().projectsFolder).toBe('D:\\Edits');
    store.update({ projectsFolder: null });
    expect(store.get().projectsFolder).toBe('C:\\Users\\me\\Videos\\DeskCut');
  });

  it('keeps export defaults, falling back for values it does not know', () => {
    const file = tempFile();
    new SettingsStore(file).update({ exportDefaults: { quality: '720p', hardware: false } });
    expect(new SettingsStore(file).get().exportDefaults).toEqual({ quality: '720p', hardware: false });
    expect(parseExportDefaults({ quality: '8k', hardware: 'yes' })).toEqual({
      quality: '1080p',
      hardware: true,
    });
  });

  it('saves and reloads', () => {
    const file = tempFile();
    new SettingsStore(file).update({ watchFolder: 'C:\\Recordings' });
    expect(new SettingsStore(file).get().watchFolder).toBe('C:\\Recordings');
  });

  it('upgrades an old file and keeps fields it does not know', () => {
    const file = tempFile();
    writeFileSync(file, JSON.stringify({ fromTheFuture: true }));
    const store = new SettingsStore(file);
    expect(store.get().watchFolder).toBeNull();
    store.update({ watchFolder: '/x' });
    expect(JSON.parse(readFileSync(file, 'utf8'))).toMatchObject({
      schemaVersion: 1,
      fromTheFuture: true,
      watchFolder: '/x',
    });
  });

  it('falls back to defaults when the file is broken', () => {
    const file = tempFile();
    writeFileSync(file, '{not json');
    expect(new SettingsStore(file).get().watchFolder).toBeNull();
  });
});
