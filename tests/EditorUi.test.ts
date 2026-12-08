import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { AddRow, SetRowFlag } from '@shared/commands/rowCommands';
import { activeVersion } from '@shared/project/createProject';
import { versionDuration } from '@shared/timeline/timeline';
import type { Clock } from '@renderer/services/Playback';
import { startShortcuts } from '@renderer/services/Shortcuts';
import { Shell } from '@renderer/shell/Shell';
import { createAppContext, type AppContext } from '@renderer/state/AppContext';
import { createInitialState } from '@renderer/state/AppState';
import { projectWithMedia, rowId } from './helpers/project';

/** A clock the test moves by hand. */
class ManualClock implements Clock {
  time = 0;
  private next = 1;
  private readonly waiting = new Map<number, () => void>();
  now(): number {
    return this.time;
  }
  request(callback: () => void): number {
    const id = this.next++;
    this.waiting.set(id, callback);
    return id;
  }
  cancel(handle: number): void {
    this.waiting.delete(handle);
  }
  advance(ms: number): void {
    this.time += ms;
    const due = [...this.waiting.values()];
    this.waiting.clear();
    for (const cb of due) cb();
  }
}

let ctx: AppContext;
let shell: Shell;
let root: HTMLElement;
let clock: ManualClock;
const stops: Array<() => void> = [];

const q = <T extends Element = HTMLElement>(selector: string): T | null => root.querySelector<T>(selector);
const all = (selector: string): HTMLElement[] => Array.from(root.querySelectorAll<HTMLElement>(selector));
const key = (k: string, init: KeyboardEventInit = {}): void => {
  window.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, ...init }));
};
const pointer = (el: Element, type: string, init: PointerEventInit = {}): void => {
  // jsdom has no PointerEvent; a MouseEvent with the same name reaches the same listeners.
  el.dispatchEvent(new MouseEvent(type, { bubbles: true, button: 0, ...init }));
};

beforeAll(() => {
  // jsdom can't play media.
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(() => Promise.resolve());
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => undefined);
  vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => undefined);
});

beforeEach(() => {
  root = document.createElement('div');
  document.body.append(root);
  clock = new ManualClock();
  ctx = createAppContext({ state: { ...createInitialState(), project: projectWithMedia() }, clock });
  stops.push(ctx.playback.start(), startShortcuts(ctx));
  shell = new Shell(ctx).mount(root);
});

afterEach(() => {
  for (const stop of stops.splice(0)) stop();
  shell.destroy();
  root.remove();
});

