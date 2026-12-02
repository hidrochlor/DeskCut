import type { BrandKit } from '@shared/style/brandKit';
import { Component } from '../../core/Component';
import { h } from '../../core/dom';
import { icon } from '../../core/icons';
import type { AppContext } from '../../state/AppContext';
import { fontStack, textSample } from './styleWidgets';
import './KitPanel.css';

/**
 * Brand kit draft (screen 10 in the AI flow): what the user told their AI on the left, the
 * kit it drafted on the right. Save makes it the brand kit; nothing changes until then.
 */
export class KitPanel extends Component {
  private body!: HTMLElement;

  constructor(private readonly ctx: AppContext) {
    super();
  }

  protected render(): HTMLElement {
    this.body = h('div', { class: 'dc-kit' });
    return this.body;
  }

  protected override onMount(): void {
    this.own(
      this.ctx.store.select(
        (s) => s.ai.kitDraft,
        (draft) => this.draw(draft),
      ),
    );
  }

  private draw(draft: BrandKit | null): void {
    if (!draft) {
      this.body.replaceChildren(
        this.head(),
        h(
          'p',
          { class: 'dc-kit__empty' },
          'No draft right now. Ask your AI to draft your brand kit, and it appears here.',
        ),
      );
      return;
    }
    const label = (text: string): HTMLElement => h('span', { class: 'dc-kit__label' }, text);
    const answers = draft.answers ?? [];
    const card = (kind: 'title' | 'caption' | 'callout', name: string, note: string): HTMLElement =>
      h(
        'div',
        { class: 'dc-kit__card' },
        h('div', { class: 'dc-kit__card-sample' }, textSample(kind, draft, 1.5)),
        h(
          'div',
          { class: 'dc-kit__card-foot' },
          h('span', {}, name),
          h('span', { class: 'dc-kit__mono' }, note),
        ),
      );
    const swatch = (color: string, name: string): HTMLElement =>
      h(
        'div',
        { class: 'dc-kit__swatch' },
        h('span', { class: 'dc-kit__swatch-color', style: { background: color }, attrs: { title: color } }),
        h('span', { class: 'dc-kit__swatch-name' }, name),
      );
    const look = draft.captionLook === 'bold-pop' ? 'WORD HIGHLIGHT' : draft.captionLook.toUpperCase();

    this.body.replaceChildren(
      this.head(),
      h(
        'div',
        { class: 'dc-kit__intro' },
        h('div', { class: 'dc-kit__title' }, 'Your brand kit'),
        h('div', { class: 'dc-kit__sub' }, 'DRAFTED BY YOUR AI FROM YOUR ANSWERS · NOT SAVED YET'),
      ),
      h(
        'div',
        { class: 'dc-kit__cols' },
        h(
          'div',
          { class: 'dc-kit__answers' },
          label('WHAT YOU TOLD YOUR AI'),
          ...(answers.length > 0
            ? answers.map((a) =>
                h(
                  'div',
                  { class: 'dc-kit__answer' },
                  h('div', { class: 'dc-kit__q' }, a.q),
                  h('div', { class: 'dc-kit__a' }, a.a),
                ),
              )
            : [
                h(
                  'div',
                  { class: 'dc-kit__answer dc-kit__q' },
                  'Your AI sent the draft without your answers.',
                ),
              ]),
          h('p', { class: 'dc-kit__hint' }, 'Keep answering in your AI app and this kit updates.'),
        ),
        h(
          'div',
          { class: 'dc-kit__main' },
          h(
            'div',
            { class: 'dc-kit__section' },
            label('TEXT STYLES'),
            h(
              'div',
              { class: 'dc-kit__cards' },
              card('title', 'Title', draft.titlePosition.toUpperCase()),
              card(
                'caption',
                `Captions · ${draft.captionLook === 'bold-pop' ? 'Bold pop' : draft.captionLook === 'boxed' ? 'Boxed' : 'Plain'}`,
                look,
              ),
              card('callout', 'Callout', 'TOP LEFT'),
            ),
          ),
          h(
            'div',
            { class: 'dc-kit__section dc-kit__section--row' },
            h(
              'div',
              { class: 'dc-kit__block' },
              label('COLORS'),
              h(
                'div',
                { class: 'dc-kit__swatches' },
                swatch(draft.accent, 'Accent'),
                swatch(draft.highlight, 'Highlight'),
                swatch(draft.textColor, 'Text'),
              ),
            ),
            h(
              'div',
              { class: 'dc-kit__block' },
              label('FONTS'),
              h(
                'span',
                { class: 'dc-kit__font-big', style: { 'font-family': fontStack(draft.headingFont) } },
                draft.headingFont,
                h('span', { class: 'dc-kit__font-use' }, ' titles, captions'),
              ),
              h(
                'span',
                { class: 'dc-kit__font-small', style: { 'font-family': fontStack(draft.bodyFont) } },
                draft.bodyFont,
                h('span', { class: 'dc-kit__font-use' }, ' small text'),
              ),
            ),
            h(
              'div',
              { class: 'dc-kit__block' },
              label('INTRO / OUTRO'),
              h('span', { class: 'dc-kit__font-use' }, 'Arrives in a later update'),
            ),
          ),
          h(
            'div',
            { class: 'dc-kit__rules' },
            label('EDITING RULES · YOUR AI FOLLOWS THESE ON EVERY EDIT'),
            ...draft.rules.map((rule, i) => {
              const toggle = h('input', {
                attrs: { type: 'checkbox', role: 'switch', 'aria-label': rule.text },
                on: {
                  change: () =>
                    this.ctx.actions.setKitDraft({
                      ...draft,
                      rules: draft.rules.map((r, j) => (j === i ? { ...r, on: toggle.checked } : r)),
                    }),
                },
              });
              toggle.checked = rule.on;
              return h('label', { class: 'dc-kit__rule' }, rule.text, toggle);
            }),
          ),
        ),
      ),
      h(
        'div',
        { class: 'dc-kit__footer' },
        h(
          'span',
          { class: 'dc-kit__foot-note' },
          'This becomes your brand kit: every new video starts from it. Change it later in Settings.',
        ),
        h(
          'button',
          {
            class: 'dc-kit__btn dc-kit__btn--quiet',
            attrs: { type: 'button' },
            on: { click: () => this.ctx.style.skipDraft() },
          },
          'Skip for now',
        ),
        h(
          'button',
          {
            class: 'dc-kit__btn',
            attrs: { type: 'button' },
            on: {
              click: () =>
                this.ctx.actions.notify(
                  'Tell your AI what to change in your AI app. The new draft shows up here.',
                ),
            },
          },
          'Ask your AI to change…',
        ),
        h(
          'button',
          {
            class: 'dc-kit__btn dc-kit__btn--primary',
            attrs: { type: 'button' },
            on: {
              click: () =>
                void this.ctx.style.acceptDraft().then(() => this.ctx.actions.notify('Brand kit saved.')),
            },
          },
          'Save kit',
        ),
      ),
    );
  }

  private head(): HTMLElement {
    return h(
      'div',
      { class: 'dc-kit__head' },
      h('span', { class: 'dc-kit__brand' }, h('span', { class: 'dc-kit__dot' }), 'Brand kit'),
      h(
        'button',
        {
          class: 'dc-panel__close',
          attrs: { type: 'button', 'aria-label': 'Close' },
          on: { click: () => this.ctx.actions.closePanel() },
        },
        icon('close', 16),
      ),
    );
  }
}
