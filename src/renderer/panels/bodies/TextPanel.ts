import { FONTS, type StyleKey } from '@shared/style/brandKit';
import { Component } from '../../core/Component';
import { h } from '../../core/dom';
import { shallowEqual } from '../../core/Store';
import type { AppContext } from '../../state/AppContext';
import type { AppState } from '../../state/AppState';
import {
  LOOKS,
  POSITIONS,
  STYLE_GROUPS,
  chips,
  fontSelect,
  fontStack,
  linkTag,
  sizeSlider,
  swatch,
  switchRow,
  textSample,
} from './styleWidgets';
import './TextPanel.css';

/**
 * Text (screen 14): fonts, headings and captions for this video. Everything starts from the
 * brand kit; a change here only changes this video (tagged "This video", ↺ resets it).
 */
export class TextPanel extends Component {
  private body!: HTMLElement;
  /** Which fold-outs are open, so redraws keep them open. */
  private readonly open = new Set<string>();

  constructor(private readonly ctx: AppContext) {
    super();
  }

  protected render(): HTMLElement {
    this.body = h('div', { class: 'dc-text' });
    return this.body;
  }

  protected override onMount(): void {
    this.own(
      this.ctx.store.select(
        (s) => ({ style: s.project.style, kit: s.settings?.brandKit, ai: s.ai.status }),
        () => this.draw(this.ctx.store.get()),
        shallowEqual,
      ),
    );
  }