describe('editing on the timeline', () => {
  it('a recipe from Transitions → Recipes applies as one undoable step', () => {
    ctx.edit.addMedia('m-video');
    const clip = (): { keys?: unknown[] } =>
      activeVersion(ctx.store.get().project).rows.find((r) => r.name === 'Video 1')!.clips[0]!;
    ctx.actions.selectClips([
      activeVersion(ctx.store.get().project).rows.find((r) => r.name === 'Video 1')!.clips[0]!.id,
    ]);
    ctx.actions.openPanel('transitions');
    all('.dc-recipes__head')
      .find((b) => b.textContent?.includes('Ken Burns'))!
      .click();
    expect(q('.dc-recipes__clip')?.textContent).toBe('game.mp4');
    q<HTMLButtonElement>('.dc-recipes__apply')!.click();
    expect(clip().keys).toHaveLength(2);
    expect(q('.dc-recipes__msg')?.textContent).toMatch(/Applied “Ken Burns”/);
    expect(ctx.store.get().history.past.at(-1)?.label).toBe('Ken Burns');
    ctx.actions.undo();
    expect(clip().keys).toBeUndefined();
  });

  it('K adds a keyframe at the playhead (diamond on the clip, ◆ tool lit) and K again removes it', () => {
    ctx.edit.addMedia('m-video');
    const clipId = activeVersion(ctx.store.get().project).rows.find((r) => r.name === 'Video 1')!.clips[0]!
      .id;
    ctx.actions.selectClips([clipId]);
    ctx.actions.setPlayhead(3);
    (document.activeElement as HTMLElement | null)?.blur();
    key('k');
    const clip = (): { keys?: Array<{ t: number }> } =>
      activeVersion(ctx.store.get().project).rows.find((r) => r.name === 'Video 1')!.clips[0]!;
    expect(clip().keys?.map((k) => k.t)).toEqual([3]);
    expect(all('.dc-tl__key')).toHaveLength(1);
    expect(q('.dc-tl__tool[data-tool="keyframe"]')?.classList.contains('dc-tl__tool--on')).toBe(true);
    expect(ctx.store.get().history.past.at(-1)?.label).toBe('Add keyframe');
    key('k');
    expect(clip().keys).toBeUndefined();
    expect(all('.dc-tl__key')).toHaveLength(0);
  });

  it('double-clicking a file in Media puts a clip on the timeline and selects it', () => {
    ctx.actions.openPanel('media');
    q('[data-media="m-video"]')?.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));

    expect(all('.dc-tl__clip')).toHaveLength(1);
    expect(q('.dc-tl__clip--selected')).toBeTruthy();
    expect(ctx.store.get().history.past.map((e) => e.label)).toEqual(['Add clip']);
    // The empty state in the frame goes away once there is something to play.
    expect(q('.dc-frame__empty')?.hasAttribute('hidden')).toBe(true);
  });

  it('a sound file goes on a sound row', () => {
    ctx.edit.addMedia('m-song');
    const v = activeVersion(ctx.store.get().project);
    expect(v.rows.find((r) => r.id === rowId(v, 'Sound 1'))?.clips).toHaveLength(1);
  });

  it('a click selects a clip, a double-click opens the Clip panel; Delete removes it and undo brings it back', () => {
    ctx.edit.addMedia('m-video');
    ctx.actions.selectClips([]);
    const clipEl = q('.dc-tl__clip')!;
    pointer(clipEl, 'pointerdown');
    pointer(clipEl, 'pointerup');
    expect(ctx.store.get().editor.selectedClipIds).toHaveLength(1);
    expect(q('.dc-panel')).toBeNull();
    // Selecting redraws the lanes, so find the clip again.
    q('.dc-tl__clip')!.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    expect(q('.dc-panel')?.dataset['panel']).toBe('clip');
    expect(q('.dc-clip__title')?.textContent).toBe('game');
    expect(q('.dc-clip__meta')?.textContent).toBe('VIDEO 1 · MAIN PICTURE · 0:00–0:10');

    (document.activeElement as HTMLElement | null)?.blur();
    key('Delete');
    expect(all('.dc-tl__clip')).toHaveLength(0);
    key('z', { ctrlKey: true });
    expect(all('.dc-tl__clip')).toHaveLength(1);
    key('z', { ctrlKey: true, shiftKey: true });
    expect(all('.dc-tl__clip')).toHaveLength(0);
  });

  it('dragging a clip moves it on screen and writes one edit on release', () => {
    ctx.edit.addMedia('m-video');
    const clip = (): HTMLElement => q('.dc-tl__clip')!;
    const viewport = q('.dc-tl__viewport')!;
    pointer(clip(), 'pointerdown', { clientX: 0, clientY: 0 });
    const historyBefore = ctx.store.get().history.past.length;
    pointer(viewport, 'pointermove', { clientX: 200, clientY: 0 });
    expect(clip().style.left).toBe('200px');
    expect(ctx.store.get().history.past.length).toBe(historyBefore);
    pointer(viewport, 'pointerup', { clientX: 200, clientY: 0 });
    const v = activeVersion(ctx.store.get().project);
    expect(v.rows.find((r) => r.id === rowId(v, 'Video 1'))?.clips[0]?.startSec).toBe(5);
    expect(ctx.store.get().history.past.at(-1)?.label).toBe('Move clip');
    expect(ctx.store.get().history.past.length).toBe(historyBefore + 1);
  });

  it('the Fit button zooms out to show the whole video', () => {
    ctx.edit.addMedia('m-video');
    Object.defineProperty(q('.dc-tl__viewport')!, 'clientWidth', { value: 448, configurable: true });
    q<HTMLButtonElement>('[aria-label="Fit the whole video"]')!.click();
    expect(ctx.store.get().editor.zoom).toBe(40);
    ctx.actions.setZoom(200);
    q<HTMLButtonElement>('[aria-label="Fit the whole video"]')!.click();
    expect(ctx.store.get().editor.zoom).toBe(40);
  });

  it('Fit can zoom out far enough for hour-long timelines', () => {
    ctx.actions.setZoom(1000 / 3600);
    expect(ctx.store.get().editor.zoom).toBeCloseTo(1000 / 3600);
  });

  it('S splits the clip under the playhead; the Split button follows the playhead', () => {
    ctx.edit.addMedia('m-video');
    const split = q<HTMLButtonElement>('[aria-label="Split at playhead (S)"]')!;
    ctx.playback.seek(0);
    expect(split.disabled).toBe(true);
    ctx.playback.seek(4);
    expect(split.disabled).toBe(false);
    key('s');
    expect(all('.dc-tl__clip')).toHaveLength(2);
  });

  it('an edit on a locked row shows why it did not happen', () => {
    ctx.edit.addMedia('m-video');
    const v = activeVersion(ctx.store.get().project);
    ctx.actions.execute(new SetRowFlag(rowId(v, 'Video 1'), 'locked', true));
    ctx.edit.deleteSelection();
    const toast = q('.dc-toast')!;
    expect(toast.hidden).toBe(false);
    expect(toast.textContent).toMatch(/locked/);
  });

  it('Undo and Redo buttons say what they will do', () => {
    const undo = q<HTMLButtonElement>('.dc-tl__tool[data-tool="undo"]')!;
    expect(undo.disabled).toBe(true);
    ctx.edit.addMedia('m-video');
    expect(undo.disabled).toBe(false);
    expect(undo.title).toBe('Undo add clip (Ctrl+Z)');
  });
});

