import { afterEach, beforeEach, describe, expect, it } from 'vitest';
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
  it('shows every left-bar item, and each one has a registered panel', () => {
    for (const item of RAIL_ITEMS) {
      expect(railButton(item.id)).toBeTruthy();
      expect(ctx.panels.has(item.panel)).toBe(true);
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
    expect(root.querySelectorAll('.dc-timeline__lane')).toHaveLength(rows.length);
  });

  it('destroy removes everything and stops listening', () => {
    shell.destroy();
    expect(root.children).toHaveLength(0);
    ctx.actions.openPanel('media');
    expect(root.querySelector('.dc-panel')).toBeNull();
  });
});
