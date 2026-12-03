import type { ExportQuality } from '@shared/ipc';
import { activeVersion } from '@shared/project/createProject';
import { formatTime, resolutionFor } from '@shared/project/resolution';
import { versionDuration } from '@shared/timeline/timeline';
import type { AspectRatio, Version } from '@shared/types/project';
import { Component } from '../../core/Component';
import { clear, h } from '../../core/dom';
import { icon } from '../../core/icons';
import { shallowEqual } from '../../core/Store';
import { shortFolder } from '../../format';
import type { AppContext } from '../../state/AppContext';
import type { AppState } from '../../state/AppState';
import './ExportPanel.css';

const SHAPES: ReadonlyArray<[AspectRatio, string]> = [
  ['16:9', '16:9 YouTube'],
  ['9:16', '9:16 Short'],
  ['1:1', '1:1'],
];
const QUALITIES: ReadonlyArray<[ExportQuality, string]> = [
  ['720p', '720p'],
  ['1080p', '1080p'],
  ['original', 'Original'],
];

/**
 * Export (screen 8): pick the version, shape and quality, see where it's saved, export.
 * While exporting it shows progress and Cancel; afterwards Show in folder.
 */
export class ExportPanel extends Component {
  private body!: HTMLElement;
  private versionId: string;
  private aspect: AspectRatio;
  private quality: ExportQuality = '1080p';
  private hardware = true;
  private output: string | null = null;
  /** True once the user picked a place, so it isn't replaced by the suggestion. */
  private outputPicked = false;

  constructor(private readonly ctx: AppContext) {
    super();
    const project = ctx.store.get().project;
    this.versionId = project.activeVersionId;
    this.aspect = activeVersion(project).aspect;
    // Starts from Settings → Export defaults.
    const defaults = ctx.store.get().settings?.exportDefaults;
    if (defaults) {
      this.quality = defaults.quality;
      this.hardware = defaults.hardware;
    }
  }

  protected render(): HTMLElement {
    this.body = h('div', { class: 'dc-export' });
    return this.body;
  }

  protected override onMount(): void {
    this.own(
      this.ctx.store.select(
        (s) => ({
          project: s.project,
          exporting: s.exporting,
          folder: s.session.folder,
          missing: s.session.missing,
          ai: s.ai.status,
        }),
        () => this.draw(this.ctx.store.get()),
        shallowEqual,
      ),
    );
    void this.suggestOutput();
  }

  private version(state: Readonly<AppState>): Version {
    return state.project.versions.find((v) => v.id === this.versionId) ?? activeVersion(state.project);
  }

  /** "<project>.mp4" in the project folder; other versions add their name. */
  private async suggestOutput(): Promise<void> {
    const state = this.ctx.store.get();
    const folder = state.session.folder;
    if (!folder || this.outputPicked) return;
    const version = this.version(state);
    const name =
      version.id === state.project.versions[0]?.id
        ? state.project.name
        : `${state.project.name} - ${version.name}`;
    this.output = await this.ctx.exporter.defaultOutput(folder, name);
    this.draw(this.ctx.store.get());
  }

  private draw(state: Readonly<AppState>): void {
    clear(this.body);
    const { project, exporting } = state;
    const version = this.version(state);
    const length = versionDuration(version);
    this.body.append(
      h('div', { class: 'dc-export__head' }, h('span', { class: 'dc-export__title' }, project.name)),
    );

    const busy = exporting.status === 'running';
    const versionSelect = h('select', {
      class: 'dc-export__select',
      attrs: { id: 'dc-export-version', disabled: busy },
      on: {
        change: () => {
          this.versionId = versionSelect.value;
          this.aspect = this.version(this.ctx.store.get()).aspect;
          void this.suggestOutput();
          this.draw(this.ctx.store.get());
        },
      },
    });
    for (const v of project.versions) {
      versionSelect.append(
        h(
          'option',
          { attrs: { value: v.id, selected: v.id === version.id } },
          `${v.name} · ${formatTime(versionDuration(v))}`,
        ),
      );
    }
    this.body.append(
      h(
        'div',
        { class: 'dc-export__section' },
        h('label', { class: 'dc-export__label', attrs: { for: 'dc-export-version' } }, 'Version'),
        versionSelect,
      ),
    );

    const chips = <T extends string>(
      options: ReadonlyArray<[T, string]>,
      value: T,
      pick: (v: T) => void,
    ): HTMLElement =>
      h(
        'div',
        { class: 'dc-export__chips' },
        ...options.map(([v, label]) =>
          h(
            'button',
            {
              class: 'dc-export__chip',
              attrs: { type: 'button', 'aria-pressed': String(v === value), disabled: busy, title: label },
              on: {
                click: () => {
                  pick(v);
                  this.draw(this.ctx.store.get());
                },
              },
            },
            label,
          ),
        ),
      );
    this.body.append(
      h(
        'div',
        { class: 'dc-export__section' },
        h('span', { class: 'dc-export__label' }, 'Shape'),
        chips(SHAPES, this.aspect, (v) => (this.aspect = v)),
        h('span', { class: 'dc-export__label dc-export__label--spaced' }, 'Quality'),
        chips(QUALITIES, this.quality, (v) => (this.quality = v)),
      ),
    );

    const hw = exporting.hardware;
    const toggle = h('input', {
      attrs: {
        type: 'checkbox',
        role: 'switch',
        disabled: !hw || busy,
        'aria-label': 'Faster export',
      },
      on: { change: () => (this.hardware = toggle.checked) },
    });
    toggle.checked = Boolean(hw) && this.hardware;
    const size = sizeFor(project.settings, this.aspect, this.quality);
    this.body.append(
      h(
        'div',
        { class: 'dc-export__section dc-export__section--rows' },
        h(
          'label',
          { class: 'dc-export__row' },
          h(
            'span',
            { class: 'dc-export__row-text' },
            hw ? `Faster export (${hw})` : 'Faster export',
            hw ? null : h('span', { class: 'dc-export__hint' }, 'No hardware encoder found on this PC'),
          ),
          toggle,
        ),
        h(
          'details',
          { class: 'dc-export__more' },
          h('summary', {}, 'Advanced — frame rate, bitrate, audio'),
          h(
            'div',
            { class: 'dc-export__hint' },
            `${size.width}×${size.height} · ${project.settings.fps} fps · auto bitrate · AAC stereo`,
          ),
        ),
      ),
    );

    this.body.append(this.footer(state, length));
  }