describe('Layers panel', () => {
  const names = (): Array<string | null> => all('.dc-layers__name').map((n) => n.textContent);

  it('adds, hides and reorders rows', () => {
    ctx.actions.openPanel('layers');
    all('.dc-layers__add-btn')
      .find((b) => b.textContent === '+ Video row')!
      .click();
    expect(names()).toEqual(['Text', 'Video 2', 'Video 1', 'Sound 1']);
    expect(all('.dc-tl__lane')).toHaveLength(4);

    q<HTMLButtonElement>('[aria-label="Hide Video 2"]')!.click();
    expect(q('.dc-layers__item--hidden')).toBeTruthy();

    // Keyboard reorder on the drag handle.
    q('[aria-label^="Move Video 2"]')!.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'ArrowDown', altKey: true, bubbles: true }),
    );
    expect(names()).toEqual(['Text', 'Video 1', 'Video 2', 'Sound 1']);
  });

  it('shows what is on each row', () => {
    ctx.edit.addMedia('m-video');
    ctx.edit.addMedia('m-song');
    ctx.actions.openPanel('layers');
    const sub = (row: string): string | null | undefined =>
      all('.dc-layers__item')
        .find((el) => el.querySelector('.dc-layers__name')?.textContent === row)
        ?.querySelector('.dc-layers__sub')?.textContent;
    expect(sub('Video 1')).toBe('game.mp4');
    expect(sub('Sound 1')).toBe('song.mp3');
    expect(sub('Text')).toBe('Empty');
  });

  it('right-click offers rename and delete', () => {
    ctx.actions.openPanel('layers');
    const sound = all('.dc-layers__item').find((el) => el.textContent?.includes('Sound 1'))!;
    sound.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
    all('.dc-layers__menu-item')
      .find((b) => b.textContent === 'Delete row')!
      .click();
    expect(names()).toEqual(['Text', 'Video 1']);
  });
});

