import { activeVersion } from '@shared/project/createProject';
import { SPEECH_LANGUAGES, SPEECH_MODELS, speechRows, type SpeechModel } from '@shared/speech/transcript';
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
  /** Auto captions block; redrawn on its own so progress doesn't rebuild the whole panel. */
  private readonly autoBox = h('div', { class: 'dc-text__autobox' });
  /** The row whose speech is captioned (picked in the panel). */
  private source: string | null = null;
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
    this.own(
      this.ctx.store.select(
        (s) => ({
          speech: s.speech,
          settings: s.settings?.speech,
          versions: s.project.versions,
          media: s.project.media,
        }),
        () => this.drawAuto(this.ctx.store.get()),
        shallowEqual,
      ),
    );
  }

  /** Auto captions (screen 14): pick the row with the speech, switch on; the rest is status. */
  private drawAuto(state: Readonly<AppState>): void {
    const speech = this.ctx.speech;
    const st = state.speech;
    const version = activeVersion(state.project);
    const rows = speechRows(version, state.project.media);
    if (!this.source || !rows.some((r) => r.id === this.source))
      this.source = (rows.find((r) => r.kind === 'sound') ?? rows[0])?.id ?? null;
    const source = rows.find((r) => r.id === this.source) ?? null;
    const captions = source ? speech.captionsRow(source.id, state) : null;
    const { model, language } = speech.settings(state);
    const busy = st.install !== null || st.working !== null;
    const unsupported = st.engine === 'unsupported';

    const pick = h('select', {
      class: 'dc-text__look dc-text__source',
      attrs: { 'aria-label': 'Captions from', disabled: rows.length < 2 || busy },
      on: {
        change: () => {
          this.source = pick.value;
          this.drawAuto(this.ctx.store.get());
        },
      },
    });
    for (const r of rows)
      pick.append(h('option', { attrs: { value: r.id, selected: r.id === this.source } }, r.name));

    const toggle = h('input', {
      attrs: {
        type: 'checkbox',
        role: 'switch',
        'aria-label': 'Auto captions',
        disabled: !source || unsupported || busy || !speech.available,
      },
      on: {
        change: () => {
          if (!source) return;
          if (toggle.checked) void speech.captionRow(source.id);
          else speech.removeCaptions(source.id);
        },
      },
    });
    toggle.checked = !!captions || busy;

    const status = ((): HTMLElement | null => {
      if (!speech.available || unsupported)
        return h(
          'span',
          { class: 'dc-text__auto-note' },
          'Speech-to-text is not available on this computer yet.',
        );
      if (!source) return h('span', { class: 'dc-text__auto-note' }, 'Add a clip with sound first.');
      if (st.install) {
        const { stage, received, total } = st.install;
        const what = stage === 'engine' ? 'speech engine' : stage === 'model' ? 'speech model' : '';
        const text =
          stage === 'checking'
            ? 'Checking the download…'
            : `Downloading the ${what}… ${mb(received)}${total ? ` of ${mb(total)}` : ''}`;
        return this.progressLine(text, total ? received / total : null);
      }
      if (st.working) {
        const w = st.working;
        const file = w.count > 1 ? ` (${w.index + 1} of ${w.count})` : '';
        return this.progressLine(`Listening to ${w.file}${file}… ${w.percent}%`, w.percent / 100);
      }
      if (st.error) return h('span', { class: 'dc-text__auto-note dc-text__auto-note--error' }, st.error);
      if (captions)
        return h(
          'span',
          { class: 'dc-text__auto-note' },
          `${captions.clips.length} lines on “${captions.name}”. `,
          h(
            'button',
            {
              class: 'dc-clip__link',
              attrs: { type: 'button' },
              on: { click: () => void speech.captionRow(source.id) },
            },
            'Redo',
          ),
        );
      const needs = st.engine !== 'ready' || !st.models[model];
      const size = SPEECH_MODELS.find((m) => m.id === model)!.sizeMb + (st.engine === 'ready' ? 0 : 14);
      return h(
        'span',
        { class: 'dc-text__auto-note' },
        needs
          ? `Written down on this PC; nothing is uploaded. The first time needs a ${size} MB download.`
          : 'Written down on this PC; nothing is uploaded.',
      );
    })();

    const langSelect = h('select', {
      class: 'dc-style__select dc-text__lang',
      attrs: { 'aria-label': 'Spoken language', disabled: busy },
      on: { change: () => void speech.setSettings({ language: langSelect.value }) },
    });
    for (const [code, label] of SPEECH_LANGUAGES)
      langSelect.append(h('option', { attrs: { value: code, selected: code === language } }, label));

    this.autoBox.replaceChildren(
      h(
        'div',
        { class: 'dc-style__switch dc-text__auto' },
        h('span', { class: 'dc-text__auto-label' }, 'Auto captions from', pick),
        toggle,
      ),
      ...(status ? [status] : []),
      h(
        'div',
        { class: 'dc-text__auto-opts' },
        h('label', { class: 'dc-text__auto-opt' }, 'Language', langSelect),
        h(
          'div',
          { class: 'dc-text__auto-opt' },
          'Accuracy',
          chips(
            'Speech accuracy',
            SPEECH_MODELS.map((m) => [m.id, m.label] as [SpeechModel, string]),
            model,
            (m) => void speech.setSettings({ model: m }),
            busy,
          ),
        ),
      ),
    );
  }

  private progressLine(text: string, fraction: number | null): HTMLElement {
    return h(
      'div',
      { class: 'dc-text__progress' },
      h(
        'div',
        { class: 'dc-text__progress-top' },
        h('span', {}, text),
        h(
          'button',
          {
            class: 'dc-clip__link',
            attrs: { type: 'button' },
            on: { click: () => this.ctx.speech.cancel() },
          },
          'Stop',
        ),
      ),
      h(
        'div',
        {
          class: 'dc-text__bar',
          attrs: {
            role: 'progressbar',
            'aria-valuemin': 0,
            'aria-valuemax': 100,
            'aria-valuenow': fraction === null ? '' : Math.round(fraction * 100),
          },
        },
        h('div', { class: 'dc-text__bar-fill', style: { width: `${Math.round((fraction ?? 0) * 100)}%` } }),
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
        this.autoBox,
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

function mb(bytes: number): string {
  return `${Math.round(bytes / 1_000_000)} MB`;
}
