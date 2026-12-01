import { activeVersion } from '@shared/project/createProject';
import { formatTime, resolutionFor } from '@shared/project/resolution';
import { Component } from '../core/Component';
import { h } from '../core/dom';
import { icon, type IconName } from '../core/icons';
import { shallowEqual } from '../core/Store';
import type { AppContext } from '../state/AppContext';
import { anchorOf } from './anchor';
import './Canvas.css';

/**
 * The dotted work area with the preview frame in the middle and playback controls under it.
 * The frame keeps its shape and always fits the available height (CSS container units).
 */
export class Canvas extends Component {
  private labelEl: HTMLElement | null = null;
  private timeEl: HTMLElement | null = null;
  private emptyTitle: HTMLElement | null = null;
  private emptyText: HTMLElement | null = null;
  private countEl: HTMLElement | null = null;
  private importButton: HTMLButtonElement | null = null;

  constructor(private readonly ctx: AppContext) {
    super();
  }

  protected render(): HTMLElement {
    this.labelEl = h('span');
    this.timeEl = h('span', { class: 'dc-playback__time' });

    this.countEl = h('span', {}, 'NO CLIPS YET');
    this.emptyTitle = h('span', { class: 'dc-frame__empty-title' });
    this.emptyText = h('span', { class: 'dc-frame__empty-text' });
    const importButton = h(
      'button',
      {
        class: 'dc-frame__import',
        attrs: { type: 'button' },
        on: { click: () => this.onImport(importButton) },
      },
      'Import media',
    );
    this.importButton = importButton;

    return h(
      'section',
      { class: 'dc-canvas', attrs: { 'aria-label': 'Preview' } },
      h('div', { class: 'dc-canvas__row dc-label' }, this.labelEl, this.countEl),
      h(
        'div',
        { class: 'dc-frame' },
        h(
          'div',
          { class: 'dc-frame__empty' },
          icon('upload', 26, 1.8),
          this.emptyTitle,
          this.emptyText,
          importButton,
        ),
      ),
      h(
        'div',
        { class: 'dc-canvas__row dc-playback', attrs: { role: 'group', 'aria-label': 'Playback' } },
        this.control('back', 'Back 5 seconds'),
        h(
          'button',
          {
            class: 'dc-playback__play',
            attrs: { type: 'button', 'aria-label': 'Play', disabled: true, title: 'Arrives in P2' },
          },
          icon('play', 14),
        ),
        this.control('forward', 'Forward 5 seconds'),
        this.timeEl,
        h('div', { class: 'dc-playback__spacer' }),
        h(
          'button',
          {
            class: 'dc-playback__speed',
            attrs: { type: 'button', 'aria-label': 'Playback speed', disabled: true },
          },
          '1×',
        ),
        this.control('volume', 'Volume'),
        this.control('fullscreen', 'Full screen preview'),
      ),
    );
  }

  protected override onMount(): void {
    this.own(
      this.ctx.store.select(
        (s) => ({ aspect: activeVersion(s.project).aspect, settings: s.project.settings }),
        ({ aspect, settings }) => {
          const { width, height } = resolutionFor(settings, aspect);
          this.el.dataset['aspect'] = aspect;
          this.labelEl?.replaceChildren(`FRAME · ${aspect} · ${width}×${height}`);
          this.timeEl?.replaceChildren(`${formatTime(0)} / ${formatTime(0)}`);
        },
        shallowEqual,
      ),
    );
    this.own(
      this.ctx.store.select(
        (s) => s.project.media.length,
        (count) => {
          this.emptyTitle?.replaceChildren(
            count === 0 ? 'Drop videos, images or music' : `${count} file${count === 1 ? '' : 's'} imported`,
          );
          this.emptyText?.replaceChildren(count === 0 ? '' : 'Putting clips on the timeline arrives in P2.');
          this.importButton?.replaceChildren(count === 0 ? 'Import media' : 'Open Media');
          this.countEl?.replaceChildren(
            count === 0 ? 'NO CLIPS YET' : `${count} FILE${count === 1 ? '' : 'S'} IN MEDIA`,
          );
        },
      ),
    );
  }

  /** First import opens the file picker; once there are files, the button opens the Media panel. */
  private onImport(button: HTMLButtonElement): void {
    this.ctx.actions.openPanel('media', anchorOf(button));
    if (this.ctx.store.get().project.media.length === 0 && this.ctx.store.get().media.available) {
      void this.ctx.media.pickAndImport().catch((error: unknown) => console.error('Import failed', error));
    }
  }

  private control(name: IconName, label: string): HTMLButtonElement {
    return h(
      'button',
      { class: 'dc-playback__btn', attrs: { type: 'button', 'aria-label': label, disabled: true } },
      icon(name, 16),
    );
  }
}
