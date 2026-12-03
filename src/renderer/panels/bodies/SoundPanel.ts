import { SetClipVolume } from '@shared/commands/clipCommands';
import { activeVersion } from '@shared/project/createProject';
import { formatTime } from '@shared/project/resolution';
import { clipEnd, findClip } from '@shared/timeline/timeline';
import { Component } from '../../core/Component';
import { h } from '../../core/dom';
import { icon } from '../../core/icons';
import type { AppContext } from '../../state/AppContext';
import type { AppState } from '../../state/AppState';
import { denoiseSwitch, duckSwitch, fadeChips } from './soundControls';
import './ClipPanel.css';
import './SoundPanel.css';
import { scrubField } from './scrubField';

export const SOUND_PANEL_ID = 'sound';

/**
 * Sound (design scene "sound"): a clip on a sound row. Volume, lower it when someone talks,
 * fades; noise clean-up and more under More.
 */
export class SoundPanel extends Component {
  private body!: HTMLElement;
  private builtFor = '';
  private volumeInput: HTMLInputElement | null = null;
  private volumeValue: HTMLElement | null = null;
  private readonly open = new Set<string>();

  constructor(private readonly ctx: AppContext) {
    super();
  }

  protected render(): HTMLElement {
    this.body = h('div', { class: 'dc-sound' });
    return this.body;
  }

  protected override onMount(): void {
    this.own(this.ctx.store.subscribe((state) => this.update(state)));
    this.update(this.ctx.store.get());
  }

  private update(state: Readonly<AppState>): void {
    const version = activeVersion(state.project);
    const id = state.editor.selectedClipIds.length === 1 ? state.editor.selectedClipIds[0]! : null;
    const found = id ? findClip(version, id) : null;
    if (!found || found.row.kind !== 'sound') {
      if (this.builtFor !== 'none') {
        this.builtFor = 'none';
        this.body.replaceChildren(h('p', { class: 'dc-sound__empty' }, 'Click a clip on a sound row.'));
      }
      return;
    }
    const { clip, row } = found;
    // Rebuild when anything shown as a choice changes; the volume slider updates in place.
    const signature = [
      clip.id,
      row.locked,
      row.name,
      clip.duck,
      clip.denoise,
      clip.fadeInSec,
      clip.fadeOutSec,
      state.ai.status,
    ].join('|');
    if (signature !== this.builtFor) {
      this.builtFor = signature;
      this.build(state);
    }
    const volume = Math.round((clip.volume ?? 1) * 100);
    if (this.volumeInput && document.activeElement !== this.volumeInput)
      this.volumeInput.value = String(volume);
    this.volumeValue?.replaceChildren(`${volume}%`);
  }

  private build(state: Readonly<AppState>): void {
    const version = activeVersion(state.project);
    const found = findClip(version, state.editor.selectedClipIds[0]!)!;
    const { clip, row } = found;
    const item = state.project.media.find((m) => m.id === clip.mediaId);
    const locked = row.locked;
    this.volumeValue = h('span', { class: 'dc-clip__value' });
    this.volumeInput = h('input', {
      class: 'dc-clip__range',
      attrs: { id: 'dc-sound-volume', type: 'range', min: 0, max: 200, step: 1, disabled: locked },
      on: {
        input: () =>
          void this.ctx.actions.execute(
            new SetClipVolume(clip.id, Number(this.volumeInput?.value ?? 100) / 100),
            {
              mergeKey: `volume:${clip.id}`,
            },
          ),
      },
    });
    const more = (id: string, title: string, sub: string, ...content: HTMLElement[]): HTMLElement => {
      const d = h(
        'details',
        { class: 'dc-clip__more-item', attrs: { open: this.open.has(id) } },
        h('summary', {}, title, h('span', { class: 'dc-sound__sub' }, sub)),
        h('div', { class: 'dc-clip__more-body' }, ...content),
      );
      d.addEventListener('toggle', () => (d.open ? this.open.add(id) : this.open.delete(id)));
      return d;
    };
    this.body.replaceChildren(
      h(
        'div',
        { class: 'dc-sound__head' },
        h(
          'span',
          { class: 'dc-sound__name', attrs: { title: item?.path ?? '' } },
          item?.name ?? 'Missing file',
        ),
        h(
          'span',
          { class: 'dc-sound__meta' },
          `${row.name.toUpperCase()} · ${formatTime(clip.startSec)}–${formatTime(clipEnd(clip))}`,
        ),
      ),
      h(
        'div',
        { class: 'dc-clip__section' },
        scrubField(
          h(
            'label',
            { class: 'dc-clip__label', attrs: { for: 'dc-sound-volume' } },
            'Volume',
            this.volumeValue,
          ),
          this.volumeInput,
        ),
        duckSwitch(this.ctx, clip, locked),
      ),
      h('div', { class: 'dc-clip__section' }, fadeChips(this.ctx, clip, locked)),
      h(
        'div',
        { class: 'dc-clip__more' },
        h('span', { class: 'dc-clip__more-label' }, 'MORE'),
        more(
          'noise',
          'Clean up background noise',
          clip.denoise ? 'On' : 'Best for mic rows.',
          denoiseSwitch(this.ctx, clip, locked),
        ),
        more(
          'speed',
          'Speed & pitch',
          '1× · pitch kept',
          h('div', { class: 'dc-clip__soon' }, 'Speed changes arrive in a later update.'),
        ),
        more(
          'music',
          'Replace or add music',
          'Import a file, or add a sound row in Layers.',
          h(
            'button',
            {
              class: 'dc-clip__layout',
              attrs: { type: 'button' },
              on: { click: () => this.ctx.actions.openPanel('media') },
            },
            'Open Media',
          ),
        ),
      ),
      h(
        'div',
        { class: 'dc-clip__footer' },
        h(
          'span',
          { class: 'dc-clip__hint' },
          state.ai.status === 'connected' ? 'or ask your AI “music quieter during the intro”' : '',
        ),
        h(
          'button',
          {
            class: 'dc-clip__delete',
            attrs: { type: 'button', title: 'Delete (Del)' },
            on: { click: () => this.ctx.edit.deleteSelection() },
          },
          icon('trash', 14),
          'Delete',
        ),
      ),
    );
  }
}
