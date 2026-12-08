import type { AppContext } from '../state/AppContext';
import { HISTORY_PANEL_ID } from '../panels/bodies/HistoryPanel';

const FRAME_SEC = 1 / 30;

/** Where a shortcut is listed in Settings → Keyboard shortcuts. */
export type ShortcutGroup = 'playback' | 'editing' | 'history' | 'views';

/** Group titles, in the order Settings shows them. */
export const SHORTCUT_GROUPS: ReadonlyArray<[ShortcutGroup, string]> = [
  ['playback', 'PLAYBACK'],
  ['editing', 'EDITING'],
  ['history', 'HISTORY & SAVING'],
  ['views', 'VIEWS & PANELS'],
];

export interface Shortcut {
  /** Shown in tooltips and Settings, e.g. "Ctrl+Z"; "A / B" for either. */
  keys: string;
  group: ShortcutGroup;
  description: string;
  matches(event: KeyboardEvent): boolean;
  run(ctx: AppContext, event: KeyboardEvent): void;
}

const ctrl = (e: KeyboardEvent): boolean => e.ctrlKey || e.metaKey;

/** Keys handled where they happen (not by this list), shown in Settings only. */
export const EXTRA_SHORTCUTS: ReadonlyArray<{ keys: string; description: string }> = [
  { keys: 'Ctrl+Scroll', description: 'Zoom the timeline' },
  { keys: 'Alt+↑ / Alt+↓', description: 'Move a row up or down (Layers)' },
  { keys: 'Double-click', description: 'A clip: open its panel · a panel title: put it back' },
  { keys: 'Enter / Esc', description: 'In a name field: keep / cancel' },
];

