import { mediaStatus } from '@shared/media/mediaStatus';
import { mediaUrl } from '@shared/media/mediaUrl';
import { formatTime } from '@shared/project/resolution';
import type { MediaItem } from '@shared/types/project';
import { Component } from '../../core/Component';
import { clear, cx, h } from '../../core/dom';
import { icon, type IconName } from '../../core/icons';
import { shallowEqual } from '../../core/Store';
import { describeMedia, shortFolder, totalFootageSec } from '../../format';
import type { AppContext } from '../../state/AppContext';
import type { AppState } from '../../state/AppState';
import { MEDIA_DRAG_TYPE } from '../../timeline/dragTypes';
import './MediaPanel.css';

const KIND_ICON: Record<MediaItem['kind'], IconName> = { video: 'film', audio: 'volume', image: 'image' };

type Tone = 'good' | 'busy' | 'muted' | 'bad';

/** The "+ Import" button in the panel's title bar (screen 7). */
export function mediaHeaderActions(ctx: AppContext): HTMLElement[] {
  const available = ctx.store.get().media.available;
  return [
    h(
      'button',
      {
        class: 'dc-panel__action dc-media__import',
        attrs: {
          type: 'button',
          disabled: !available,
          title: available ? 'Choose files to import' : 'Open DeskCut as an app to import files',
        },
        on: { click: () => void ctx.media.pickAndImport() },
      },
      '+ Import',
    ),
  ];
}

/**
 * Imported files (screen 7): totals, one row per file with its status, and the drop zone
 * that also names the watched folder. Drag a row onto the timeline, or double-click it.
 */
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
        (s) => ({
          items: s.project.media,
          versions: s.project.versions,
          media: s.media,
          settings: s.settings,
        }),
        () => this.draw(this.ctx.store.get()),
        shallowEqual,
      ),
    );
  }

  private draw(state: Readonly<AppState>): void {
    const root = this.content;
    if (!root) return;
    clear(root);
    root.append(this.stats(state));
    if (state.project.media.length > 0) root.append(this.list(state));
    if (state.media.skipped.length > 0) root.append(this.skipped(state));
    root.append(this.dropZone(state));
  }

  private stats(state: Readonly<AppState>): HTMLElement {
    const items = state.project.media;
    const ready = items.filter((m) => mediaStatus(m, state.media.jobs[m.id]).state === 'ready').length;
    const videos = items.filter((m) => m.kind === 'video').length;
    const images = items.filter((m) => m.kind === 'image').length;
    const sounds = items.filter((m) => m.kind === 'audio').length;
    const card = (value: string, label: string, good = false): HTMLElement =>
      h(
        'div',
        { class: 'dc-media__stat' },
        h('div', { class: cx('dc-media__stat-value', good && 'dc-media__stat-value--good') }, value),
        h('div', { class: 'dc-media__stat-label' }, label),
      );
    const plural = (n: number, one: string, many: string): string => (n === 1 ? one : many);
    return h(
      'div',
      { class: 'dc-media__stats' },
      card(String(videos), plural(videos, 'video', 'videos')),
      sounds > 0
        ? card(String(images + sounds), 'images & sound')
        : card(String(images), plural(images, 'image', 'images')),
      card(formatTime(totalFootageSec(items)), 'raw footage'),
      card(`${ready}/${items.length}`, 'ready to edit', items.length > 0 && ready === items.length),
    );
  }

  private list(state: Readonly<AppState>): HTMLElement {
    const used = usedMediaIds(state);
    const sorted = [...state.project.media].sort((a, b) => (a.addedAt ?? '').localeCompare(b.addedAt ?? ''));
    return h(
      'ul',
      { class: 'dc-media__list', attrs: { 'aria-label': 'Imported files' } },
      ...sorted.map((m) => this.row(m, state, used.has(m.id))),
    );
  }

  private row(item: MediaItem, state: Readonly<AppState>, onTimeline: boolean): HTMLElement {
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

    const missing = state.session.missing.includes(item.id);
    let label = status.label;
    let tone: Tone = 'busy';
    if (status.state === 'failed') tone = 'bad';
    if (status.state === 'ready') {
      label = onTimeline ? 'On timeline' : 'Not used';
      tone = onTimeline ? 'good' : 'muted';
    }
    const meta = item.info?.variableFrameRate
      ? `${describeMedia(item)} · uneven timing, fixed in the editing copy`
      : item.path;

    return h(
      'li',
      {
        class: 'dc-media__row',
        dataset: { media: item.id, status: missing ? 'missing' : status.state },
        attrs: { draggable: 'true', title: 'Drag onto the timeline, or double-click to add it at the end' },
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
        h('span', { class: 'dc-media__name' }, item.name ?? item.path),
        h('span', { class: 'dc-media__meta', attrs: { title: meta } }, describeMedia(item)),
      ),
      missing
        ? h(
            'button',
            {
              class: 'dc-media__status dc-media__status--bad dc-media__find',
              attrs: { type: 'button', title: `Not found at ${item.path}. Click to point to it.` },
              on: { click: () => void this.ctx.session.locate(item.id) },
            },
            'Missing · find',
          )
        : h('span', { class: cx('dc-media__status', `dc-media__status--${tone}`) }, label),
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
          h('span', { class: 'dc-media__skipped-name' }, s.path.split(/[\\/]/).pop() ?? s.path),
          ` — ${s.reason}`,
        ),
      ),
    );
  }

  /** "Drop videos…" plus where new recordings come from. The folder name changes it. */
  private dropZone(state: Readonly<AppState>): HTMLElement {
    if (!state.media.available) {
      return h(
        'div',
        { class: 'dc-media__drop dc-media__empty' },
        'Importing works inside the DeskCut app (this preview runs in a browser).',
      );
    }
    const folder = state.settings?.watchFolder ?? null;
    const link = (
      text: string,
      title: string,
      onClick: () => Promise<void>,
      cls: string,
    ): HTMLButtonElement =>
      h(
        'button',
        { class: cls, attrs: { type: 'button', title }, on: { click: () => void onClick() } },
        text,
      );
    const choose = (): Promise<void> => this.ctx.media.chooseWatchFolder();
    return h(
      'div',
      { class: 'dc-media__drop' },
      'Drop videos, images or music here.',
      h('br'),
      ...(folder
        ? [
            'New recordings arrive on their own from ',
            link(shortFolder(folder), `${folder}\nClick to pick another folder`, choose, 'dc-media__folder'),
            ' (any folder: camera card, OBS, phone sync…) · ',
            link('stop', 'Stop watching this folder', () => this.ctx.media.stopWatching(), 'dc-media__link'),
          ]
        : [
            link('Pick a folder', 'Choose a folder to watch', choose, 'dc-media__folder'),
            ' and new recordings arrive on their own (camera card, OBS, phone sync…)',
          ]),
    );
  }
}

/** Media used by any clip in any version. */
function usedMediaIds(state: Readonly<AppState>): Set<string> {
  const ids = new Set<string>();
  for (const v of state.project.versions)
    for (const r of v.rows) for (const c of r.clips) if (c.mediaId) ids.add(c.mediaId);
  return ids;
}
