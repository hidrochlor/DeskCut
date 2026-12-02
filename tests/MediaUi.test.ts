import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppSettings, DeskCutApi, MediaEvent } from '@shared/ipc';
import type { MediaItem } from '@shared/types/project';
import { Shell } from '@renderer/shell/Shell';
import { fakeAi } from './helpers/fakeAi';
import { fakeSpeech } from './helpers/fakeSpeech';
import { fakeExport } from './helpers/fakeExport';
import { createAppContext, type AppContext } from '@renderer/state/AppContext';

function fakeApi() {
  const aiFake = fakeAi();
  const exporter = fakeExport();
  let listener: ((e: MediaEvent) => void) | null = null;
  let settings: AppSettings = { schemaVersion: 1, watchFolder: null };
  const api: DeskCutApi = {
    apiVersion: 2,
    app: {
      getInfo: async () => ({ name: 'DeskCut', version: '0.1.0', platform: 'win32' }),
      onBeforeClose: () => () => undefined,
      readyToClose: () => undefined,
    },
    media: {
      pickFiles: vi.fn(async () => ['C:\\Rec\\a.mp4']),
      actionTrack: vi.fn(async () => ({ schemaVersion: 1 as const, rate: 2, x: [] })),
      import: vi.fn(async () => undefined),
      pathForFile: (file: File) => `C:\\Drop\\${file.name}`,
      onEvent: (l) => {
        listener = l;
        return () => (listener = null);
      },
    },
    settings: {
      get: async () => settings,
      pickWatchFolder: async () => 'D:\\Recordings',
      setWatchFolder: async (path) => (settings = { ...settings, watchFolder: path }),
      pickProjectsFolder: async () => 'D:\\Edits',
      setProjectsFolder: async (path) => (settings = { ...settings, projectsFolder: path ?? 'V:\\DeskCut' }),
      setBrandKit: async (brandKit) => (settings = { ...settings, brandKit }),
      setSpeech: async (speech) => (settings = { ...settings, speech }),
      setExportDefaults: async (exportDefaults) => (settings = { ...settings, exportDefaults }),
    },
    speech: fakeSpeech().api,
    text: { store: async (key) => `C:\\cache\\${key}.png` },
    export: exporter.api,
    ai: aiFake.api,
    project: {
      create: vi.fn(),
      open: vi.fn(),
      save: vi.fn(),
      recent: async () => [],
      rename: async () => [],
      remove: async () => [],
      locateMedia: vi.fn(),
    },
  };
  return { api, send: (e: MediaEvent) => listener?.(e) };
}

const item: MediaItem = {
  id: 'med_1',
  path: 'C:\\Rec\\clip one.mp4',
  name: 'clip one.mp4',
  kind: 'video',
  durationSec: 295,
  addedAt: '2026-12-01T10:00:00Z',
  info: {
    durationSec: 295,
    hasVideo: true,
    hasAudio: true,
    variableFrameRate: true,
    rotation: 0,
    width: 1920,
    height: 1080,
    fps: 60,
  },
};

let ctx: AppContext;
let shell: Shell;
let root: HTMLElement;
let fake: ReturnType<typeof fakeApi>;
let stopBridge: () => void;

beforeEach(async () => {
  fake = fakeApi();
  root = document.createElement('div');
  document.body.append(root);
  ctx = createAppContext({ api: fake.api });
  stopBridge = ctx.media.start();
  shell = new Shell(ctx).mount(root);
  await Promise.resolve();
});

afterEach(() => {
  stopBridge();
  shell.destroy();
  root.remove();
});

const openMedia = () => root.querySelector<HTMLButtonElement>('[data-rail="media"]')?.click();
const row = () => root.querySelector<HTMLElement>('[data-media="med_1"]');

describe('Media panel', () => {
  it('shows imported files with their status as events arrive', () => {
    openMedia();
    fake.send({ type: 'added', item, source: 'import' });
    expect(row()?.textContent).toContain('clip one.mp4');
    expect(row()?.textContent).toContain('4:55 · 1080p60');
    expect(row()?.dataset['status']).toBe('preparing');

    fake.send({ type: 'job', job: { mediaId: 'med_1', step: 'proxy', state: 'running', progress: 0.5 } });
    expect(row()?.textContent).toContain('Preparing 50%');

    fake.send({
      type: 'updated',
      id: 'med_1',
      patch: { thumbnailPath: '/c/t.jpg', waveformPath: '/c/w.json', proxyPath: '/c/p.mp4' },
    });
    expect(row()?.dataset['status']).toBe('ready');
    expect(row()?.querySelector('img')?.getAttribute('src')).toBe('deskcut-media://file/%2Fc%2Ft.jpg');
    expect(root.querySelector('.dc-media__stats')?.textContent).toContain('1/1');
    expect(row()?.querySelector('.dc-media__status')?.textContent).toBe('Not used');
    ctx.edit.addMedia('med_1');
    expect(row()?.querySelector('.dc-media__status')?.textContent).toBe('On timeline');
  });

  it('lists files that could not be imported', () => {
    openMedia();
    fake.send({ type: 'skipped', path: 'C:\\x\\notes.txt', reason: 'Not a supported file type.' });
    expect(root.querySelector('.dc-media__skipped')?.textContent).toContain(
      'notes.txt — Not a supported file type.',
    );
  });

  it('Import asks for files and sends them to the app', async () => {
    openMedia();
    root.querySelector<HTMLButtonElement>('.dc-media__import')?.click();
    await vi.waitFor(() => expect(fake.api.media.import).toHaveBeenCalledWith(['C:\\Rec\\a.mp4']));
  });

  it('choosing a watch folder shows it', async () => {
    openMedia();
    root.querySelector<HTMLButtonElement>('.dc-media__folder')?.click();
    await vi.waitFor(() =>
      expect(root.querySelector('.dc-media__folder')?.textContent).toBe('D: › Recordings'),
    );
  });

  it('dropping files on the window imports them and opens Media', async () => {
    const file = new File(['x'], 'dropped.mov');
    const drop = new Event('drop', { cancelable: true }) as DragEvent;
    Object.defineProperty(drop, 'dataTransfer', { value: { files: [file], types: ['Files'] } });
    window.dispatchEvent(drop);
    expect(drop.defaultPrevented).toBe(true);
    expect(root.querySelector<HTMLElement>('.dc-panel')?.dataset['panel']).toBe('media');
    await vi.waitFor(() => expect(fake.api.media.import).toHaveBeenCalledWith(['C:\\Drop\\dropped.mov']));
  });

  it('the canvas reflects imported files', () => {
    fake.send({ type: 'added', item, source: 'watch' });
    expect(root.querySelector('.dc-frame__empty-title')?.textContent).toBe('1 file imported');
  });
});

describe('without the app (plain browser)', () => {
  it('import is disabled with an explanation', () => {
    const local = document.createElement('div');
    const c = createAppContext();
    c.media.start();
    const s = new Shell(c).mount(local);
    local.querySelector<HTMLButtonElement>('[data-rail="media"]')?.click();
    expect(local.querySelector<HTMLButtonElement>('.dc-media__import')?.disabled).toBe(true);
    expect(local.querySelector('.dc-media__empty')?.textContent).toContain('inside the DeskCut app');
    s.destroy();
  });
});