describe('playback', () => {
  it('Space plays, the clock moves the playhead, and it stops at the end', () => {
    ctx.edit.addMedia('m-video');
    expect(versionDuration(activeVersion(ctx.store.get().project))).toBe(10);
    key(' ');
    expect(ctx.store.get().editor.playing).toBe(true);
    clock.advance(1000);
    expect(ctx.store.get().editor.playheadSec).toBeCloseTo(1);
    expect(q('.dc-playback__time')?.textContent).toBe('0:01 / 0:10');

    ctx.actions.setRate(2);
    clock.advance(1000);
    expect(ctx.store.get().editor.playheadSec).toBeCloseTo(3);

    clock.advance(10_000);
    expect(ctx.store.get().editor.playing).toBe(false);
    expect(ctx.store.get().editor.playheadSec).toBe(10);
  });

  it('the preview shows the clip under the playhead', () => {
    ctx.edit.addMedia('m-video');
    const video = q<HTMLVideoElement>('.dc-preview video');
    expect(video?.getAttribute('src')).toContain('deskcut-media://');
    ctx.playback.seek(9.99);
    expect(q('.dc-preview video')).toBeTruthy();
    ctx.edit.deleteSelection();
    expect(q('.dc-preview video')).toBeNull();
  });
});

describe('Sound panel and Clip MORE (P8)', () => {
  const songClip = () =>
    activeVersion(ctx.store.get().project).rows.find((r) => r.name === 'Sound 1')!.clips[0]!;
  const gameClip = () =>
    activeVersion(ctx.store.get().project).rows.find((r) => r.name === 'Video 1')!.clips[0]!;

  it('selecting music opens the Sound panel; fades and ducking are one click', () => {
    ctx.edit.addMedia('m-song');
    ctx.actions.selectClips([songClip().id], { openPanel: true });
    expect(q('.dc-panel[data-panel="sound"]')).toBeTruthy();
    expect(q('.dc-sound__name')?.textContent).toContain('song');

    all('.dc-style__chip')
      .find((b) => b.textContent === 'In & out')!
      .click();
    expect(songClip()).toMatchObject({ fadeInSec: 1, fadeOutSec: 1 });

    const duck = all('.dc-style__switch').find((l) =>
      l.textContent?.includes('Lower it when someone talks'),
    )!;
    const box = duck.querySelector('input')!;
    box.checked = true;
    box.dispatchEvent(new Event('change'));
    expect(songClip().duck).toBe(true);

    ctx.actions.selectClips([]);
    expect(q('.dc-panel[data-panel="sound"]')).toBeNull();
  });

  it('Clip MORE crops edges and rounds corners, one undo step per slider drag', () => {
    ctx.edit.addMedia('m-video');
    ctx.actions.selectClips([gameClip().id], { openPanel: true });
    const left = q<HTMLInputElement>('#dc-clip-crop-left')!;
    for (const v of ['5', '10', '20']) {
      left.value = v;
      left.dispatchEvent(new Event('input'));
    }
    expect(gameClip().transform?.crop?.left).toBeCloseTo(0.2);
    const radius = q<HTMLInputElement>('#dc-clip-radius')!;
    radius.value = '10';
    radius.dispatchEvent(new Event('input'));
    expect(gameClip().look).toEqual({ radius: 0.1 });
    expect(ctx.store.get().history.past.map((e) => e.label)).toEqual([
      'Add clip',
      'Crop edges',
      'Change look',
    ]);
  });
});

