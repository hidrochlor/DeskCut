import type { AppContext } from '../state/AppContext';
import { HISTORY_PANEL_ID } from '../panels/bodies/HistoryPanel';

const FRAME_SEC = 1 / 30;

export interface Shortcut {
  /** Shown in tooltips, e.g. "Ctrl+Z". */
  keys: string;
  description: string;
  matches(event: KeyboardEvent): boolean;
  run(ctx: AppContext, event: KeyboardEvent): void;
}

const ctrl = (e: KeyboardEvent): boolean => e.ctrlKey || e.metaKey;

/** Every keyboard shortcut in one list. Add new ones here. */
export const SHORTCUTS: readonly Shortcut[] = [
  {
    keys: 'Space',
    description: 'Play / pause',
    matches: (e) => (e.code === 'Space' || e.key === ' ') && !ctrl(e),
    run: (c) => c.playback.toggle(),
  },
  {
    keys: 'Ctrl+S',
    description: 'Save now (saving also happens by itself)',
    matches: (e) => ctrl(e) && !e.shiftKey && e.key.toLowerCase() === 's',
    run: (c) => void c.session.saveNow(),
  },
  {
    keys: 'S',
    description: 'Split at playhead',
    matches: (e) => e.key.toLowerCase() === 's' && !ctrl(e),
    run: (c) => void c.edit.splitAtPlayhead(),
  },
  {
    keys: 'D',
    description: 'Duplicate the selected clip to a new row above',
    matches: (e) => e.key.toLowerCase() === 'd' && !ctrl(e) && !e.altKey,
    run: (c) => void c.edit.duplicateSelected(),
  },
  {
    keys: 'Ctrl+]',
    description: 'Bring the selected clip to front (one row up, same time)',
    matches: (e) => ctrl(e) && !e.shiftKey && (e.key === ']' || e.code === 'BracketRight'),
    run: (c) => void c.edit.restackSelected('front'),
  },
  {
    keys: 'Ctrl+[',
    description: 'Send the selected clip back (one row down, same time)',
    matches: (e) => ctrl(e) && !e.shiftKey && (e.key === '[' || e.code === 'BracketLeft'),
    run: (c) => void c.edit.restackSelected('back'),
  },
  {
    keys: 'B',
    description: 'Show the board (edit.md) or the frame again',
    matches: (e) => e.key.toLowerCase() === 'b' && !ctrl(e) && !e.altKey,
    run: (c) => c.actions.showBoard(!c.store.get().editor.board),
  },
  {
    keys: 'H',
    description: 'Show or hide History',
    matches: (e) => e.key.toLowerCase() === 'h' && !ctrl(e) && !e.altKey,
    run: (c) => c.actions.togglePanel(HISTORY_PANEL_ID),
  },
  {
    keys: 'F',
    description: 'Full screen preview',
    matches: (e) => e.key.toLowerCase() === 'f' && !ctrl(e) && !e.altKey,
    run: () => {
      const frame = document.querySelector('.dc-frame');
      if (document.fullscreenElement) void document.exitFullscreen();
      else void frame?.requestFullscreen?.();
    },
  },
  {
    keys: 'T',
    description: 'Add text at the playhead',
    matches: (e) => e.key.toLowerCase() === 't' && !ctrl(e) && !e.altKey,
    run: (c) => void c.style.addTextAtPlayhead(),
  },
  {
    keys: 'K',
    description: 'Add or remove a keyframe at the playhead (selected clip)',
    matches: (e) => e.key.toLowerCase() === 'k' && !ctrl(e) && !e.altKey,
    run: (c) => void c.edit.toggleKeyframe(),
  },
  {
    keys: 'Del',
    description: 'Delete selected clips',
    matches: (e) => e.key === 'Delete' || e.key === 'Backspace',
    run: (c) => void c.edit.deleteSelection(),
  },
  {
    keys: 'Ctrl+Z',
    description: 'Undo',
    matches: (e) => ctrl(e) && !e.shiftKey && e.key.toLowerCase() === 'z',
    run: (c) => c.actions.undo(),
  },
  {
    keys: 'Ctrl+Shift+Z',
    description: 'Redo',
    matches: (e) => ctrl(e) && ((e.shiftKey && e.key.toLowerCase() === 'z') || e.key.toLowerCase() === 'y'),
    run: (c) => c.actions.redo(),
  },
  {
    keys: '←',
    description: 'Back one frame (Shift: 1 s)',
    matches: (e) => e.key === 'ArrowLeft',
    run: (c, e) => step(c, -1, e.shiftKey),
  },
  {
    keys: '→',
    description: 'Forward one frame (Shift: 1 s)',
    matches: (e) => e.key === 'ArrowRight',
    run: (c, e) => step(c, 1, e.shiftKey),
  },
  {
    keys: 'Home',
    description: 'Go to start',
    matches: (e) => e.key === 'Home',
    run: (c) => c.playback.seek(0),
  },
  {
    keys: 'End',
    description: 'Go to end',
    matches: (e) => e.key === 'End',
    run: (c) => c.playback.seek(Number.MAX_SAFE_INTEGER),
  },
  {
    keys: 'Esc',
    description: 'Deselect',
    matches: (e) => e.key === 'Escape',
    run: (c) => {
      if (c.store.get().ui.openPanel === null) c.actions.selectClips([]);
    },
  },
];

function step(ctx: AppContext, direction: 1 | -1, bigStep: boolean): void {
  const amount = bigStep ? 1 : FRAME_SEC;
  ctx.playback.seek(ctx.store.get().editor.playheadSec + direction * amount);
}

function isTyping(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable;
}

/** Listens for shortcuts on the window. Ignores keys while the user types in a field. */
export function startShortcuts(ctx: AppContext, target: Window = window): () => void {
  const onKey = (event: KeyboardEvent): void => {
    if (event.defaultPrevented || isTyping(event.target)) return;
    // Editing keys only work in the editor, not on the Start screen.
    if (ctx.store.get().session.screen !== 'editor') return;
    // A focused button handles Space/Enter itself.
    if ((event.code === 'Space' || event.key === ' ') && event.target instanceof HTMLButtonElement) return;
    const shortcut = SHORTCUTS.find((s) => s.matches(event));
    if (!shortcut) return;
    event.preventDefault();
    shortcut.run(ctx, event);
  };
  target.addEventListener('keydown', onKey);
  return () => target.removeEventListener('keydown', onKey);
}
