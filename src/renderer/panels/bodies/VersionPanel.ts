import { activeVersion } from '@shared/project/createProject';
import { formatTime } from '@shared/project/resolution';
import { versionDuration } from '@shared/timeline/timeline';
import type { Version, VerticalLayout } from '@shared/types/project';
import { DEFAULT_VERTICAL } from '@shared/versions/versions';
import { Component } from '../../core/Component';
import { h } from '../../core/dom';
import { shallowEqual } from '../../core/Store';
import type { AppContext } from '../../state/AppContext';
import type { AppState } from '../../state/AppState';
import { chips, switchRow } from './styleWidgets';
import './VersionPanel.css';

const LAYOUTS: ReadonlyArray<[VerticalLayout, string]> = [
  ['camera-top', 'Camera on top'],
  ['no-camera', 'No camera'],
  ['split', 'Split 50/50'],
];

/**
 * Version card (screen 11): what this version is, its vertical layout, following the action,
 * the app button zones, and bringing in changes from the version it was made from.
 */
export class VersionPanel extends Component {
  private body!: HTMLElement;
  private renaming = false;
  private confirmDelete = false;

  constructor(private readonly ctx: AppContext) {
    super();
  }

  protected render(): HTMLElement {
    this.body = h('div', { class: 'dc-version' });
    return this.body;
  }

  protected override onMount(): void {
    this.own(
      this.ctx.store.select(
        (s) => ({ versions: s.project.versions, active: s.project.activeVersionId, busy: s.ui.versionBusy }),
        () => this.draw(this.ctx.store.get()),
        shallowEqual,
      ),
    );
  }

  private draw(state: Readonly<AppState>): void {
    const ops = this.ctx.versions;
    const version = activeVersion(state.project);
    const source = ops.sourceOf(version, state);
    const vertical = version.aspect === '9:16';
    const settings = { ...DEFAULT_VERTICAL, ...version.vertical };
    const busy = state.ui.versionBusy ?? null;

    this.body.replaceChildren(
      h(
        'div',
        { class: 'dc-version__head' },
        this.renaming ? this.nameInput(version) : this.nameButton(version),
        h('div', { class: 'dc-version__sub' }, subtitle(version, source)),
      ),
      ...(vertical
        ? [
            h(
              'div',
              { class: 'dc-version__section' },
              h('span', { class: 'dc-version__label' }, 'Layout'),
              chips('Layout', LAYOUTS, settings.layout, (l) => ops.setLayout(l)),
            ),
            h(
              'div',
              { class: 'dc-version__section dc-version__section--switches' },
              switchRow('Follow the action', settings.follow, (on) => void ops.setFollow(on), busy !== null),
              h(
                'p',
                { class: 'dc-version__note' },
                busy ?? 'The crop window moves to where things happen. Drag it in the frame to override.',
              ),
              switchRow('Show app button zones', settings.showZones, (on) => ops.setZones(on)),
            ),
          ]
        : []),
      h(
        'div',
        { class: 'dc-version__section' },
        source
          ? h(
              'p',
              { class: 'dc-version__text' },
              `This version has its own edits. Changes to the ${source.name} don't carry over by themselves.`,
            )
          : h(
              'p',
              { class: 'dc-version__text' },
              'Make a vertical Short or a copy from this version. Each version keeps its own edits.',
            ),
        source
          ? this.button(`Bring in new changes from ${source.name}`, () => ops.bringInChanges())
          : this.button('New 9:16 Short from this', () => ops.newShort()),
        source ? null : this.button('Copy this version', () => ops.duplicate()),
      ),
      h(
        'div',
        { class: 'dc-version__footer' },
        this.confirmDelete
          ? h(
              'div',
              { class: 'dc-version__confirm' },
              h('span', {}, `Delete “${version.name}”? Undo brings it back.`),
              this.button(
                'Cancel',
                () => {
                  this.confirmDelete = false;
                  this.draw(this.ctx.store.get());
                },
                'quiet',
              ),
              this.button(
                'Delete',
                () => {
                  this.confirmDelete = false;
                  ops.remove(version.id);
                },
                'danger',
              ),
            )
          : this.button(
              'Delete this version',
              () => {
                this.confirmDelete = true;
                this.draw(this.ctx.store.get());
              },
              'quiet',
              state.project.versions.length < 2,
            ),
      ),
    );
  }

  private nameButton(version: Version): HTMLElement {
    return h(
      'button',
      {
        class: 'dc-version__name',
        attrs: { type: 'button', title: 'Rename' },
        on: {
          click: () => {
            this.renaming = true;
            this.draw(this.ctx.store.get());
          },
        },
      },
      version.name,
    );
  }

  private nameInput(version: Version): HTMLElement {
    const input = h('input', {
      class: 'dc-version__name-input',
      attrs: { type: 'text', maxlength: 60, value: version.name, 'aria-label': 'Version name' },
    });
    let done = false;
    const finish = (save: boolean): void => {
      if (done) return;
      done = true;
      this.renaming = false;
      if (save) this.ctx.versions.rename(version.id, input.value);
      this.draw(this.ctx.store.get());
    };
    input.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter') finish(true);
      if (e.key === 'Escape') finish(false);
    });
    input.addEventListener('blur', () => finish(true));
    requestAnimationFrame(() => {
      input.focus();
      input.select();
    });
    return input;
  }

  private button(
    label: string,
    onClick: () => void,
    kind: 'normal' | 'quiet' | 'danger' = 'normal',
    disabled = false,
  ): HTMLButtonElement {
    return h(
      'button',
      {
        class: `dc-version__btn dc-version__btn--${kind}`,
        attrs: { type: 'button', disabled },
        on: { click: onClick },
      },
      label,
    );
  }
}

/** "9:16 · 3 MOMENTS FROM THE FULL CUT", "16:9 · 8:45". */
function subtitle(version: Version, source: Version | null): string {
  const length = formatTime(versionDuration(version));
  if (!version.source) return `${version.aspect} · ${length}`;
  const from = source ? source.name.toUpperCase() : 'A DELETED VERSION';
  const n = version.source.moments.length;
  const what = n > 0 ? `${n} MOMENT${n === 1 ? '' : 'S'} FROM ${from}` : `MADE FROM ${from}`;
  return `${version.aspect} · ${length} · ${what}`;
}
