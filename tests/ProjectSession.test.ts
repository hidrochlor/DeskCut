import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppSettings, DeskCutApi, OpenedProject } from '@shared/ipc';
import type { BrandKit } from '@shared/style/brandKit';
import type { ExportDefaults, SpeechSettings } from '@shared/ipc';
import { fakeSpeech } from './helpers/fakeSpeech';
import { createProject } from '@shared/project/createProject';
import { DeleteClips, RippleDelete } from '@shared/commands/clipCommands';
import { SetRowFlag } from '@shared/commands/rowCommands';
import { activeVersion } from '@shared/project/createProject';
import { versionDuration } from '@shared/timeline/timeline';
import type { Project } from '@shared/types/project';
import type { Proposal } from '@shared/types/proposals';
import { startShortcuts } from '@renderer/services/Shortcuts';
import { TextImages } from '@renderer/services/TextImages';
import { Shell } from '@renderer/shell/Shell';
import { fakeAi } from './helpers/fakeAi';
import { fakeChat } from './helpers/fakeChat';
import { fakeExport } from './helpers/fakeExport';
import { createAppContext, type AppContext } from '@renderer/state/AppContext';
import { MEDIA } from './helpers/project';

function fakeApi() {
  const aiFake = fakeAi();
  const chatFake = fakeChat();
  const speechFake = fakeSpeech();
  const exporter = fakeExport('Intel Quick Sync');
  const settings: AppSettings = {
    schemaVersion: 1,
    watchFolder: null,
    projectsFolder: 'C:\\Videos\\DeskCut',
  };
  let beforeClose: (() => void) | null = null;
  const saved: Project[] = [];
  const api = {
    apiVersion: 3,
    app: {
      getInfo: async () => ({ name: 'DeskCut', version: '0.1.0', platform: 'win32' }),
      onBeforeClose: (l: () => void) => {
        beforeClose = l;
        return () => (beforeClose = null);
      },
      readyToClose: vi.fn(),
    },
    media: {
      pickFiles: vi.fn(async () => ['C:\\Rec\\a.mp4', 'C:\\Rec\\b.mp4']),
      actionTrack: vi.fn(async () => ({
        schemaVersion: 1 as const,
        rate: 2,
        // The action moves from the left to the right over 10 s.
        x: Array.from({ length: 21 }, (_, i) => Math.round((0.2 + (0.6 * i) / 20) * 1000) / 1000),
      })),
      import: vi.fn(async () => undefined),
      pathForFile: (f: File) => `C:\\Drop\\${f.name}`,
      onEvent: () => () => undefined,
    },
    settings: {
      get: async (): Promise<AppSettings> => ({ ...settings }),
      pickWatchFolder: async () => null,
      setWatchFolder: async () => ({ ...settings }),
      pickProjectsFolder: vi.fn(async (): Promise<string | null> => 'D:\\Edits'),
      setProjectsFolder: vi.fn(async (path: string | null): Promise<AppSettings> => {
        settings.projectsFolder = path ?? 'C:\\Videos\\DeskCut';
        return { ...settings };
      }),
      setBrandKit: vi.fn(async (kit: BrandKit): Promise<AppSettings> => {
        settings.brandKit = kit;
        return { ...settings };
      }),
      setSpeech: vi.fn(async (speech: SpeechSettings): Promise<AppSettings> => {
        settings.speech = speech;
        return { ...settings };
      }),
      setExportDefaults: vi.fn(async (exportDefaults: ExportDefaults): Promise<AppSettings> => {
        settings.exportDefaults = exportDefaults;
        return { ...settings };
      }),
    },
    text: { store: vi.fn(async (key: string, _png: Uint8Array): Promise<string> => `C:\\cache\\${key}.png`) },
    export: exporter.api,
    ai: aiFake.api,
    chat: chatFake.api,
    speech: speechFake.api,
    project: {
      create: vi.fn(async (name: string, type: Project['type']): Promise<OpenedProject> => ({
        folder: `C:\\Videos\\DeskCut\\${name}`,
        project: createProject(name, type),
        missing: [],
      })),
      open: vi.fn(async (): Promise<OpenedProject | null> => ({
        folder: 'C:\\Videos\\DeskCut\\Old',
        project: { ...createProject('Old'), media: MEDIA.map((m) => ({ ...m })) },
        missing: ['m-song'],
      })),
      save: vi.fn(async (_folder: string, project: Project) => {
        saved.push(project);
        return { savedAt: new Date().toISOString() };
      }),
      recent: vi.fn(async () => [
        {
          folder: 'C:\\P\\Ep 11',
          name: 'Weekly upload — Ep. 11',
          type: 'talking' as const,
          durationSec: 580,
          updatedAt: new Date().toISOString(),
        },
      ]),
      locateMedia: vi.fn(async () => ({ path: 'D:\\music\\song.mp3' })),
      rename: vi.fn(async (folder: string, name: string) => [
        { folder, name, type: 'talking' as const, durationSec: 580, updatedAt: new Date().toISOString() },
      ]),
      remove: vi.fn(async () => []),
    },
  } satisfies DeskCutApi;
  return {
    api,
    saved,
    exporter,
    ai: aiFake,
    chat: chatFake,
    speech: speechFake,
    close: () => beforeClose?.(),
  };
}

let fake: ReturnType<typeof fakeApi>;
let ctx: AppContext;
let shell: Shell;
let root: HTMLElement;
const stops: Array<() => void> = [];
const q = <T extends Element = HTMLElement>(s: string): T | null => root.querySelector<T>(s);
const all = (s: string): HTMLElement[] => Array.from(root.querySelectorAll<HTMLElement>(s));
const flush = (): Promise<void> => new Promise((r) => setTimeout(r, 0));

beforeAll(() => {
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(() => Promise.resolve());
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => undefined);
  vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => undefined);
});

beforeEach(async () => {
  fake = fakeApi();
  root = document.createElement('div');
  document.body.append(root);
  ctx = createAppContext({ api: fake.api, session: { autosaveMs: 5 } });
  stops.push(
    ctx.media.start(),
    ctx.session.start(),
    ctx.exporter.start(),
    ctx.ai.start(),
    startShortcuts(ctx),
  );
  shell = new Shell(ctx).mount(root);
  await ctx.session.showStartScreen();
});

afterEach(() => {
  for (const stop of stops.splice(0)) stop();
  shell.destroy();
  root.remove();
});