  private draw(state: Readonly<AppState>): void {
    const { style: styleOps } = this.ctx;
    const kit = styleOps.kit(state);
    const style = styleOps.style(state);
    const own = styleOps.overrides(state);
    const changed = (keys: readonly StyleKey[]): boolean => keys.some((k) => own[k] !== undefined);
    const tag = (keys: readonly StyleKey[], what: string): HTMLElement =>
      linkTag(changed(keys), what, () => styleOps.reset(keys));
    const set = styleOps.set.bind(styleOps);

    const fontRow = (key: 'headingFont' | 'bodyFont', use: string): HTMLElement =>
      h(
        'div',
        { class: 'dc-text__row' },
        h(
          'span',
          { class: 'dc-text__font' },
          fontSelect(
            key === 'headingFont' ? 'Big text font' : 'Small text font',
            style[key],
            FONTS,
            (f) => set(key, f as (typeof FONTS)[number]),
            key === 'headingFont',
          ),
          h('span', { class: 'dc-text__use' }, use),
        ),
        tag([key], key === 'headingFont' ? 'big text font' : 'small text font'),
      );

    const fold = (id: string, summary: HTMLElement, ...content: HTMLElement[]): HTMLElement => {
      const details = h(
        'details',
        { class: 'dc-text__fold', attrs: { open: this.open.has(id) } },
        summary,
        ...content,
      );
      details.addEventListener('toggle', () => (details.open ? this.open.add(id) : this.open.delete(id)));
      return details;
    };
    const sampleBox = (el: HTMLElement): HTMLElement => h('span', { class: 'dc-text__sample' }, el);

    const titleKeys = [...STYLE_GROUPS.title, 'accent', 'textColor'] as const;
    const title = fold(
      'title',
      h(
        'summary',
        { class: 'dc-text__row dc-text__row--big' },
        sampleBox(textSample('title', style)),
        h('span', { class: 'dc-text__name' }, 'Title'),
        tag(titleKeys, 'titles'),
      ),
      h(
        'div',
        { class: 'dc-text__fold-body' },
        sizeSlider('dc-text-title-size', 'Size', style.titleSize, 0.03, 0.2, (v) => set('titleSize', v)),
        switchRow('Capitals', style.titleUppercase, (on) => set('titleUppercase', on)),
        switchRow('Line under', style.titleUnderline, (on) => set('titleUnderline', on)),
        chips('Title position', POSITIONS, style.titlePosition, (p) => set('titlePosition', p)),
        h(
          'div',
          { class: 'dc-text__swatches' },
          swatch('Line', style.accent, (c) => set('accent', c)),
          swatch('Text', style.textColor, (c) => set('textColor', c)),
        ),
      ),
    );
    const callout = h(
      'div',
      { class: 'dc-text__row dc-text__row--big' },
      sampleBox(textSample('callout', style, 0.9)),
      h('span', { class: 'dc-text__name' }, 'Callout'),
      tag(['highlight'], 'callout colour'),
    );

    const captionKeys = STYLE_GROUPS.captions;
    const look = h('select', {
      class: 'dc-text__look',
      attrs: { 'aria-label': 'Caption look' },
      on: { change: () => set('captionLook', look.value as (typeof LOOKS)[number][0]) },
    });
    for (const [v, label] of LOOKS)
      look.append(h('option', { attrs: { value: v, selected: v === style.captionLook } }, label));
    const highlightNote =
      own.highlight !== undefined
        ? `highlight ${style.highlight} here · brand: ${kit.highlight}`
        : `highlight ${style.highlight}`;

    const captionsChanged = changed(captionKeys);
    this.body.replaceChildren(
      h(
        'div',
        { class: 'dc-text__intro' },
        'Everything here comes from your brand kit. Change one and only this video changes; the brand kit stays as it is.',
      ),
      h('div', { class: 'dc-text__label' }, 'FONTS'),
      h(
        'div',
        { class: 'dc-text__group' },
        fontRow('headingFont', 'Titles, captions, callouts'),
        fontRow('bodyFont', 'Small text, name bars'),
      ),
      h('div', { class: 'dc-text__label dc-text__label--line' }, 'HEADINGS'),
      h('div', { class: 'dc-text__group' }, title, callout),
      h('div', { class: 'dc-text__label dc-text__label--line' }, 'CAPTIONS'),
      h(
        'div',
        { class: 'dc-text__group dc-text__group--captions' },
        h(
          'div',
          { class: 'dc-text__row dc-text__row--big' },
          sampleBox(textSample('caption', style)),
          h(
            'span',
            { class: 'dc-text__name dc-text__name--stack' },
            look,
            h('span', { class: 'dc-text__use' }, highlightNote),
          ),
          tag(captionKeys, 'captions'),
        ),
        h(
          'div',
          { class: 'dc-text__caption-tools' },
          swatch('Highlight', style.highlight, (c) => set('highlight', c)),
          sizeSlider('dc-text-cap-size', 'Size', style.captionSize, 0.03, 0.15, (v) => set('captionSize', v)),
        ),
        h(
          'label',
          {
            class: 'dc-style__switch dc-text__auto',
            attrs: { title: 'Turning speech into captions arrives in the next update.' },
          },
          h('span', {}, 'Auto captions from speech', h('span', { class: 'dc-text__soon' }, 'ARRIVES NEXT')),
          h('input', { attrs: { type: 'checkbox', role: 'switch', disabled: true } }),
        ),
        chips('Caption position', POSITIONS, style.captionPosition, (p) => set('captionPosition', p)),
        h(
          'button',
          {
            class: 'dc-text__save',
            attrs: { type: 'button', disabled: !captionsChanged },
            on: {
              click: () =>
                void styleOps
                  .saveToKit(captionKeys)
                  .then(() => this.ctx.actions.notify('Caption style saved to your brand kit.')),
            },
          },
          'Save this caption style to brand kit',
        ),
      ),
      h(
        'div',
        { class: 'dc-text__footer' },
        h(
          'button',
          {
            class: 'dc-text__add',
            attrs: { type: 'button' },
            on: { click: () => this.ctx.style.addTextAtPlayhead('title') },
          },
          '+ Text at playhead',
        ),
      ),
    );
    // Keep the font list readable in each font.
    for (const sel of this.body.querySelectorAll<HTMLSelectElement>('.dc-style__select'))
      for (const opt of sel.options) opt.style.fontFamily = fontStack(opt.value);
  }
}