describe('timeline placement rules', () => {
  const version = () => activeVersion(ctx.store.get().project);

  it('Add goes to the end of Main, even when a row sits above it', () => {
    ctx.actions.execute(new AddRow('video'));
    ctx.edit.addMedia('m-video');
    ctx.edit.addMedia('m-logo');
    const main = version().rows.find((r) => r.name === 'Video 1')!;
    expect(main.clips.map((c) => c.startSec)).toEqual([0, 10]);
    expect(q(`.dc-tl__lane--main[data-row="${main.id}"]`)).toBeTruthy();
  });

  it('a clip over Main hatches what it hides; Bring to front / Send back move it a row', () => {
    ctx.edit.addMedia('m-video');
    ctx.edit.addMedia('m-video', { rowId: rowId(version(), 'Video 1'), atSec: 4 });
    expect(all('.dc-tl__hidden')).toHaveLength(1);
    const top = version().rows.filter((r) => r.kind === 'video')[0]!;
    const clipId = top.clips[0]!.id;
    ctx.actions.selectClips([clipId]);
    key(']', { ctrlKey: true });
    expect(version().rows.filter((r) => r.kind === 'video')).toHaveLength(3);
    expect(ctx.store.get().history.past.at(-1)?.label).toBe('Bring to front');
    key('[', { ctrlKey: true });
    expect(ctx.store.get().history.past.at(-1)?.label).toBe('Send back');
  });

  it('a black stretch on Main shows a stripe whose Close gap slides the rest left', () => {
    ctx.edit.addMedia('m-video');
    ctx.edit.addMedia('m-logo', { rowId: rowId(version(), 'Video 1'), atSec: 14 });
    const gap = q('.dc-tl__gap');
    expect(gap).toBeTruthy();
    gap!.querySelector('button')!.click();
    const main = version().rows.find((r) => r.name === 'Video 1')!;
    expect(main.clips.map((c) => c.startSec).sort((a, b) => a - b)).toEqual([0, 10]);
    expect(ctx.store.get().history.past.at(-1)?.label).toBe('Close gap');
    expect(q('.dc-tl__gap')).toBeNull();
  });
});

describe('History panel', () => {
  it('H opens it: steps newest first, AI steps list their edits, Undo takes the newest off', () => {
    ctx.edit.addMedia('m-video');
    ctx.actions.execute(new AddRow('video'), { source: 'ai', steps: ['Make room above', 'Name it'] });
    key('h');
    const items = all('.dc-history__item');
    expect(items).toHaveLength(2);
    expect(items[0]!.querySelector('.dc-history__who')?.textContent).toBe('AI');
    expect(all('.dc-history__step').map((s) => s.textContent)).toEqual(['Make room above', 'Name it']);
    expect(q('.dc-tl__tool[data-tool="history"]')?.classList.contains('dc-tl__tool--on')).toBe(true);
    q<HTMLButtonElement>('.dc-history__undo')!.click();
    expect(all('.dc-history__item')).toHaveLength(1);
  });

  it('clicking a step marks where it changed and moves the playhead there', () => {
    ctx.edit.addMedia('m-video');
    ctx.edit.addMedia('m-logo');
    ctx.actions.togglePanel('history');
    all('.dc-history__pick')[0]!.click();
    expect(ctx.store.get().editor.mark).toEqual([{ from: 10, to: 15 }]);
    expect(ctx.store.get().editor.playheadSec).toBe(10);
    expect(q('.dc-tl__mark')).toBeTruthy();
    ctx.actions.togglePanel('history');
    expect(q('.dc-tl__mark')).toBeNull();
  });
});

