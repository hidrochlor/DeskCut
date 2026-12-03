import type { StyleKey } from '@shared/style/brandKit';
import { Component } from '../../core/Component';
import { h } from '../../core/dom';
import { shallowEqual } from '../../core/Store';
import type { AppContext } from '../../state/AppContext';
import type { AppState } from '../../state/AppState';
import { openSettingsAt } from './SettingsPanel';
import { STYLE_GROUPS } from './styleWidgets';
import { StyleEditor } from './StyleEditor';
import './StylePanel.css';

/** Groups of settings, as the save picker and the change count name them. */
interface StyleRow {
  name: string;
  keys: readonly StyleKey[];
}

const ROWS: readonly StyleRow[] = [
  { name: 'Colors', keys: STYLE_GROUPS.colors },
  { name: 'Fonts', keys: STYLE_GROUPS.fonts },
  { name: 'Title text', keys: STYLE_GROUPS.title },
  { name: 'Captions', keys: ['captionLook', 'captionSize', 'captionPosition'] },
];

/**
 * Style (screen 15): how this video looks (fonts, headings, captions), starting from the brand
 * kit. Change something and only this video changes; reset one thing or all, or copy the
 * changes into the brand kit. The brand kit itself is edited in Settings.
 */
export class StylePanel extends Component {
  private body!: HTMLElement;
  /** Title and change count; redrawn when the style changes. */
  private readonly head = h('div', { class: 'dc-stylep__head' });
  /** Save / reset buttons (or the save picker) and the Settings link. */
  private readonly foot = h('div', { class: 'dc-stylep__footer' });
  private saving = false;
  private readonly picked = new Set<StyleKey>();

  constructor(private readonly ctx: AppContext) {
    super();
  }

  protected render(): HTMLElement {
    this.body = h(
      'div',
      { class: 'dc-stylep' },
      this.head,
      h('div', { class: 'dc-stylep__editor' }),
      this.foot,
    );
    return this.body;
  }

  protected override onMount(): void {
    const slot = this.body.querySelector('.dc-stylep__editor');
    if (slot) this.child(new StyleEditor(this.ctx), slot);
    this.own(
      this.ctx.store.select(
        (s) => ({ style: s.project.style, kit: s.settings?.brandKit }),
        () => this.draw(this.ctx.store.get()),
        shallowEqual,
      ),
    );
  }

  private draw(state: Readonly<AppState>): void {
    const ops = this.ctx.style;
    const changedKeys = ops.changed(state);
    const rows = ROWS.map((row) => ({ row, own: row.keys.some((k) => changedKeys.includes(k)) }));
    const changes = rows.filter((r) => r.own).length;
    if (changes === 0) this.saving = false;

    this.head.replaceChildren(
      h('div', { class: 'dc-stylep__title' }, "This video's style"),
      h(
        'div',
        { class: 'dc-stylep__sub' },
        `BASED ON BRAND KIT · ${changes === 0 ? 'NO CHANGES' : `${changes} CHANGE${changes === 1 ? '' : 'S'}`}`,
      ),
    );
    this.foot.replaceChildren(
      this.saving ? this.savePicker(rows.filter((r) => r.own).map((r) => r.row)) : this.actions(changes),
      h(
        'span',
        { class: 'dc-stylep__foot' },
        'Edit the brand kit itself in ',
        h(
          'button',
          {
            class: 'dc-stylep__link',
            attrs: { type: 'button' },
            on: { click: () => openSettingsAt(this.ctx, 'brand') },
          },
          'Settings',
        ),
        '.',
      ),
    );
  }

  private actions(changes: number): HTMLElement {
    return h(
      'div',
      { class: 'dc-stylep__actions' },
      h(
        'button',
        {
          class: 'dc-stylep__btn',
          attrs: { type: 'button', disabled: changes === 0 },
          on: {
            click: () => {
              this.saving = true;
              this.picked.clear();
              for (const k of this.ctx.style.changed()) this.picked.add(k);
              this.draw(this.ctx.store.get());
            },
          },
        },
        'Save my changes to brand kit…',
      ),
      h(
        'button',
        {
          class: 'dc-stylep__btn dc-stylep__btn--quiet',
          attrs: { type: 'button', disabled: changes === 0 },
          on: { click: () => this.ctx.style.reset() },
        },
        'Reset everything to brand kit',
      ),
    );
  }

  /** Pick which changes go into the brand kit (every video still linked to it picks them up). */
  private savePicker(rows: readonly StyleRow[]): HTMLElement {
    const owned = this.ctx.style.changed();
    const boxes = rows.map((row) => {
      const keys = row.keys.filter((k) => owned.includes(k));
      const box = h('input', {
        attrs: { type: 'checkbox' },
        on: { change: () => keys.forEach((k) => (box.checked ? this.picked.add(k) : this.picked.delete(k))) },
      });
      box.checked = keys.every((k) => this.picked.has(k));
      return h('label', { class: 'dc-stylep__pick' }, box, row.name);
    });
    return h(
      'div',
      { class: 'dc-stylep__saver' },
      h('span', { class: 'dc-stylep__saver-title' }, 'Save to your brand kit'),
      h(
        'span',
        { class: 'dc-stylep__saver-note' },
        'Every video still linked to the kit picks these up. Exported files never change.',
      ),
      ...boxes,
      h(
        'div',
        { class: 'dc-stylep__saver-actions' },
        h(
          'button',
          {
            class: 'dc-stylep__btn dc-stylep__btn--quiet',
            attrs: { type: 'button' },
            on: {
              click: () => {
                this.saving = false;
                this.draw(this.ctx.store.get());
              },
            },
          },
          'Cancel',
        ),
        h(
          'button',
          {
            class: 'dc-stylep__btn dc-stylep__btn--primary',
            attrs: { type: 'button' },
            on: {
              click: () => {
                const keys = [...this.picked];
                this.saving = false;
                void this.ctx.style
                  .saveToKit(keys)
                  .then(() => this.ctx.actions.notify('Saved to your brand kit.'));
              },
            },
          },
          'Save to brand kit',
        ),
      ),
    );
  }
}
