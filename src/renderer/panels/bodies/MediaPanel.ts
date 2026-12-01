import { mediaStatus } from '@shared/media/mediaStatus';
import { mediaUrl } from '@shared/media/mediaUrl';
import { formatTime } from '@shared/project/resolution';
import type { MediaItem } from '@shared/types/project';
import { Component } from '../../core/Component';
import { clear, cx, h } from '../../core/dom';
import { icon, type IconName } from '../../core/icons';
import { shallowEqual } from '../../core/Store';
import { describeMedia, totalFootageSec } from '../../format';
import { MEDIA_DRAG_TYPE } from '../../timeline/dragTypes';
import type { AppContext } from '../../state/AppContext';
import type { AppState } from '../../state/AppState';
import './MediaPanel.css';

const KIND_ICON: Record<MediaItem['kind'], IconName> = { video: 'film', audio: 'volume', image: 'image' };

/** Imported files with their preparation status, the import button and the watched folder. */
export class MediaPanel extends Component {
  private content: HTMLElement | null = null;

  constructor(private readonly ctx: AppContext) {
    super();
  }

  protected render(): HTMLElement {
    this.content = h('div', { class: 'dc-media' });
    return this.content;
  }

  protected override onMount(): void {
    this.own(
      this.ctx.store.select(
        (s) => ({ items: s.project.media, media: s.media, settings: s.settings }),
        () => this.draw(this.ctx.store.get()),
        shallowEqual,
      ),
    );
  }

  private draw(state: Readonly<AppState>): void {
    const root = this.content;
    if (!root) return;
    clear(root);
    const items = state.project.media;
    root.append(this.stats(state), this.actionsRow(state.media.available));
    root.append(items.length > 0 ? this.list(state) : this.emptyState(state.media.available));
    if (state.media.skipped.length > 0) root.append(this.skipped(state));
    root.append(this.watchFolder(state));
  }

  private stats(state: Readonly<AppState>): HTMLElement {
    const items = state.project.media;
    const ready = items.filter((m) => mediaStatus(m, state.media.jobs[m.id]).state === 'ready').length;
    const card = (value: string, label: string, tone?: 'good'): HTMLElement =>
      h(
        'div',
        { class: 'dc-media__stat' },
        h(
          'div',
          { class: cx('dc-media__stat-value', tone === 'good' && 'dc-media__stat-value--good') },
          value,
        ),
        h('div', { class: 'dc-media__stat-label' }, label),
      );
    return h(
      'div',
      { class: 'dc-media__stats' },
      card(String(items.filter((m) => m.kind === 'video').length), 'videos'),
      card(String(items.filter((m) => m.kind !== 'video').length), 'images & audio'),
      card(formatTime(totalFootageSec(items)), 'footage'),
      card(
        `${ready}/${items.length}`,
        'ready to edit',
        items.length > 0 && ready === items.length ? 'good' : undefined,
      ),
    );
  }

  private actionsRow(available: boolean): HTMLElement {
    return h(
      'div',
      { class: 'dc-media__actions' },
      h(
        'button',
        {
          class: 'dc-media__import',
          attrs: {
            type: 'button',
            disabled: !available,
            title: available ? 'Choose files to import' : 'Open DeskCut as an app to import files',
          },
          on: { click: () => void this.ctx.media.pickAndImport() },
        },
        icon('upload', 14, 2.2),
        'Import',
      ),
      h('span', { class: 'dc-media__hint' }, 'or drop files anywhere on the window'),
    );
  }

  private list(state: Readonly<AppState>): HTMLElement {
    const sorted = [...state.project.media].sort((a, b) => (a.addedAt ?? '').localeCompare(b.addedAt ?? ''));
    return h(
      'ul',
      { class: 'dc-media__list', attrs: { 'aria-label': 'Imported files' } },
      ...sorted.map((m) => this.row(m, state)),
    );
  }

