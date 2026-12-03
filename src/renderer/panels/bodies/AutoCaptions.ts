import { activeVersion } from '@shared/project/createProject';
import { SPEECH_LANGUAGES, SPEECH_MODELS, speechRows, type SpeechModel } from '@shared/speech/transcript';
import { Component } from '../../core/Component';
import { h } from '../../core/dom';
import { shallowEqual } from '../../core/Store';
import type { AppContext } from '../../state/AppContext';
import type { AppState } from '../../state/AppState';
import { chips } from './styleWidgets';
import './AutoCaptions.css';

/**
 * Auto captions: pick the row with the speech and switch on; the rest is status (download,
 * listening progress, errors). Lives in the Text panel; redraws on its own so progress doesn't
 * rebuild the panel around it.
 */
export class AutoCaptions extends Component {
  private readonly autoBox = h('div', { class: 'dc-text__autobox' });
  /** The row whose speech is captioned (picked here). */
  private source: string | null = null;

  constructor(private readonly ctx: AppContext) {
    super();
  }

  protected render(): HTMLElement {
    return this.autoBox;
  }

  protected override onMount(): void {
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
}

function mb(bytes: number): string {
  return `${Math.round(bytes / 1_000_000)} MB`;
}
