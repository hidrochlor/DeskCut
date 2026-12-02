import type { BrandKit, Style, StyleKey } from '@shared/style/brandKit';
import { Component } from '../../core/Component';
import { cx, h } from '../../core/dom';
import { shallowEqual } from '../../core/Store';
import type { AppContext } from '../../state/AppContext';
import type { AppState } from '../../state/AppState';
import { openSettingsAt } from './SettingsPanel';
import { LOOKS, STYLE_GROUPS, linkTag } from './styleWidgets';
import './StylePanel.css';

interface StyleRow {
  name: string;
  keys: readonly StyleKey[];
  describe: (s: Style | BrandKit) => string;
}

const pct = (v: number): string => `${Math.round(v * 1000) / 10}%`;
const where = (p: string): string => p[0]!.toUpperCase() + p.slice(1);

const ROWS: readonly StyleRow[] = [
  {
    name: 'Colors',
    keys: STYLE_GROUPS.colors,
    describe: (s) => `Accent ${s.accent}, highlight ${s.highlight}, text ${s.textColor}`,
  },
  { name: 'Fonts', keys: STYLE_GROUPS.fonts, describe: (s) => `${s.headingFont} + ${s.bodyFont}` },
  {
    name: 'Title text',
    keys: STYLE_GROUPS.title,
    describe: (s) =>
      [
        s.titleUppercase ? 'Capitals' : 'As typed',
        s.titleUnderline ? 'line under' : 'no line',
        pct(s.titleSize),
        where(s.titlePosition),
      ].join(', '),
  },
  {
    name: 'Captions',
    keys: ['captionLook', 'captionSize', 'captionPosition'],
    describe: (s) =>
      [
        LOOKS.find(([v]) => v === s.captionLook)?.[1] ?? s.captionLook,
        pct(s.captionSize),
        where(s.captionPosition),
      ].join(', '),
  },
];

/** Parts of a video's style that arrive in later updates; shown so the list matches the design. */
const LATER = ['Transitions', 'Music level', 'Intro & end card'];

/**
 * Style (screen 15): what this video changed from the brand kit. Reset one thing or all,
 * or copy the changes into the brand kit.
 */
export class StylePanel extends Component {
  private body!: HTMLElement;
  private saving = false;
  private readonly picked = new Set<StyleKey>();

  constructor(private readonly ctx: AppContext) {
    super();
  }

  protected render(): HTMLElement {
    this.body = h('div', { class: 'dc-stylep' });
    return this.body;
  }

  protected override onMount(): void {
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
    const kit = ops.kit(state);
    const style = ops.style(state);
    const changedKeys = ops.changed(state);
    const rows = ROWS.map((row) => ({ row, own: row.keys.some((k) => changedKeys.includes(k)) }));
    const changes = rows.filter((r) => r.own).length;
    if (changes === 0) this.saving = false;

    this.body.replaceChildren(
      h(
        'div',
        {},
        h('div', { class: 'dc-stylep__title' }, "This video's style"),
        h(
          'div',
          { class: 'dc-stylep__sub' },
          `BASED ON BRAND KIT · ${changes === 0 ? 'NO CHANGES' : `${changes} CHANGE${changes === 1 ? '' : 'S'}`}`,
        ),
      ),
      h(
        'div',
        { class: 'dc-stylep__note' },
        'Linked items follow your brand kit. Change one in Text, or ask your AI, and only this video changes. The brand kit never changes from here unless you save to it.',
      ),
      h(
        'div',
        { class: 'dc-stylep__list' },
        ...rows.map(({ row, own }) =>
          h(
            'div',
            { class: 'dc-stylep__row' },
            h(
              'span',
              { class: 'dc-stylep__text' },
              h('span', { class: 'dc-stylep__name' }, row.name),
              h(
                'span',
                { class: 'dc-stylep__val', attrs: { title: row.describe(style) } },
                own ? `${row.describe(style)} (brand: ${row.describe(kit)})` : row.describe(style),
              ),
            ),
            linkTag(own, row.name.toLowerCase(), () => ops.reset(row.keys)),
          ),
        ),
        ...LATER.map((name) =>
          h(
            'div',
            { class: cx('dc-stylep__row', 'dc-stylep__row--later') },
            h(
              'span',
              { class: 'dc-stylep__text' },
              h('span', { class: 'dc-stylep__name' }, name),
              h('span', { class: 'dc-stylep__val' }, 'Arrives in a later update'),
            ),
          ),
        ),
      ),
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