  private footer(state: Readonly<AppState>, length: number): HTMLElement {
    const { exporting, session } = state;
    const foot = h('div', { class: 'dc-export__foot' });

    if (exporting.status === 'running') {
      const pct = Math.round(exporting.progress * 100);
      foot.append(
        h(
          'div',
          { class: 'dc-export__status' },
          `Exporting ${pct}%`,
          exporting.etaSec !== null ? ` · about ${formatTime(Math.ceil(exporting.etaSec))} left` : '',
        ),
        h(
          'div',
          {
            class: 'dc-export__bar',
            attrs: { role: 'progressbar', 'aria-valuenow': pct, 'aria-valuemin': 0, 'aria-valuemax': 100 },
          },
          h('div', { class: 'dc-export__fill', style: { width: `${pct}%` } }),
        ),
        h(
          'button',
          {
            class: 'dc-export__secondary',
            attrs: { type: 'button' },
            on: { click: () => this.ctx.exporter.cancel() },
          },
          'Cancel',
        ),
      );
      return foot;
    }

    if (exporting.status === 'done' && exporting.output) {
      const output = exporting.output;
      foot.append(
        h(
          'div',
          { class: 'dc-export__done' },
          icon('download', 14),
          `Saved · ${output.split(/[\\/]/).pop()}`,
        ),
        h(
          'button',
          {
            class: 'dc-export__primary',
            attrs: { type: 'button' },
            on: { click: () => this.ctx.exporter.reveal(output) },
          },
          'Show in folder',
        ),
        h(
          'button',
          {
            class: 'dc-export__secondary',
            attrs: { type: 'button' },
            on: {
              click: () => {
                this.ctx.exporter.reset();
                this.outputPicked = false;
                void this.suggestOutput();
              },
            },
          },
          'Export again',
        ),
      );
      return foot;
    }

    if (exporting.status === 'failed' && exporting.error) {
      foot.append(h('div', { class: 'dc-export__error' }, exporting.error));
    }
    if (exporting.status === 'cancelled')
      foot.append(h('div', { class: 'dc-export__hint' }, 'Export cancelled.'));

    const missing = session.missing.length;
    const reason = !this.ctx.exporter.available
      ? 'Exporting works inside the DeskCut app.'
      : !session.folder
        ? 'Save the project first.'
        : length <= 0
          ? 'Put something on the timeline first.'
          : missing > 0
            ? `${missing} file${missing === 1 ? ' is' : 's are'} missing. Find ${missing === 1 ? 'it' : 'them'} in Media first.`
            : null;

    const output = this.output;
    foot.append(
      h(
        'span',
        { class: 'dc-export__path', attrs: { title: output ?? '' } },
        'SAVE TO · ',
        output ? shortFolder(output.replace(/[\\/][^\\/]*$/, '')) : '—',
        output
          ? h(
              'button',
              { class: 'dc-export__link', attrs: { type: 'button' }, on: { click: () => void this.pick() } },
              ' · change',
            )
          : null,
      ),
      h(
        'button',
        {
          class: 'dc-export__primary',
          attrs: { type: 'button', disabled: Boolean(reason) || !output, title: reason ?? '' },
          on: { click: () => void this.start() },
        },
        'Export video',
      ),
    );
    const hint = reason ?? (state.ai.status === 'connected' ? 'or ask your AI “export the Short”' : null);
    if (hint) foot.append(h('span', { class: 'dc-export__hint dc-export__center' }, hint));
    return foot;
  }

  private async pick(): Promise<void> {
    if (!this.output) return;
    const picked = await this.ctx.exporter.pickOutput(this.output);
    if (!picked) return;
    this.output = picked;
    this.outputPicked = true;
    this.draw(this.ctx.store.get());
  }

  private async start(): Promise<void> {
    const state = this.ctx.store.get();
    if (!this.output) return;
    // Save first, so the exported file and the project on disk agree.
    await this.ctx.session.saveNow();
    // Text clips are drawn here (where the fonts are) and handed to the export as pictures.
    await this.ctx.text
      .ensure(state.project, this.version(state), this.ctx.style.style(state), this.aspect)
      .catch(() => undefined);
    await this.ctx.exporter.run({
      project: state.project,
      versionId: this.version(state).id,
      aspect: this.aspect,
      quality: this.quality,
      hardware: this.hardware && Boolean(state.exporting.hardware),
      output: this.output,
    });
  }
}

function sizeFor(
  settings: AppState['project']['settings'],
  aspect: AspectRatio,
  quality: ExportQuality,
): { width: number; height: number } {
  const base = resolutionFor(settings, aspect);
  const short = Math.min(base.width, base.height);
  const target = quality === '720p' ? 720 : quality === '1080p' ? 1080 : short;
  const even = (v: number): number => Math.max(2, Math.round((v * target) / short / 2) * 2);
  return { width: even(base.width), height: even(base.height) };
}