describe('Start screen', () => {
  it('shows the new-project form and recent projects', () => {
    expect(q('.dc-start')?.hidden).toBe(false);
    expect(all('.dc-start__kind').map((k) => k.textContent)).toEqual([
      'Talking / vlog',
      'Gaming / streams',
      'Tutorial / lecture',
      'Event',
      'Other',
    ]);
    expect(q('.dc-start__recent-name')?.textContent).toBe('Weekly upload — Ep. 11');
    expect(q('.dc-start__recent-meta')?.textContent).toBe('9:40 · just now');
  });

  it('renames a recent project in place', async () => {
    q<HTMLButtonElement>('[aria-label="Rename Weekly upload — Ep. 11"]')!.click();
    const input = q<HTMLInputElement>('.dc-start__recent-input')!;
    expect(input.value).toBe('Weekly upload — Ep. 11');
    input.value = 'Ep. 11 — final';
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    await vi.waitFor(() => expect(q('.dc-start__recent-name')?.textContent).toBe('Ep. 11 — final'));
    expect(fake.api.project.rename).toHaveBeenCalledWith('C:\\P\\Ep 11', 'Ep. 11 — final');
    expect(fake.api.project.open).not.toHaveBeenCalled();

    // Escape keeps the old name.
    q<HTMLButtonElement>('[aria-label="Rename Ep. 11 — final"]')!.click();
    q<HTMLInputElement>('.dc-start__recent-input')!.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape' }),
    );
    expect(q('.dc-start__recent-input')).toBeNull();
    expect(fake.api.project.rename).toHaveBeenCalledTimes(1);
  });

  it('asks before deleting, and offers list-only or the Recycle Bin', async () => {
    q<HTMLButtonElement>('[aria-label="Delete Weekly upload — Ep. 11"]')!.click();
    expect(q('.dc-start__recent-ask')?.textContent).toBe('Delete “Weekly upload — Ep. 11”?');
    all('.dc-start__recent-choice')
      .find((b) => b.textContent === 'Cancel')!
      .click();
    expect(q('.dc-start__recent-name')?.textContent).toBe('Weekly upload — Ep. 11');
    expect(fake.api.project.remove).not.toHaveBeenCalled();

    q<HTMLButtonElement>('[aria-label="Delete Weekly upload — Ep. 11"]')!.click();
    all('.dc-start__recent-choice')
      .find((b) => b.textContent === 'Move to Recycle Bin')!
      .click();
    await vi.waitFor(() => expect(q('.dc-start__empty')?.textContent).toBe('Your projects show up here.'));
    expect(fake.api.project.remove).toHaveBeenCalledWith('C:\\P\\Ep 11', true);
  });

  it('creates a project with the chosen name and type, then imports picked files', async () => {
    q<HTMLInputElement>('.dc-start__name')!.value = 'Ep. 12';
    all('.dc-start__kind')
      .find((k) => k.textContent === 'Gaming / streams')!
      .click();
    q<HTMLButtonElement>('.dc-start__browse')!.click();
    await flush();
    expect(q('.dc-start__drop-title')?.textContent).toBe('2 files ready to import');

    all('.dc-start__create-plain')[0]!.click();
    await flush();
    await flush();
    expect(fake.api.project.create).toHaveBeenCalledWith('Ep. 12', 'gaming');
    expect(fake.api.media.import).toHaveBeenCalledWith(['C:\\Rec\\a.mp4', 'C:\\Rec\\b.mp4']);
    expect(q('.dc-start')?.hidden).toBe(true);
    expect(ctx.store.get().session).toMatchObject({
      screen: 'editor',
      folder: 'C:\\Videos\\DeskCut\\Ep. 12',
      save: 'saved',
    });
    expect(q('.dc-topbar__name')?.textContent).toBe('Ep. 12');
  });

  it('"Create & connect AI" opens the connect dialog', async () => {
    q<HTMLButtonElement>('.dc-start__create')!.click();
    await flush();
    await flush();
    expect(q('.dc-panel')?.dataset['panel']).toBe('settings');
    expect(q('.dc-settings__tab[aria-selected="true"]')?.textContent).toBe('MCP');
  });

  it('editing keys do nothing on the Start screen', () => {
    const before = ctx.store.get();
    window.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', code: 'Space' }));
    expect(ctx.store.get().editor.playing).toBe(before.editor.playing);
  });

  it('files dropped on the Start screen wait for the new project', () => {
    const drop = new Event('drop', { cancelable: true }) as DragEvent;
    Object.defineProperty(drop, 'dataTransfer', {
      value: { files: [new File(['x'], 'cam.mp4')], types: ['Files'] },
    });
    window.dispatchEvent(drop);
    expect(ctx.store.get().session.pending).toEqual(['C:\\Drop\\cam.mp4']);
    expect(fake.api.media.import).not.toHaveBeenCalled();
  });
});

describe('saving', () => {
  beforeEach(async () => {
    await ctx.session.create('Ep. 12', 'talking');
  });

  it('saves by itself shortly after a change, and the save dot says so', async () => {
    const label = (): string | null | undefined => q('.dc-save')?.getAttribute('aria-label');
    expect(label()).toBe('Saved');
    ctx.actions.setAspect('9:16');
    expect(label()).toBe('Edited');
    await new Promise((r) => setTimeout(r, 30));
    expect(fake.saved).toHaveLength(1);
    expect(fake.saved[0]!.versions[0]!.aspect).toBe('9:16');
    expect(label()).toBe('Saved');
  });

  it('Ctrl+S saves at once; nothing is written when nothing changed', async () => {
    await ctx.session.saveNow();
    expect(fake.saved).toHaveLength(0);
    ctx.actions.renameProject('Ep. 12 final');
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 's', ctrlKey: true }));
    await flush();
    expect(fake.saved.map((p) => p.name)).toEqual(['Ep. 12 final']);
  });

  it('a failed save is shown and can be retried', async () => {
    fake.api.project.save.mockRejectedValueOnce(
      new Error("Error invoking remote method 'project:save': Error: Disk full"),
    );
    ctx.actions.setAspect('1:1');
    await ctx.session.saveNow();
    expect(ctx.store.get().session).toMatchObject({ save: 'failed', saveError: 'Disk full' });
    expect(q('.dc-save')?.getAttribute('aria-label')).toContain("Couldn't save");
    q<HTMLButtonElement>('.dc-save')!.click();
    await flush();
    expect(ctx.store.get().session.save).toBe('saved');
  });

  it('closing the window saves first, then lets it close', async () => {
    ctx.actions.setAspect('9:16');
    fake.close();
    await flush();
    await flush();
    expect(fake.saved).toHaveLength(1);
    expect(fake.api.app.readyToClose).toHaveBeenCalled();
  });
});

