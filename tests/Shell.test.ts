import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { activeVersion } from '@shared/project/createProject';
import { Shell } from '@renderer/shell/Shell';
import { createAppContext, type AppContext } from '@renderer/state/AppContext';
import { RAIL_ITEMS } from '@renderer/shell/railItems';

let ctx: AppContext;
let shell: Shell;
let root: HTMLElement;

const q = <T extends Element = HTMLElement>(selector: string): T | null => root.querySelector<T>(selector);
const railButton = (id: string): HTMLButtonElement => {
  const btn = q<HTMLButtonElement>(`[data-rail="${id}"]`);
  if (!btn) throw new Error(`No rail button ${id}`);
  return btn;
};
const openPanelId = (): string | undefined => q('.dc-panel')?.dataset['panel'];

beforeEach(() => {
  // The window layout (docks, sizes) is remembered in local storage; start each test clean.
  localStorage.clear();
  root = document.createElement('div');
  document.body.append(root);
  ctx = createAppContext();
  shell = new Shell(ctx).mount(root);
});

afterEach(() => {
  shell.destroy();
  root.remove();
});

describe('Shell', () => {
  it('shows every left-bar item; each opens a registered panel or a view (the board)', () => {
    for (const item of RAIL_ITEMS) {
      expect(railButton(item.id)).toBeTruthy();
      if (item.panel) expect(ctx.panels.has(item.panel)).toBe(true);
      else expect(item.view).toBe('board');
    }
  });

  it('a left-bar button opens its panel and clicking again closes it', () => {
    railButton('media').click();
    expect(openPanelId()).toBe('media');
    expect(railButton('media').getAttribute('aria-pressed')).toBe('true');

    railButton('media').click();
    expect(openPanelId()).toBeUndefined();
  });

  it('only one panel is open at a time', () => {
    railButton('media').click();
    railButton('layers').click();
    expect(root.querySelectorAll('.dc-panel')).toHaveLength(1);
    expect(openPanelId()).toBe('layers');
  });

  it('Esc and the × button close the panel', () => {
    railButton('text').click();
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(openPanelId()).toBeUndefined();

    railButton('text').click();
    q<HTMLButtonElement>('.dc-panel__close')?.click();
    expect(openPanelId()).toBeUndefined();
  });

  it('settings opens as a dialog over the whole app', () => {
    railButton('settings').click();
    expect(q('.dc-app__dialogs .dc-dialog .dc-panel--dialog')).toBeTruthy();
  });

  it('the AI dot shows new activity and clears when the AI panel opens', () => {
    const dot = q('.dc-rail__dot');
    expect(dot?.hasAttribute('hidden')).toBe(true);

    ctx.actions.addAiUnread(2);
    expect(dot?.hasAttribute('hidden')).toBe(false);

    railButton('ai').click();
    expect(dot?.hasAttribute('hidden')).toBe(true);
    expect(ctx.store.get().ai.unread).toBe(0);
  });

  it('the shape buttons change the version shape and the frame label', () => {
    q<HTMLButtonElement>('[aria-label="Vertical 9:16"]')?.click();
    expect(activeVersion(ctx.store.get().project).aspect).toBe('9:16');
    expect(q('.dc-canvas')?.dataset['aspect']).toBe('9:16');
    expect(q('.dc-canvas__row')?.textContent).toContain('1080×1920');
  });

  it('the plug icon reflects the AI connection', () => {
    ctx.actions.setAiStatus('connected', 'Some AI app');
    const plug = q<HTMLButtonElement>('.dc-topbar__plug');
    expect(plug?.getAttribute('aria-label')).toBe('AI connected via MCP (Some AI app)');
    expect(q('.dc-topbar__plug-dot')?.dataset['status']).toBe('connected');
  });

  it('the timeline shows one lane per row', () => {
    const rows = activeVersion(ctx.store.get().project).rows;
    expect(root.querySelectorAll('.dc-tl__lane')).toHaveLength(rows.length);
  });

  it('destroy removes everything and stops listening', () => {
    shell.destroy();
    expect(root.children).toHaveLength(0);
    ctx.actions.openPanel('media');
    expect(root.querySelector('.dc-panel')).toBeNull();
  });

  it('docks a panel beside the canvas, keeps it next to a floating one, and floats it back', () => {
    railButton('media').click();
    q<HTMLButtonElement>('.dc-panel__dock')!.click();
    expect(ctx.store.get().ui).toMatchObject({ openPanel: null, docks: { left: 'media', right: null } });
    expect(q('.dc-dock--left')?.hidden).toBe(false);
    expect(q('.dc-dock--left .dc-panel--docked')?.dataset['panel']).toBe('media');
    expect(railButton('media').getAttribute('aria-pressed')).toBe('true');

    // Another panel still floats; the docked one stays.
    railButton('text').click();
    expect(q('.dc-center__panels .dc-panel')?.dataset['panel']).toBe('text');
    expect(q('.dc-dock--left .dc-panel')?.dataset['panel']).toBe('media');

    // Esc only closes the floating one.
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(q('.dc-center__panels .dc-panel')).toBeNull();
    expect(q('.dc-dock--left .dc-panel')).toBeTruthy();

    q<HTMLButtonElement>('.dc-dock--left .dc-panel__dock')!.click();
    expect(ctx.store.get().ui).toMatchObject({ openPanel: 'media', docks: { left: null } });
    expect(q('.dc-dock--left')?.hidden).toBe(true);
  });

  it('the left-bar button hides a docked panel, and docks come back next time', () => {
    ctx.actions.dockPanel('ai', 'right');
    expect(q('.dc-dock--right .dc-panel')?.dataset['panel']).toBe('ai');
    expect(JSON.parse(localStorage.getItem('deskcut.layout') ?? '{}').docks).toEqual({
      left: null,
      right: 'ai',
    });

    shell.destroy();
    ctx = createAppContext();
    shell = new Shell(ctx).mount(root);
    expect(ctx.store.get().ui.docks.right).toBe('ai');

    railButton('ai').click();
    expect(ctx.store.get().ui.docks.right).toBeNull();
    expect(q('.dc-dock--right')?.hidden).toBe(true);
  });

  it('dragging the line above the timeline resizes it; double-click folds it', () => {
    const center = q('.dc-center')!;
    const sash = q('.dc-center__timeline > .dc-sash')!;
    const slot = q('.dc-center__timeline')!;
    slot.getBoundingClientRect = () => ({ height: 264 }) as DOMRect;
    center.getBoundingClientRect = () => ({ height: 800 }) as DOMRect;
    sash.dispatchEvent(new MouseEvent('pointerdown', { button: 0, clientY: 500, bubbles: true }));
    sash.dispatchEvent(new MouseEvent('pointermove', { clientY: 400, bubbles: true }));
    sash.dispatchEvent(new MouseEvent('pointerup', { clientY: 400, bubbles: true }));
    expect(center.style.getPropertyValue('--dc-tl-height')).toBe('364px');

    sash.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    expect(center.style.getPropertyValue('--dc-tl-height')).toBe('34px');
    sash.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    expect(center.style.getPropertyValue('--dc-tl-height')).toBe('364px');
  });

  it('the AI panel offers an example prompt with a copy button', async () => {
    const writeText = vi.fn(() => Promise.resolve());
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    railButton('ai').click();
    [...document.querySelectorAll<HTMLButtonElement>('.dc-ai__tab')]
      .find((t) => t.textContent === 'Edits')!
      .click();
    q<HTMLButtonElement>('.dc-ai__try-copy')!.click();
    await Promise.resolve();
    expect(writeText).toHaveBeenCalledWith('Can you see my current project?');
    expect(q('.dc-ai__try-copy')?.textContent).toBe('Copied');
  });
});