describe('Board (edit.md)', () => {
  it('B swaps the frame for the board; typing a goal saves it with the project', () => {
    key('b');
    expect(q('.dc-canvas')?.classList.contains('dc-canvas--board')).toBe(true);
    expect(q('[data-rail="board"]')?.getAttribute('aria-pressed')).toBe('true');
    const goal = q<HTMLTextAreaElement>('.dc-board__goal')!;
    goal.value = 'Boss fight week';
    goal.dispatchEvent(new Event('change'));
    expect(ctx.store.get().project.board).toMatchObject({ goal: 'Boss fight week', updatedBy: 'you' });
    all('.dc-canvas__tab')[0]!.click();
    expect(q('.dc-canvas')?.classList.contains('dc-canvas--board')).toBe(false);
  });

  it('an AI change shows a dot and can be undone; the AI panel strip opens the board', () => {
    ctx.actions.editBoard({ goal: 'Mine' });
    ctx.actions.receiveAiBoard({ goal: 'From the AI', steps: [{ title: 'Cut', state: 'review' }] });
    expect(ctx.store.get().editor.boardNew).toBe(true);
    ctx.actions.togglePanel('ai');
    q<HTMLButtonElement>('.dc-ai__board')!.click();
    expect(ctx.store.get().editor.board).toBe(true);
    expect(ctx.store.get().editor.boardNew).toBeUndefined();
    expect(all('.dc-board__step')).toHaveLength(1);
    all('.dc-board__ghost')
      .find((b) => b.textContent?.includes('Undo AI change'))!
      .click();
    expect(ctx.store.get().project.board?.goal).toBe('Mine');
  });

  it('+ and remove show at once, while the button still has focus', () => {
    ctx.actions.showBoard(true);
    const add = (text: string): void => {
      const button = all('.dc-board__add').find((b) => b.textContent === text)!;
      button.focus();
      button.click();
    };
    add('+ Step');
    expect(all('.dc-board__step')).toHaveLength(1);
    expect((document.activeElement as HTMLInputElement).value).toBe('Step 1');
    const remove = q<HTMLButtonElement>('[aria-label="Remove step 1"]')!;
    remove.focus();
    remove.click();
    expect(all('.dc-board__step')).toHaveLength(0);

    const word = q<HTMLInputElement>('.dc-board__chip-add')!;
    word.focus();
    word.value = 'tense';
    word.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    expect(all('.dc-board__chip')).toHaveLength(1);
    expect(document.activeElement).toBe(q('.dc-board__chip-add'));
  });

  it('adds a moment at the playhead and jumps back to it', () => {
    ctx.edit.addMedia('m-video');
    ctx.playback.seek(4);
    ctx.actions.showBoard(true);
    all('.dc-board__add')
      .find((b) => b.textContent?.includes('playhead'))!
      .click();
    expect(ctx.store.get().project.board?.keep).toEqual([{ at: 4, note: '', by: 'you' }]);
    ctx.playback.seek(0);
    q<HTMLButtonElement>('.dc-board__shot')!.click();
    expect(ctx.store.get().editor.playheadSec).toBe(4);
  });

  it('a moment can be retimed, and the same spot is not added twice', () => {
    ctx.actions.editBoard({ keep: [{ at: 4, note: 'win', by: 'you' }] });
    ctx.actions.showBoard(true);
    ctx.edit.addMedia('m-video');
    ctx.playback.seek(4);
    all('.dc-board__add')
      .find((b) => b.textContent?.includes('playhead'))!
      .click();
    expect(ctx.store.get().project.board?.keep).toHaveLength(1);

    (document.activeElement as HTMLElement).blur();
    q<HTMLButtonElement>('.dc-board__time')!.click();
    const time = q<HTMLInputElement>('.dc-board__time-input')!;
    time.value = '0:07';
    time.dispatchEvent(new Event('change'));
    expect(ctx.store.get().project.board?.keep).toEqual([{ at: 7, note: 'win', by: 'you' }]);
  });
});