describe('opening', () => {
  it('opens a project with fresh undo history and flags missing files', async () => {
    await ctx.session.open();
    const state = ctx.store.get();
    expect(state.project.name).toBe('Old');
    expect(state.history.past).toHaveLength(0);
    expect(state.session.missing).toEqual(['m-song']);
    expect(q('.dc-toast')?.textContent).toMatch(/1 file couldn't be found/);

    ctx.actions.openPanel('media');
    const find = q<HTMLButtonElement>('[data-media="m-song"] .dc-media__find')!;
    expect(find.textContent).toBe('Missing · find');
    find.click();
    await flush();
    expect(ctx.store.get().session.missing).toEqual([]);
    expect(ctx.store.get().project.media.find((m) => m.id === 'm-song')?.path).toBe('D:\\music\\song.mp3');
  });

  it('the logo goes back to the Start screen after saving', async () => {
    await ctx.session.create('A', 'other');
    ctx.actions.setAspect('1:1');
    q<HTMLButtonElement>('.dc-topbar__logo')!.click();
    await flush();
    await flush();
    expect(fake.saved).toHaveLength(1);
    expect(ctx.store.get().session.screen).toBe('start');
  });
});

describe('Settings', () => {
  it('on the Start screen opens at Import & folders and changes the projects folder', async () => {
    q<HTMLButtonElement>('.dc-start__gear')!.click();
    expect(q('.dc-settings__title')?.textContent).toBe('Import & folders');
    expect(all('.dc-settings__nav-item').map((b) => b.textContent)).not.toContain('This project');
    await vi.waitFor(() => expect(q('.dc-settings__path')?.textContent).toBe('C:\\Videos\\DeskCut'));
    all('.dc-settings__btn')
      .find((b) => b.textContent === 'Change')!
      .click();
    await vi.waitFor(() => expect(q('.dc-settings__path')?.textContent).toBe('D:\\Edits'));
    expect(fake.api.settings.setProjectsFolder).toHaveBeenCalledWith('D:\\Edits');
  });

  it('in the editor shows this project and changes its resolution and frame rate', async () => {
    await ctx.session.create('Ep. 12', 'talking');
    ctx.actions.openPanel('settings');
    expect(q('.dc-settings__title')?.textContent).toBe('This project');
    const res = q<HTMLSelectElement>('#dc-set-res')!;
    res.value = '2560x1440';
    res.dispatchEvent(new Event('change'));
    const fps = q<HTMLSelectElement>('#dc-set-fps')!;
    fps.value = '60';
    fps.dispatchEvent(new Event('change'));
    expect(ctx.store.get().project.settings).toMatchObject({ width: 2560, height: 1440, fps: 60 });
    expect(q('.dc-settings__saved')?.textContent).toBe('SAVED IN · C:\\Videos\\DeskCut\\Ep. 12');
  });
});

describe('Export panel', () => {
  beforeEach(async () => {
    await ctx.session.create('Ep. 12', 'gaming');
  });

  it('suggests a file in the project folder and exports with the chosen settings', async () => {
    ctx.actions.mediaAdded({ ...MEDIA[0]! });
    ctx.edit.addMedia('m-video');
    ctx.actions.openPanel('export');
    await vi.waitFor(() =>
      expect(q('.dc-export__path')?.textContent).toContain('SAVE TO · DeskCut › Ep. 12'),
    );
    expect(q('.dc-export__row-text')?.textContent).toBe('Faster export (Intel Quick Sync)');
    all('.dc-export__chip')
      .find((c) => c.textContent === '720p')!
      .click();
    all('.dc-export__chip')
      .find((c) => c.textContent === '9:16 Short')!
      .click();
    q<HTMLButtonElement>('.dc-export__primary')!.click();
    await vi.waitFor(() => expect(fake.exporter.requests).toHaveLength(1));
    expect(fake.exporter.requests[0]).toMatchObject({
      quality: '720p',
      aspect: '9:16',
      hardware: true,
      output: 'C:\\Videos\\DeskCut\\Ep. 12\\Ep. 12.mp4',
    });

    fake.exporter.send({ type: 'progress', progress: 0.42, etaSec: 70 });
    expect(q('.dc-export__status')?.textContent).toBe('Exporting 42% · about 1:10 left');
    fake.exporter.send({ type: 'done', output: 'C:\\Videos\\DeskCut\\Ep. 12\\Ep. 12.mp4', elapsedSec: 9 });
    fake.exporter.finish();
    expect(q('.dc-export__done')?.textContent).toBe('Saved · Ep. 12.mp4');
    all('.dc-export__primary')
      .find((b) => b.textContent === 'Show in folder')!
      .click();
    expect(fake.api.export.reveal).toHaveBeenCalledWith('C:\\Videos\\DeskCut\\Ep. 12\\Ep. 12.mp4');
  });

  it('can be cancelled', async () => {
    ctx.actions.mediaAdded({ ...MEDIA[0]! });
    ctx.edit.addMedia('m-video');
    ctx.actions.openPanel('export');
    await vi.waitFor(() => expect(q<HTMLButtonElement>('.dc-export__primary')?.disabled).toBe(false));
    q<HTMLButtonElement>('.dc-export__primary')!.click();
    await vi.waitFor(() => expect(q('.dc-export__status')).toBeTruthy());
    all('.dc-export__secondary')
      .find((b) => b.textContent === 'Cancel')!
      .click();
    await flush();
    expect(ctx.store.get().exporting.status).toBe('cancelled');
    expect(q('.dc-export__primary')?.textContent).toBe('Export video');
  });

  it('explains why it cannot export an empty timeline', async () => {
    await ctx.session.create('Empty', 'other');
    ctx.actions.openPanel('export');
    await flush();
    expect(q<HTMLButtonElement>('.dc-export__primary')?.disabled).toBe(true);
    expect(q('.dc-export__center')?.textContent).toBe('Put something on the timeline first.');
  });
});

describe('AI connection', () => {
  beforeEach(async () => {
    await ctx.session.create('Ep. 12', 'talking');
  });

  it('shares the open project with the AI side', async () => {
    await vi.waitFor(() => expect(fake.ai.snapshots.at(-1)?.project?.name).toBe('Ep. 12'));
    expect(fake.ai.snapshots.at(-1)?.folder).toBe('C:\\Videos\\DeskCut\\Ep. 12');
    await ctx.session.showStartScreen();
    await vi.waitFor(() => expect(fake.ai.snapshots.at(-1)?.project).toBeNull());
  });

  it('Connect screen: add to an app, copy, switches, status', async () => {
    q<HTMLButtonElement>('.dc-topbar__plug')!.click();
    expect(q('.dc-mcp__status')?.textContent).toBe('MCP not connected');
    expect(q('.dc-settings')).toBeNull();
    document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    expect(q('.dc-mcp')).toBeNull();
    q<HTMLButtonElement>('.dc-topbar__plug')!.click();
    q<HTMLButtonElement>('.dc-mcp__link')!.click();
    await vi.waitFor(() => expect(q('.dc-connect__key')?.textContent).toBe('dk-AAAA-BBBB-CCCC-DDDD'));
    expect(q('.dc-connect__status-text')?.textContent).toContain('Waiting for your AI to connect');

    q<HTMLButtonElement>('.dc-connect__primary')!.click();
    q<HTMLButtonElement>('.dc-connect__menu-item')!.click();
    await vi.waitFor(() =>
      expect(q('.dc-connect__message')?.textContent).toBe(
        'Added to Claude Desktop. Quit and reopen Claude Desktop to finish.',
      ),
    );

    expect(q('input[aria-label="Look at still frames when it asks"]')).toBeNull();

    fake.ai.send({ type: 'status', status: 'connected', client: 'Some AI app' });
    expect(q('.dc-connect__status-text')?.textContent).toContain('Connected · Some AI app');
    expect(q('.dc-topbar__plug-dot')?.dataset['status']).toBe('connected');

    openSettings('This project');
    const frames = q<HTMLInputElement>('input[aria-label="Look at still frames when it asks"]')!;
    frames.checked = false;
    frames.dispatchEvent(new Event('change'));
    expect(ctx.store.get().project.ai).toMatchObject({ frames: false, readTimeline: true });
  });

  it('activity lights the ✦ dot until the AI panel is opened', () => {
    fake.ai.send({ type: 'activity', at: '21:14', text: 'Read the timeline' });
    expect(ctx.store.get().ai.unread).toBe(1);
    expect(q('.dc-rail__dot')?.hasAttribute('hidden')).toBe(false);
    ctx.actions.openPanel('ai');
    expect(ctx.store.get().ai.unread).toBe(0);
    // P10: what an AI app looked at folds into one step group at the top of the Chat tab.
    q<HTMLButtonElement>('.dc-chat__steps--app .dc-chat__steps-head')!.click();
    expect(q('.dc-chat__steps--app .dc-chat__step')?.textContent).toBe('21:14Read the timeline');
    fake.ai.send({ type: 'activity', at: '21:15', text: 'Checked sound levels' });
    expect(ctx.store.get().ai.unread).toBe(0);
  });
});

describe('In-app chat (P10)', () => {
  beforeEach(async () => {
    await ctx.session.create('Ep. 12', 'talking');
    ctx.actions.mediaAdded({ ...MEDIA[0]! });
    ctx.edit.addMedia('m-video');
    ctx.actions.closePanel();
    await flush();
  });

  const box = () => q<HTMLTextAreaElement>('.dc-chat__input')!;
  const type = (text: string) => {
    box().value = text;
    box().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  };

  it('opens on the Chat tab and sends the message with the tagged clip and model', () => {
    ctx.actions.openPanel('ai');
    expect(q('.dc-ai__tab--on')?.textContent).toBe('Chat');
    expect(q('.dc-chat__cost')?.textContent).toBe('Your key · this chat $0.00');
    // + tags the selected clip.
    q<HTMLButtonElement>('.dc-chat__plus')!.click();
    expect(all('.dc-chat__chip-text').map((c) => c.textContent)).toEqual([
      expect.stringMatching(/ · 0:00–0:10$/),
    ]);
    q<HTMLSelectElement>('.dc-chat__model')!.value = 'best';
    q<HTMLSelectElement>('.dc-chat__model')!.dispatchEvent(new Event('change'));
    type('Keep the quiet part');
    expect(fake.chat.sent).toHaveLength(1);
    expect(fake.chat.sent[0]).toMatchObject({ text: 'Keep the quiet part', model: 'best' });
    expect(fake.chat.sent[0]!.tags[0]!.detail).toContain('clip "');
    expect(box().value).toBe('');
    expect(all('.dc-chat__chip')).toHaveLength(0);
    expect(q('.dc-chat__bubble')?.textContent).toBe('Keep the quiet part');
    expect(q('.dc-chat__mine .dc-chat__tag')).not.toBeNull();
    expect(q('.dc-chat__send')?.textContent).toBe('Stop');
    q<HTMLButtonElement>('.dc-chat__send')!.click();
    expect(fake.api.chat.stop).toHaveBeenCalled();
  });

  it('shows steps while it works, then the reply, a Review card and the cost', () => {
    ctx.actions.openPanel('ai');
    type('Cut the silences');
    fake.ai.send({ type: 'chat', event: { kind: 'step', turn: 't1', text: 'Read the timeline' } });
    expect(q('.dc-chat__steps--working .dc-chat__steps-title')?.textContent).toBe('Read the timeline');
    expect(q('.dc-chat__step')?.textContent).toBe('Read the timeline');
    fake.ai.send({
      type: 'proposal',
      proposal: {
        id: 'prop_c',
        versionId: ctx.store.get().project.activeVersionId,
        summary: 'Cut 2 silences',
        createdAt: new Date().toISOString(),
        client: 'DeskCut chat',
        changes: [{ id: 'c1', title: 'Remove a pause', ops: [{ op: 'delete_range', from: 1, to: 2 }] }],
        unsupported: [],
        status: 'pending',
      },
    });
    ctx.actions.openPanel('ai');
    fake.ai.send({ type: 'chat', event: { kind: 'proposal', turn: 't1', proposalId: 'prop_c' } });
    fake.ai.send({ type: 'chat', event: { kind: 'text', turn: 't1', text: 'Sent 1 change for review.' } });
    fake.ai.send({ type: 'chat', event: { kind: 'done', turn: 't1', cost: 0.0412, ms: 42_000 } });
    expect(q('.dc-chat__text')?.textContent).toBe('Sent 1 change for review.');
    // Done: the steps fold into one line with the time.
    expect(q('.dc-chat__steps-title')?.textContent).toBe('1 step');
    expect(q('.dc-chat__steps-time')?.textContent).toBe('42 s');
    expect(q('.dc-chat__step')).toBeNull();
    expect(q('.dc-chat__card-title')?.textContent).toBe('Cut 2 silences');
    expect(q('.dc-chat__cost')?.textContent).toBe('Your key · this chat ≈ $0.04');
    q<HTMLButtonElement>('.dc-chat__review')!.click();
    expect(q('.dc-panel')?.dataset['panel']).toBe('ai');
    expect(q('.dc-ai__reviewing')?.hidden).toBe(false);
    expect(q('.dc-review__meta, .dc-review')?.textContent).toContain('FROM THE CHAT');
  });

  it('shows errors on the reply and starts a new chat for another project', async () => {
    ctx.actions.openPanel('ai');
    type('Hello');
    fake.ai.send({ type: 'chat', event: { kind: 'error', turn: 't1', message: 'Out of credit.', cost: 0 } });
    expect(q('.dc-chat__error')?.textContent).toBe('Out of credit.');
    expect(q('.dc-chat__send')?.textContent).toBe('Send');
    await ctx.session.create('Ep. 13', 'talking');
    await flush();
    expect(ctx.store.get().chat.messages).toEqual([]);
    expect(fake.api.chat.reset).toHaveBeenCalled();
  });

  it('asks for a key when none is saved, and saves one from Settings', async () => {
    await fake.api.chat.clearKey();
    await ctx.chat.loadKey();
    ctx.actions.openPanel('ai');
    expect(q('.dc-chat__empty-title')?.textContent).toBe('Chat with your AI right here');
    expect(q<HTMLTextAreaElement>('.dc-chat__input')!.disabled).toBe(true);
    q<HTMLButtonElement>('.dc-chat__cta')!.click();
    expect(q('.dc-settings__tab[aria-selected="true"]')?.textContent).toBe('API key');
    const input = q<HTMLInputElement>('.dc-settings__key-input')!;
    expect(input.type).toBe('password');
    input.value = 'bad';
    input.dispatchEvent(new Event('input'));
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    await flush();
    expect(q('.dc-settings__key-note--bad')?.textContent).toBe('The key was refused.');
    const again = q<HTMLInputElement>('.dc-settings__key-input')!;
    again.value = 'sk-ant-good-ABCD';
    again.dispatchEvent(new Event('input'));
    again.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    await flush();
    expect(fake.api.chat.setKey).toHaveBeenLastCalledWith('anthropic', 'sk-ant-good-ABCD');
    expect(q('.dc-settings')?.textContent).toContain('Anthropic key ending ABCD');
  });
});

describe('Review (AI proposals)', () => {
  let clipId = '';
  const proposal = (over: Partial<Proposal> = {}): Proposal => ({
    id: 'prop_1',
    versionId: ctx.store.get().project.activeVersionId,
    summary: 'Tighter cut',
    request: 'Cut the slow parts and use fade in left',
    createdAt: new Date().toISOString(),
    client: 'Some AI app',
    changes: [
      {
        id: 'c1',
        title: 'Remove 2 slow stretches',
        detail: '−0:03',
        ops: [
          { op: 'delete_range', from: 1, to: 2 },
          { op: 'delete_range', from: 5, to: 7 },
        ],
      },
      { id: 'c2', title: 'Camera in the corner', ops: [{ op: 'set_clip', clip: clipId, layout: 'corner' }] },
    ],
    unsupported: [{ title: 'Fade in left', reason: "DeskCut can't do transitions yet." }],
    status: 'pending',
    ...over,
  });

  beforeEach(async () => {
    await ctx.session.create('Ep. 12', 'talking');
    ctx.actions.mediaAdded({ ...MEDIA[0]! });
    ctx.edit.addMedia('m-video');
    clipId = ctx.store.get().editor.selectedClipIds[0]!;
    ctx.actions.selectClips([]);
    ctx.actions.closePanel();
  });

  it('opens Review with every change ticked and shows what would be removed', () => {
    fake.ai.send({ type: 'proposal', proposal: proposal() });
    expect(q('.dc-panel')?.dataset['panel']).toBe('ai');
    expect(q('.dc-ai__reviewing')?.hidden).toBe(false);
    expect(all('.dc-review__item-title').map((t) => t.textContent)).toEqual([
      'Remove 2 slow stretches',
      'Camera in the corner',
    ]);
    expect(q('.dc-review__asked')?.textContent).toContain('Cut the slow parts');
    expect(q('.dc-review__unsupported')?.textContent).toContain(
      "Fade in left — DeskCut can't do transitions yet.",
    );
    expect(q('.dc-review__length')?.textContent).toBe('New length0:10 → 0:07');
    expect(all('.dc-tl__removed')).toHaveLength(2);
    expect(q('.dc-reviewbar')?.hidden).toBe(false);
    expect(ctx.store.get().project.requestedFeatures?.[0]?.text).toContain('Fade in left');

    // Unticking the cut removes the hatching and changes the length.
    all('.dc-review__item input')[0]!.dispatchEvent(new Event('change'));
    expect(all('.dc-tl__removed')).toHaveLength(0);
    expect(q('.dc-review__length')?.textContent).toBe('New length0:10 → 0:10');
  });

  it('applies the ticked changes as one undo step', () => {
    fake.ai.send({ type: 'proposal', proposal: proposal() });
    q<HTMLButtonElement>('.dc-review__apply')!.click();
    const state = ctx.store.get();
    expect(versionDuration(activeVersion(state.project))).toBe(7);
    expect(state.history.past.at(-1)?.label).toBe('AI: Tighter cut');
    expect(state.project.proposals?.[0]?.status).toBe('applied');
    expect(q('.dc-ai__reviewing')?.hidden).toBe(true);
    ctx.actions.undo();
    expect(versionDuration(activeVersion(ctx.store.get().project))).toBe(10);
  });

  it('"As new version" leaves the original alone', () => {
    fake.ai.send({ type: 'proposal', proposal: proposal() });
    all('.dc-review__secondary')[0]!.click();
    const project = ctx.store.get().project;
    expect(project.versions.map((v) => v.name)).toEqual(['Full cut', 'Full cut · AI']);
    expect(versionDuration(project.versions[0]!)).toBe(10);
    expect(versionDuration(activeVersion(project))).toBe(7);
  });

  it('preview shows the result, blocks other edits and is never saved', async () => {
    fake.ai.send({ type: 'proposal', proposal: proposal() });
    q<HTMLButtonElement>('.dc-reviewbar__btn')!.click();
    expect(versionDuration(activeVersion(ctx.store.get().project))).toBe(7);
    expect(q('.dc-reviewbar__text')?.textContent).toContain('Previewing 2 AI edits');
    expect(
      ctx.actions.execute(new SetRowFlag(activeVersion(ctx.store.get().project).rows[0]!.id, 'hidden', true)),
    ).toBe(false);
    await ctx.session.saveNow();
    expect(fake.saved.every((p) => versionDuration(p.versions[0]!) === 10)).toBe(true);
    q<HTMLButtonElement>('.dc-reviewbar__btn')!.click();
    expect(versionDuration(activeVersion(ctx.store.get().project))).toBe(10);
  });

  it('discard keeps the timeline and records the choice', () => {
    fake.ai.send({ type: 'proposal', proposal: proposal() });
    q<HTMLButtonElement>('.dc-review__discard')!.click();
    expect(ctx.store.get().project.proposals?.[0]?.status).toBe('discarded');
    expect(versionDuration(activeVersion(ctx.store.get().project))).toBe(10);
  });

  it('applies right away when the user allowed it', () => {
    ctx.actions.setAiPermissions({ autoApply: true });
    fake.ai.send({ type: 'proposal', proposal: proposal() });
    expect(versionDuration(activeVersion(ctx.store.get().project))).toBe(7);
    expect(ctx.store.get().project.proposals?.[0]?.status).toBe('applied');
  });

  it('flags changes that no longer fit after the user edited the timeline', () => {
    fake.ai.send({ type: 'proposal', proposal: proposal() });
    ctx.actions.closePanel();
    ctx.edit.splitAtPlayhead(); // nothing selected, playhead at 0: no-op notice
    ctx.actions.execute(new DeleteClips([clipId]));
    ctx.review.open('prop_1');
    expect(q('.dc-review__reason')?.textContent).toMatch(/No longer fits/);
  });

  it('the ✦ panel links to a waiting proposal', () => {
    ctx.actions.openPanel('layers');
    fake.ai.send({ type: 'proposal', proposal: proposal() });
    expect(q('.dc-panel')?.dataset['panel']).toBe('layers');
    ctx.actions.openPanel('ai');
    [...document.querySelectorAll<HTMLButtonElement>('.dc-ai__tab')]
      .find((t) => t.textContent?.startsWith('Edits'))!
      .click();
    q<HTMLButtonElement>('.dc-ai__review')!.click();
    expect(q('.dc-panel')?.dataset['panel']).toBe('ai');
    expect(q('.dc-ai__reviewing')?.hidden).toBe(false);
  });
});

describe('Text, Style and the brand kit', () => {
  beforeEach(async () => {
    await ctx.session.create('Ep. 12', 'talking');
  });

  const textClips = () => activeVersion(ctx.store.get().project).rows.find((r) => r.kind === 'text')!.clips;

  it('T adds a title at the playhead and opens it for typing', async () => {
    ctx.actions.setPlayhead(0);
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 't' }));
    expect(textClips()).toHaveLength(1);
    expect(q('.dc-clip__title')?.textContent).toBe('Your title');
    const area = q<HTMLTextAreaElement>('#dc-clip-text')!;
    area.value = 'Ep. 12 is here';
    area.dispatchEvent(new Event('change'));
    expect(textClips()[0]!.text).toBe('Ep. 12 is here');
    all('.dc-clip__kind')
      .find((b) => b.textContent === 'Caption')!
      .click();
    expect(textClips()[0]!.textKind).toBe('caption');
    ctx.actions.undo();
    expect(textClips()[0]!.textKind).toBe('title');
  });

  it('Style changes only this video, tags it, and resets; Text adds text to the canvas', () => {
    ctx.actions.openPanel('style');
    expect(all('.dc-style__own')).toHaveLength(0);
    all('.dc-style__chip')
      .filter((b) => b.closest('[aria-label="Caption position"]'))
      .find((b) => b.textContent === 'Top')!
      .click();
    expect(ctx.store.get().project.style).toEqual({ captionPosition: 'top' });
    expect(ctx.store.get().settings?.brandKit?.captionPosition ?? 'bottom').toBe('bottom');
    expect(all('.dc-style__own')).toHaveLength(1);
    q<HTMLButtonElement>('[aria-label="Reset captions to brand kit"]')!.click();
    expect(ctx.store.get().project.style).toBeUndefined();
    ctx.actions.openPanel('text');
    q<HTMLButtonElement>('.dc-text__add')!.click();
    expect(textClips()).toHaveLength(1);
    // The new text is listed under "On the canvas".
    expect(q('.dc-textp__words')?.textContent).toBe('Your title');
  });

  it('Style panel lists the changes and saves the picked ones to the brand kit', async () => {
    ctx.style.set('highlight', '#00ff00');
    ctx.style.set('headingFont', 'Bitter');
    ctx.actions.openPanel('style');
    expect(q('.dc-stylep__sub')?.textContent).toBe('BASED ON BRAND KIT · 2 CHANGES');
    all('.dc-stylep__btn')
      .find((b) => b.textContent === 'Save my changes to brand kit…')!
      .click();
    // Untick fonts, keep colours.
    all('.dc-stylep__pick')
      .find((l) => l.textContent === 'Fonts')!
      .querySelector('input')!
      .click();
    all('.dc-stylep__btn')
      .find((b) => b.textContent === 'Save to brand kit')!
      .click();
    await vi.waitFor(() => expect(fake.api.settings.setBrandKit).toHaveBeenCalled());
    await vi.waitFor(() => expect(ctx.store.get().project.style).toEqual({ headingFont: 'Bitter' }));
    expect(ctx.style.kit().highlight).toBe('#00ff00');
    expect(ctx.style.kit().headingFont).toBe('Space Grotesk');
    expect(q('.dc-stylep__sub')?.textContent).toBe('BASED ON BRAND KIT · 1 CHANGE');
    all('.dc-stylep__btn')
      .find((b) => b.textContent === 'Reset everything to brand kit')!
      .click();
    expect(ctx.store.get().project.style).toBeUndefined();
  });

  it('this video keeps its own style when saved and reopened', async () => {
    ctx.style.set('captionLook', 'boxed');
    await ctx.session.saveNow();
    expect(fake.saved.at(-1)?.style).toEqual({ captionLook: 'boxed' });
  });

  it('Settings edits the brand kit and the editing rules', async () => {
    openSettings('Brand kit');
    const big = q<HTMLSelectElement>('select[aria-label="Big text font"]')!;
    big.value = 'Inter';
    big.dispatchEvent(new Event('change'));
    await vi.waitFor(() => expect(ctx.style.kit().headingFont).toBe('Inter'));

    openSettings('Editing rules');
    const input = q<HTMLInputElement>('.dc-settings__rule-input')!;
    input.value = 'Fades only, 0.8 s';
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    await vi.waitFor(() =>
      expect(ctx.style.kit().rules.at(-1)).toEqual({ text: 'Fades only, 0.8 s', on: true }),
    );
    q<HTMLButtonElement>('[aria-label="Delete rule: Fades only, 0.8 s"]')!.click();
    await vi.waitFor(() => expect(ctx.style.kit().rules.some((r) => r.text.startsWith('Fades'))).toBe(false));
  });

  it("the AI's kit draft opens for the user to save; nothing changes until then", async () => {
    fake.ai.send({
      type: 'kit',
      kit: {
        ...ctx.style.kit(),
        accent: '#ff0055',
        answers: [{ q: 'How should it feel?', a: 'Energetic but clean' }],
      },
    });
    expect(q('.dc-kit__title')?.textContent).toBe('Your brand kit');
    expect(q('.dc-kit__a')?.textContent).toBe('Energetic but clean');
    expect(ctx.style.kit().accent).not.toBe('#ff0055');
    expect(ctx.store.get().ai.unread).toBe(1);
    all('.dc-kit__btn')
      .find((b) => b.textContent === 'Save kit')!
      .click();
    await vi.waitFor(() => expect(ctx.style.kit().accent).toBe('#ff0055'));
    expect(ctx.store.get().ai.kitDraft).toBeNull();
    expect(q('.dc-kit')).toBeNull();
  });

  it('the preview shows drawn text, and export draws every text clip first', async () => {
    const painted: string[] = [];
    URL.createObjectURL ??= () => 'blob:x';
    URL.revokeObjectURL ??= () => undefined;
    const spy = vi.spyOn(URL, 'createObjectURL').mockImplementation(() => `blob:${painted.length}`);
    const text = new TextImages(fake.api, async (spec) => {
      painted.push(spec.text);
      return {
        png: new Blob([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], { type: 'image/png' }),
        box: { left: 0.3, top: 0.4, width: 0.4, height: 0.1 },
      };
    });
    Object.assign(ctx, { text });
    shell.destroy();
    shell = new Shell(ctx).mount(root);
    ctx.actions.setPlayhead(0);
    ctx.style.addTextAtPlayhead('title');
    await vi.waitFor(() => expect(q('.dc-preview__text')).not.toBeNull());
    expect(painted).toEqual(['Your title']);

    // Drag the text on the frame: it moves by the same fraction of the frame.
    const hit = await vi.waitFor(() => {
      const el = q('.dc-preview__text-hit');
      if (!el) throw new Error('no grab area yet');
      return el;
    });
    const preview = q('.dc-preview')!;
    preview.getBoundingClientRect = () => ({ left: 0, top: 0, width: 400, height: 200 }) as DOMRect;
    const fire = (type: string, x: number, y: number, target: Element = preview): void => {
      target.dispatchEvent(new MouseEvent(type, { bubbles: true, button: 0, clientX: x, clientY: y }));
    };
    fire('pointerdown', 200, 100, hit);
    fire('pointermove', 240, 80);
    fire('pointerup', 240, 80);
    const moved = textClips()[0]!.transform!;
    expect(moved.x).toBeCloseTo(0.6);
    expect(moved.y).toBeCloseTo(0.4);
    await vi.waitFor(() =>
      expect(q('.dc-preview__text')?.style.transform).toBe('translate(10%, -10%) scale(1)'),
    );
    expect(fake.api.text.store).toHaveBeenCalledWith(
      expect.stringMatching(/^txt-/),
      expect.any(Uint8Array),
      expect.objectContaining({ width: expect.any(Number) }),
    );
    const state = ctx.store.get();
    await ctx.text.ensure(state.project, activeVersion(state.project), ctx.style.style(state), '9:16');
    expect(painted).toHaveLength(2);
    spy.mockRestore();
  });
});