  private row(item: MediaItem, state: Readonly<AppState>): HTMLElement {
    const status = mediaStatus(item, state.media.jobs[item.id]);
    const placeholder = (): HTMLElement =>
      h(
        'span',
        { class: cx('dc-media__thumb', `dc-media__thumb--${item.kind}`) },
        icon(KIND_ICON[item.kind], 16),
      );
    let thumb: HTMLElement = placeholder();
    if (item.thumbnailPath) {
      const img = h('img', {
        class: 'dc-media__thumb',
        attrs: { src: mediaUrl(item.thumbnailPath), alt: '' },
      });
      // A missing or unreadable thumbnail falls back to the file-type icon.
      img.addEventListener('error', () => img.replaceWith(placeholder()), { once: true });
      thumb = img;
    }
    const evened = item.info?.variableFrameRate
      ? h(
          'span',
          {
            class: 'dc-media__tag',
            attrs: { title: 'Uneven frame timing found; editing copy and export even it out' },
          },
          'timing fixed',
        )
      : null;

    const add = h(
      'button',
      {
        class: 'dc-media__add',
        attrs: {
          type: 'button',
          'aria-label': `Add ${item.name ?? 'file'} to the timeline`,
          title: 'Add to timeline',
        },
        on: { click: () => this.ctx.edit.addMedia(item.id) },
      },
      icon('plus', 14, 2.2),
    );
    const li = h(
      'li',
      {
        class: 'dc-media__row',
        dataset: { media: item.id, status: status.state },
        attrs: { draggable: 'true', title: 'Drag onto the timeline, or double-click to add at the end' },
        on: {
          dblclick: () => this.ctx.edit.addMedia(item.id),
          dragstart: (e) => {
            e.dataTransfer?.setData(MEDIA_DRAG_TYPE, item.id);
            if (e.dataTransfer) e.dataTransfer.effectAllowed = 'copy';
          },
        },
      },
      thumb,
      h(
        'div',
        { class: 'dc-media__info' },
        h('span', { class: 'dc-media__name', attrs: { title: item.path } }, item.name ?? item.path),
        h('span', { class: 'dc-media__meta' }, describeMedia(item), evened),
        status.state === 'preparing'
          ? h(
              'div',
              {
                class: 'dc-media__bar',
                attrs: {
                  role: 'progressbar',
                  'aria-valuenow': Math.round(status.progress * 100),
                  'aria-valuemin': 0,
                  'aria-valuemax': 100,
                },
              },
              h('div', {
                class: 'dc-media__bar-fill',
                style: { width: `${Math.round(status.progress * 100)}%` },
              }),
            )
          : null,
      ),
      h('span', { class: cx('dc-media__status', `dc-media__status--${status.state}`) }, status.label),
      add,
    );
    return li;
  }

  private emptyState(available: boolean): HTMLElement {
    return h(
      'div',
      { class: 'dc-media__empty' },
      available
        ? 'Drop videos, images or music here, or press Import.'
        : 'Importing works inside the DeskCut app (this preview runs in a browser).',
    );
  }

  private skipped(state: Readonly<AppState>): HTMLElement {
    return h(
      'div',
      { class: 'dc-media__skipped' },
      h(
        'div',
        { class: 'dc-media__skipped-head' },
        h('span', { class: 'dc-label' }, 'Not imported'),
        h(
          'button',
          {
            class: 'dc-media__link',
            attrs: { type: 'button' },
            on: { click: () => this.ctx.actions.clearSkipped() },
          },
          'Clear',
        ),
      ),
      ...state.media.skipped.map((s) =>
        h(
          'div',
          { class: 'dc-media__skipped-row' },
          h('span', { class: 'dc-media__name' }, s.path.split(/[\\/]/).pop() ?? s.path),
          ` — ${s.reason}`,
        ),
      ),
    );
  }

  private watchFolder(state: Readonly<AppState>): HTMLElement {
    const folder = state.settings?.watchFolder ?? null;
    const disabled = !state.media.available;
    const button = (label: string, onClick: () => Promise<void>): HTMLButtonElement =>
      h(
        'button',
        {
          class: 'dc-media__secondary',
          attrs: { type: 'button', disabled },
          on: { click: () => void onClick() },
        },
        label,
      );

    return h(
      'section',
      { class: 'dc-media__watch', attrs: { 'aria-label': 'Watched folder' } },
      h('span', { class: 'dc-label' }, folder ? 'Watching' : 'Auto-import'),
      folder
        ? h('span', { class: 'dc-media__path', attrs: { title: folder } }, folder)
        : h(
            'span',
            { class: 'dc-media__watch-text' },
            'Pick a folder (phone sync, OBS, camera card…). New recordings there are imported once they finish saving.',
          ),
      h(
        'div',
        { class: 'dc-media__watch-actions' },
        button(folder ? 'Change' : 'Choose folder…', () => this.ctx.media.chooseWatchFolder()),
        folder ? button('Stop', () => this.ctx.media.stopWatching()) : null,
      ),
    );
  }
}