describe('Deleting rows and text', () => {
  it('has a bin on each Layers row, timeline label and text item', () => {
    const rows = (): string[] => activeVersion(ctx.store.get().project).rows.map((r) => r.name);
    ctx.actions.openPanel('layers');
    const before = rows().length;
    all('.dc-layers__add-btn')[1]!.click();
    all('.dc-layers__add-btn')[2]!.click();
    expect(rows()).toHaveLength(before + 2);
    const added = rows();
    q<HTMLButtonElement>('.dc-layers__btn--delete:not(:disabled)')!.click();
    expect(rows()).toHaveLength(added.length - 1);
    q<HTMLButtonElement>('.dc-tl__label-delete')!.click();
    expect(rows()).toHaveLength(added.length - 2);
    ctx.actions.undo();
    ctx.actions.undo();
    expect(rows()).toEqual(added);

    ctx.style.addTextAtPlayhead('title', { edit: false });
    ctx.actions.openPanel('text');
    expect(all('.dc-textp__item')).toHaveLength(1);
    q<HTMLButtonElement>('.dc-textp__delete')!.click();
    expect(all('.dc-textp__item')).toHaveLength(0);
  });
});

describe('Space plays and pauses', () => {
  const space = (on: Element): void => {
    on.dispatchEvent(
      new KeyboardEvent('keydown', { key: ' ', code: 'Space', bubbles: true, cancelable: true }),
    );
  };
  const playing = (): boolean => ctx.store.get().editor.playing;

  it('even when a button or checkbox has focus, but not in a text field or behind a dialog', () => {
    ctx.edit.addMedia('m-video');
    const rail = q<HTMLButtonElement>('[data-rail="media"]')!;
    const click = vi.fn();
    rail.addEventListener('click', click);
    rail.focus();
    space(rail);
    expect(playing()).toBe(true);
    expect(click).not.toHaveBeenCalled();
    space(rail);
    expect(playing()).toBe(false);

    ctx.actions.openPanel('layers');
    const box = document.createElement('input');
    box.type = 'checkbox';
    root.append(box);
    box.focus();
    space(box);
    expect(playing()).toBe(true);
    space(box);

    ctx.actions.showBoard(true);
    const goal = q<HTMLTextAreaElement>('.dc-board__goal')!;
    goal.focus();
    space(goal);
    expect(playing()).toBe(false);

    ctx.actions.openPanel('settings');
    space(document.body);
    expect(playing()).toBe(false);
    box.remove();
  });
});

describe('Review inside the AI panel', () => {
  it('Back returns to the tab you came from; finishing review moves board steps on', () => {
    ctx.actions.editBoard({ steps: [{ title: 'Cut silences', state: 'review' }] });
    ctx.review.receive({
      id: 'p1',
      versionId: ctx.store.get().project.activeVersionId,
      summary: 'Trim',
      status: 'pending',
      createdAt: new Date().toISOString(),
      changes: [{ id: 'c1', title: 'Nothing much', ops: [] }],
      unsupported: [],
    } as never);
    expect(ctx.store.get().ui.openPanel).toBe('ai');
    expect(q('.dc-ai__reviewing')?.hidden).toBe(false);
    expect(q('.dc-panel[data-panel="review"]')).toBeNull();
    q<HTMLButtonElement>('.dc-review__back')!.click();
    expect(ctx.store.get().ui.openPanel).toBe('ai');
    expect(q('.dc-ai__reviewing')?.hidden).toBe(true);
    expect(q('.dc-ai__tab--on')?.textContent).toBe('Chat');

    ctx.review.open('p1');
    ctx.review.discard();
    expect(ctx.store.get().project.board?.steps?.[0]?.state).toBe('next');
  });

  it('an AI change to the board shows even with the cursor resting in a field', () => {
    ctx.actions.showBoard(true);
    q<HTMLTextAreaElement>('.dc-board__goal')!.focus();
    ctx.actions.receiveAiBoard({ goal: 'From the AI' });
    expect(q<HTMLTextAreaElement>('.dc-board__goal')!.value).toBe('From the AI');
    expect(document.activeElement).toBe(q('.dc-board__goal'));
  });
});