function openSettings(section: string): void {
  if (!q('.dc-settings')) ctx.actions.openPanel('settings');
  all('.dc-settings__nav-item')
    .find((b) => b.firstChild?.textContent === section)!
    .click();
}

describe('Auto captions', () => {
  beforeEach(async () => {
    await ctx.session.create('Ep. 12', 'talking');
    ctx.actions.mediaAdded({ ...MEDIA[0]!, fingerprint: 'fp-video' });
    ctx.edit.addMedia('m-video');
    ctx.speech.start();
    await vi.waitFor(() => expect(ctx.store.get().speech.engine).toBe('missing'));
  });

  const captionsRow = () => activeVersion(ctx.store.get().project).rows.find((r) => r.captionsFrom);
  const toggle = () => q<HTMLInputElement>('[aria-label="Auto captions"]')!;

  it('downloads the engine once, writes down the speech and puts the lines on a Captions row', async () => {
    fake.speech.api.transcribe = vi.fn(async (_source, model) => ({
      schemaVersion: 1 as const,
      language: 'en',
      model,
      words: [
        { t0: 0.5, t1: 1, w: 'Welcome' },
        { t0: 1, t1: 1.5, w: 'back.' },
        { t0: 3, t1: 3.5, w: 'Today' },
      ],
    }));
    ctx.actions.openPanel('text');
    expect(q<HTMLSelectElement>('[aria-label="Captions from"]')!.selectedOptions[0]!.textContent).toBe(
      'Video 1',
    );
    expect(q('.dc-text__auto-note')?.textContent).toMatch(/nothing is uploaded.*156 MB/);

    toggle().click();
    await vi.waitFor(() => expect(captionsRow()).toBeDefined());
    expect(fake.speech.api.install).toHaveBeenCalledWith('base');
    expect(fake.speech.api.transcribe).toHaveBeenCalledWith(
      { path: '/clips/game.mp4', fingerprint: 'fp-video' },
      'base',
      'auto',
    );
    expect(captionsRow()!.clips.map((c) => [c.startSec, c.text])).toEqual([
      [0.5, 'Welcome back.'],
      [3, 'Today'],
    ]);
    await vi.waitFor(() => expect(q('.dc-text__auto-note')?.textContent).toMatch(/2 lines on “Captions”/));
    expect(toggle().checked).toBe(true);

    // Off takes the row away; undo brings it back.
    toggle().click();
    expect(captionsRow()).toBeUndefined();
    ctx.actions.undo();
    expect(captionsRow()).toBeDefined();
  });

  it('remembers the language and accuracy, and shows what went wrong', async () => {
    ctx.actions.openPanel('text');
    const lang = q<HTMLSelectElement>('[aria-label="Spoken language"]')!;
    lang.value = 'de';
    lang.dispatchEvent(new Event('change'));
    await vi.waitFor(() =>
      expect(fake.api.settings.setSpeech).toHaveBeenCalledWith({ model: 'base', language: 'de' }),
    );
    all('[aria-label="Speech accuracy"] .dc-style__chip')
      .find((b) => b.textContent === 'Better')!
      .click();
    await vi.waitFor(() => expect(ctx.speech.settings().model).toBe('small'));

    fake.speech.api.transcribe = vi.fn(async () => {
      throw new Error(
        "Error invoking remote method 'speech:transcribe': SpeechError: Couldn't write down the speech in this file.",
      );
    });
    toggle().click();
    await vi.waitFor(() =>
      expect(q('.dc-text__auto-note--error')?.textContent).toBe(
        "Couldn't write down the speech in this file.",
      ),
    );
    expect(captionsRow()).toBeUndefined();
    expect(fake.speech.api.install).toHaveBeenCalledWith('small');
  });
});