/** Every keyboard shortcut in one list. Add new ones here. */
export const SHORTCUTS: readonly Shortcut[] = [
  {
    keys: 'Space',
    group: 'playback',
    description: 'Play / pause',
    matches: (e) => (e.code === 'Space' || e.key === ' ') && !ctrl(e),
    run: (c) => c.playback.toggle(),
  },
  {
    keys: 'Ctrl+S',
    group: 'history',
    description: 'Save now (saving also happens by itself)',
    matches: (e) => ctrl(e) && !e.shiftKey && e.key.toLowerCase() === 's',
    run: (c) => void c.session.saveNow(),
  },
  {
    keys: 'S',
    group: 'editing',
    description: 'Split at playhead',
    matches: (e) => e.key.toLowerCase() === 's' && !ctrl(e),
    run: (c) => void c.edit.splitAtPlayhead(),
  },
  {
    keys: 'D',
    group: 'editing',
    description: 'Duplicate the selected clip to a new row above',
    matches: (e) => e.key.toLowerCase() === 'd' && !ctrl(e) && !e.altKey,
    run: (c) => void c.edit.duplicateSelected(),
  },
  {
    keys: 'Ctrl+]',
    group: 'editing',
    description: 'Bring the selected clip to front (one row up, same time)',
    matches: (e) => ctrl(e) && !e.shiftKey && (e.key === ']' || e.code === 'BracketRight'),
    run: (c) => void c.edit.restackSelected('front'),
  },
  {
    keys: 'Ctrl+[',
    group: 'editing',
    description: 'Send the selected clip back (one row down, same time)',
    matches: (e) => ctrl(e) && !e.shiftKey && (e.key === '[' || e.code === 'BracketLeft'),
    run: (c) => void c.edit.restackSelected('back'),
  },
  {
    keys: 'B',
    group: 'views',
    description: 'Show the board (edit.md) or the frame again',
    matches: (e) => e.key.toLowerCase() === 'b' && !ctrl(e) && !e.altKey,
    run: (c) => c.actions.showBoard(!c.store.get().editor.board),
  },
  {
    keys: 'H',
    group: 'views',
    description: 'Show or hide History',
    matches: (e) => e.key.toLowerCase() === 'h' && !ctrl(e) && !e.altKey,
    run: (c) => c.actions.togglePanel(HISTORY_PANEL_ID),
  },
  {
    keys: 'F',
    group: 'playback',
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
    group: 'editing',
    description: 'Add text at the playhead',
    matches: (e) => e.key.toLowerCase() === 't' && !ctrl(e) && !e.altKey,
    run: (c) => void c.style.addTextAtPlayhead(),
  },
  {
    keys: 'K',
    group: 'editing',
    description: 'Add or remove a keyframe at the playhead (selected clip)',
    matches: (e) => e.key.toLowerCase() === 'k' && !ctrl(e) && !e.altKey,
    run: (c) => void c.edit.toggleKeyframe(),
  },
  {
    keys: 'Del',
    group: 'editing',
    description: 'Delete selected clips',
    matches: (e) => e.key === 'Delete' || e.key === 'Backspace',
    run: (c) => void c.edit.deleteSelection(),
  },
  {
    keys: 'Ctrl+Z',
    group: 'history',
    description: 'Undo',
    matches: (e) => ctrl(e) && !e.shiftKey && e.key.toLowerCase() === 'z',
    run: (c) => c.actions.undo(),
  },
  {
    keys: 'Ctrl+Shift+Z / Ctrl+Y',
    group: 'history',
    description: 'Redo',
    matches: (e) => ctrl(e) && ((e.shiftKey && e.key.toLowerCase() === 'z') || e.key.toLowerCase() === 'y'),
    run: (c) => c.actions.redo(),
  },
  {
    keys: '←',
    group: 'playback',
    description: 'Back one frame (Shift: 1 s)',
    matches: (e) => e.key === 'ArrowLeft',
    run: (c, e) => step(c, -1, e.shiftKey),
  },
  {
    keys: '→',
    group: 'playback',
    description: 'Forward one frame (Shift: 1 s)',
    matches: (e) => e.key === 'ArrowRight',
    run: (c, e) => step(c, 1, e.shiftKey),
  },
  {
    keys: 'Home',
    group: 'playback',
    description: 'Go to start',
    matches: (e) => e.key === 'Home',
    run: (c) => c.playback.seek(0),
  },
  {
    keys: 'End',
    group: 'playback',
    description: 'Go to end',
    matches: (e) => e.key === 'End',
    run: (c) => c.playback.seek(Number.MAX_SAFE_INTEGER),
  },
  {
    keys: 'Esc',
    group: 'views',
    description: 'Close the floating panel, or deselect',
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

const TEXT_INPUTS = new Set(['text', 'search', 'password', 'number', 'url', 'email', 'tel']);

/** Writing text: the only place Space types instead of playing. */
function isWritingText(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable || target instanceof HTMLTextAreaElement) return true;
  return target instanceof HTMLInputElement && TEXT_INPUTS.has(target.type);
}

const isSpace = (e: KeyboardEvent): boolean => e.code === 'Space' || e.key === ' ';

function isTyping(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable;
}

/**
 * Listens for shortcuts on the window. Keys are ignored while the user types in a field.
 * Space is play / pause everywhere in the editor except while writing text or behind a dialog:
 * it's caught before a focused button, checkbox or dropdown can take it.
 */
export function startShortcuts(ctx: AppContext, target: Window = window): () => void {
  const inEditor = (): boolean => ctx.store.get().session.screen === 'editor';
  const dialogOpen = (): boolean => {
    const open = ctx.store.get().ui.openPanel;
    return open !== null && ctx.panels.get(open)?.placement === 'dialog';
  };
  const onSpace = (event: KeyboardEvent): void => {
    if (!isSpace(event) || event.ctrlKey || event.metaKey || event.altKey) return;
    if (!inEditor() || dialogOpen() || isWritingText(event.target)) return;
    event.preventDefault();
    event.stopPropagation();
    if (!event.repeat) ctx.playback.toggle();
  };
  const onKey = (event: KeyboardEvent): void => {
    if (event.defaultPrevented || isTyping(event.target)) return;
    // Editing keys only work in the editor, not on the Start screen.
    if (!inEditor() || isSpace(event)) return;
    const shortcut = SHORTCUTS.find((s) => s.matches(event));
    if (!shortcut) return;
    event.preventDefault();
    shortcut.run(ctx, event);
  };
  // A focused button would fire on Space's keyup: swallow that too.
  const onSpaceUp = (event: KeyboardEvent): void => {
    if (isSpace(event) && inEditor() && !dialogOpen() && !isWritingText(event.target)) event.preventDefault();
  };
  target.addEventListener('keydown', onSpace, true);
  target.addEventListener('keyup', onSpaceUp, true);
  target.addEventListener('keydown', onKey);
  return () => {
    target.removeEventListener('keydown', onSpace, true);
    target.removeEventListener('keyup', onSpaceUp, true);
    target.removeEventListener('keydown', onKey);
  };
}