describe('Versions and Shorts', () => {
  beforeEach(async () => {
    await ctx.session.create('Ep. 12', 'gaming');
    ctx.actions.mediaAdded({ ...MEDIA[0]!, fingerprint: 'fp-video' });
    ctx.actions.mediaAdded({ ...MEDIA[1]! });
    ctx.edit.addMedia('m-video');
  });

  const versions = () => ctx.store.get().project.versions;
  const active = () => activeVersion(ctx.store.get().project);
  const button = (text: string) => all('.dc-version__btn').find((b) => b.textContent === text)!;

  it('9:16 makes a Short from the Full cut and shows its card; 16:9 goes back', () => {
    q<HTMLButtonElement>('[aria-label="Vertical 9:16"]')!.click();
    expect(versions().map((v) => [v.name, v.aspect])).toEqual([
      ['Full cut', '16:9'],
      ['Short', '9:16'],
    ]);
    expect(q('.dc-version__name')?.textContent).toBe('Short');
    expect(q('.dc-version__sub')?.textContent).toBe('9:16 · 0:10 · MADE FROM FULL CUT');
    expect(q('.dc-preview__zones')?.hidden).toBe(false);
    q<HTMLButtonElement>('[aria-label="Landscape 16:9"]')!.click();
    expect(active().name).toBe('Full cut');
    expect(q('.dc-preview__zones')?.hidden).toBe(true);
    // Back again: the same Short, not a new one.
    q<HTMLButtonElement>('[aria-label="Vertical 9:16"]')!.click();
    expect(versions()).toHaveLength(2);
    ctx.actions.undo();
    expect(versions()).toHaveLength(1);
  });

  it('the card changes the layout, follows the action and brings in changes', async () => {
    ctx.versions.newShort();
    all('.dc-style__chip')
      .find((b) => b.textContent === 'Split 50/50')!
      .click();
    expect(active().vertical?.layout).toBe('split');

    all('.dc-version .dc-style__switch')
      .find((l) => l.textContent === 'Follow the action')!
      .querySelector('input')!
      .click();
    await vi.waitFor(() => expect(active().vertical?.follow).toBe(true));
    expect(fake.api.media.actionTrack).toHaveBeenCalledWith({
      path: '/clips/game.mp4',
      fingerprint: 'fp-video',
    });
    const main = active().rows.find((r) => r.name === 'Video 1')!.clips[0]!;
    expect(main.transform?.focus?.[0]).toEqual({ s: 0, x: 0.2 });
    expect(main.transform?.focus?.at(-1)).toEqual({ s: 10, x: 0.8 });

    // The Full cut changes: the Short brings it in on request.
    const short = active().id;
    ctx.actions.setActiveVersion(versions()[0]!.id);
    ctx.actions.execute(new RippleDelete(0, 4));
    ctx.actions.setActiveVersion(short);
    ctx.actions.openPanel('version');
    button('Bring in new changes from Full cut').click();
    const after = active().rows.find((r) => r.name === 'Video 1')!.clips[0]!;
    expect([after.inSec, after.outSec]).toEqual([4, 10]);
    expect(active().vertical).toMatchObject({ layout: 'split', follow: true });
  });

  it('renames and deletes a version (asking first)', () => {
    ctx.versions.newShort();
    q<HTMLButtonElement>('.dc-version__name')!.click();
    const input = q<HTMLInputElement>('.dc-version__name-input')!;
    input.value = '60 s Short';
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    expect(active().name).toBe('60 s Short');
    expect(
      all('.dc-topbar__version option')
        .map((o) => o.textContent)
        .slice(0, 2),
    ).toEqual(['Full cut', '60 s Short']);

    button('Delete this version').click();
    expect(q('.dc-version__confirm')?.textContent).toContain('Delete “60 s Short”?');
    button('Delete').click();
    expect(versions().map((v) => v.name)).toEqual(['Full cut']);
    expect(all('.dc-version__btn').find((b) => b.textContent === 'Delete this version')).toBeUndefined();
  });

  it("the AI's Short arrives as moments; Make makes it and leaves the Full cut alone", () => {
    const base = active();
    fake.ai.send({
      type: 'proposal',
      proposal: {
        id: 'prop-short',
        versionId: base.id,
        summary: '6 s Short',
        createdAt: new Date().toISOString(),
        changes: [
          { id: 'c1', title: 'Opening', ops: [{ op: 'keep', from: 0, to: 3 }] },
          { id: 'c2', title: 'Ending', ops: [{ op: 'keep', from: 7, to: 10 }] },
        ],
        unsupported: [],
        status: 'pending',
        newVersion: { name: 'Short', aspect: '9:16' },
      },
    });
    expect(q('.dc-review__apply')?.textContent).toBe('Make 9:16 version');
    expect(all('.dc-review__secondary')).toHaveLength(0);
    expect(all('.dc-tl__removed')).toHaveLength(1);
    q<HTMLButtonElement>('.dc-review__apply')!.click();
    expect(versions().map((v) => v.name)).toEqual(['Full cut', 'Short']);
    expect(versionDuration(active())).toBe(6);
    expect(versionDuration(versions()[0]!)).toBe(10);
    expect(q('.dc-version__sub')?.textContent).toBe('9:16 · 0:06 · 2 MOMENTS FROM FULL CUT');
  });
});

describe('Keyboard shortcuts page', () => {
  it('lists every shortcut under its group, and search narrows it', async () => {
    const { SHORTCUTS } = await import('@renderer/services/Shortcuts');
    ctx.actions.openPanel('settings');
    all('.dc-settings__nav-item')
      .find((b) => b.firstChild?.textContent === 'Keyboard shortcuts')!
      .click();
    const shown = all('.dc-settings__kbds').map((k) => k.getAttribute('aria-label'));
    for (const s of SHORTCUTS) expect(shown).toContain(s.keys);
    const search = q<HTMLInputElement>('.dc-settings__key-search')!;
    search.value = 'split';
    search.dispatchEvent(new Event('input'));
    expect(all('.dc-settings__key-row').map((r) => r.textContent)).toEqual(['Split at playheadS']);
  });
});
