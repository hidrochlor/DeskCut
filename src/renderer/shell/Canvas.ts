import { activeVersion } from '@shared/project/createProject';
import { versionDuration } from '@shared/timeline/timeline';
import { formatTime, resolutionFor } from '@shared/project/resolution';
import { Component } from '../core/Component';
import { cx, h } from '../core/dom';
import { icon, type IconName } from '../core/icons';
import { shallowEqual } from '../core/Store';
import { PreviewEngine } from '../preview/PreviewEngine';
import { ReviewBar } from './ReviewBar';
import { BoardView } from '../board/BoardView';
import type { AppContext } from '../state/AppContext';
import { anchorOf } from './anchor';
import './Canvas.css';

/**
 * The dotted work area with the preview frame in the middle and playback controls under it.
 * The frame keeps its shape and always fits the available height (CSS container units).
 * The preview inside it plays the timeline; the empty state shows until there are clips.
 */
export class Canvas extends Component {
  private labelEl: HTMLElement | null = null;
  private timeEl: HTMLElement | null = null;
  private emptyTitle: HTMLElement | null = null;
  private emptyText: HTMLElement | null = null;
  private countEl: HTMLElement | null = null;
  private importButton: HTMLButtonElement | null = null;
  private frameEl: HTMLElement | null = null;
  private emptyEl: HTMLElement | null = null;
  private playButton: HTMLButtonElement | null = null;
  private speedButton: HTMLButtonElement | null = null;
  private muteButton: HTMLButtonElement | null = null;
  private readonly controls: HTMLButtonElement[] = [];
  private frameTab: HTMLButtonElement | null = null;
  private boardTab: HTMLButtonElement | null = null;
  private boardDot: HTMLElement | null = null;
  private boardEl: HTMLElement | null = null;
  private boardMounted = false;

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

    this.emptyEl = h(
      'div',
      { class: 'dc-frame__empty' },
      icon('upload', 26, 1.8),
      this.emptyTitle,
      this.emptyText,
      importButton,
    );
    this.frameEl = h('div', { class: 'dc-frame' }, this.emptyEl, this.fullscreenBar());
    this.playButton = h(
      'button',
      {
        class: 'dc-playback__play',
        attrs: { type: 'button', 'aria-label': 'Play (Space)', title: 'Play (Space)' },
        on: { click: () => this.ctx.playback.toggle() },
      },
      icon('play', 14),
    );
    this.controls.push(this.playButton);
    this.speedButton = h(
      'button',
      {
        class: 'dc-playback__speed',
        attrs: { type: 'button', 'aria-label': 'Playback speed', title: 'Playback speed' },
        on: { click: () => this.cycleRate() },
      },
      '1×',
    );
    this.controls.push(this.speedButton);
    this.muteButton = this.control('volume', 'Mute preview', () =>
      this.ctx.actions.setMuted(!this.ctx.store.get().editor.muted),
    );

    const tab = (label: string, board: boolean): HTMLButtonElement =>
      h(
        'button',
        {
          class: 'dc-canvas__tab',
          attrs: { type: 'button', role: 'tab', 'aria-selected': String(!board) },
          on: { click: () => this.ctx.actions.showBoard(board) },
        },
        label,
      );
    this.frameTab = tab('FRAME', false);
    this.boardTab = tab('BOARD', true);
    this.boardTab.title = 'Board (edit.md): what this video is · B';
    this.boardDot = h('span', { class: 'dc-canvas__tab-dot', attrs: { hidden: true } });
    this.boardTab.append(this.boardDot);
    this.boardEl = h('div', { class: 'dc-canvas__board', attrs: { hidden: true } });

    return h(
      'section',
      { class: 'dc-canvas', attrs: { 'aria-label': 'Preview' } },
      h(
        'div',
        { class: 'dc-canvas__row dc-label' },
        h(
          'span',
          { class: 'dc-canvas__view' },
          h(
            'span',
            { class: 'dc-canvas__tabs', attrs: { role: 'tablist', 'aria-label': 'Main view' } },
            this.frameTab,
            this.boardTab,
          ),
          this.labelEl,
        ),
        this.countEl,
      ),
      this.frameEl,
      this.boardEl,
      h(
        'div',
        { class: 'dc-canvas__row dc-playback', attrs: { role: 'group', 'aria-label': 'Playback' } },
        this.control('back', 'Back 5 seconds (←, Shift for bigger steps)', () => this.jump(-5)),
        this.playButton,
        this.control('forward', 'Forward 5 seconds', () => this.jump(5)),
        this.timeEl,
        h('div', { class: 'dc-playback__spacer' }),
        this.speedButton,
        this.muteButton,
        this.control('fullscreen', 'Full screen (F)', () => this.toggleFullscreen()),
      ),
    );
  }

  protected override onMount(): void {
    const wake = (): void => this.wake();
    this.frameEl?.addEventListener('mousemove', wake);
    document.addEventListener('fullscreenchange', wake);
    this.own(() => {
      this.frameEl?.removeEventListener('mousemove', wake);
      document.removeEventListener('fullscreenchange', wake);
    });
    this.own(
      this.ctx.store.select(
        (s) => ({ aspect: activeVersion(s.project).aspect, settings: s.project.settings }),
        ({ aspect, settings }) => {
          const { width, height } = resolutionFor(settings, aspect);
          this.el.dataset['aspect'] = aspect;
          this.labelEl?.replaceChildren(`FRAME · ${aspect} · ${width}×${height}`);
        },
        shallowEqual,
      ),
    );
    this.own(
      this.ctx.store.select(
        (s) => ({ count: s.project.media.length, end: versionDuration(activeVersion(s.project)) }),
        ({ count, end }) => this.showEmpty(count, end),
        shallowEqual,
      ),
    );
    this.own(
      this.ctx.store.select(
        (s) => ({
          t: s.editor.playheadSec,
          end: versionDuration(activeVersion(s.project)),
          playing: s.editor.playing,
          rate: s.editor.rate,
          muted: s.editor.muted,
        }),
        (v) => this.showPlayback(v),
        shallowEqual,
      ),
    );
    if (this.frameEl) this.child(new PreviewEngine(this.ctx), this.frameEl);
    this.own(
      this.ctx.store.select(
        (s) => ({ board: Boolean(s.editor.board), fresh: Boolean(s.editor.boardNew) }),
        ({ board, fresh }) => this.showView(board, fresh),
        shallowEqual,
      ),
    );
    this.child(new ReviewBar(this.ctx), this.el);
  }

  /** FRAME or BOARD: the board takes the frame's place; the board is built the first time. */
  private showView(board: boolean, fresh: boolean): void {
    this.el.classList.toggle('dc-canvas--board', board);
    this.frameTab?.setAttribute('aria-selected', String(!board));
    this.boardTab?.setAttribute('aria-selected', String(board));
    this.boardDot?.toggleAttribute('hidden', !fresh);
    this.boardEl?.toggleAttribute('hidden', !board);
    if (board && !this.boardMounted && this.boardEl) {
      this.boardMounted = true;
      this.child(new BoardView(this.ctx), this.boardEl);
    }
  }

  private showEmpty(count: number, end: number): void {
    this.emptyEl?.toggleAttribute('hidden', end > 0);
    this.emptyTitle?.replaceChildren(
      count === 0 ? 'Drop videos, images or music' : `${count} file${count === 1 ? '' : 's'} imported`,
    );
    this.emptyText?.replaceChildren(count === 0 ? '' : 'Drag a file onto the timeline, or press + in Media.');
    this.importButton?.replaceChildren(count === 0 ? 'Import media' : 'Open Media');
    this.countEl?.replaceChildren(
      end > 0
        ? `LENGTH ${formatTime(end)}`
        : count === 0
          ? 'NO CLIPS YET'
          : `${count} FILE${count === 1 ? '' : 'S'} IN MEDIA`,
    );
  }

  private showPlayback(v: { t: number; end: number; playing: boolean; rate: number; muted: boolean }): void {
    this.timeEl?.replaceChildren(
      formatTime(v.t),
      h('span', { class: 'dc-playback__total' }, ` / ${formatTime(v.end)}`),
    );
    for (const btn of this.controls) btn.disabled = v.end <= 0;
    if (this.playButton) {
      this.playButton.replaceChildren(icon(v.playing ? 'pause' : 'play', 14));
      const label = v.playing ? 'Pause (Space)' : 'Play (Space)';
      this.playButton.setAttribute('aria-label', label);
      this.playButton.title = label;
    }
    this.speedButton?.replaceChildren(`${v.rate}×`);
    if (this.fsParts) {
      const { play, seek, time, mute } = this.fsParts;
      play.replaceChildren(icon(v.playing ? 'pause' : 'play', 16));
      seek.max = String(Math.max(0.01, v.end));
      if (document.activeElement !== seek) seek.value = String(v.t);
      time.textContent = `${formatTime(v.t)} / ${formatTime(v.end)}`;
      mute.replaceChildren(icon(v.muted ? 'volumeOff' : 'volume', 16));
    }
    if (this.muteButton) {
      this.muteButton.replaceChildren(icon(v.muted ? 'volumeOff' : 'volume', 16));
      this.muteButton.setAttribute('aria-label', v.muted ? 'Unmute preview' : 'Mute preview');
      this.muteButton.setAttribute('aria-pressed', String(v.muted));
    }
  }

  /**
   * Full screen shows only the video: editing layers (selection, grab areas, guides) are hidden
   * by CSS, and this small bar (play, time, seek, mute, exit) appears while the mouse moves.
   */
  private fullscreenBar(): HTMLElement {
    const play = h(
      'button',
      {
        class: 'dc-fsbar__btn',
        attrs: { type: 'button', 'aria-label': 'Play (Space)' },
        on: { click: () => this.ctx.playback.toggle() },
      },
      icon('play', 16),
    );
    const seek = h('input', {
      class: 'dc-fsbar__seek',
      attrs: { type: 'range', min: 0, max: 1, step: 0.01, value: 0, 'aria-label': 'Position' },
      on: { input: () => this.ctx.playback.seek(Number(seek.value)) },
    });
    const time = h('span', { class: 'dc-fsbar__time' });
    const mute = h(
      'button',
      {
        class: 'dc-fsbar__btn',
        attrs: { type: 'button', 'aria-label': 'Mute' },
        on: { click: () => this.ctx.actions.setMuted(!this.ctx.store.get().editor.muted) },
      },
      icon('volume', 16),
    );
    const exit = h(
      'button',
      {
        class: 'dc-fsbar__btn',
        attrs: { type: 'button', 'aria-label': 'Exit full screen (Esc)' },
        on: { click: () => void document.exitFullscreen() },
      },
      icon('close', 16),
    );
    this.fsParts = { play, seek, time, mute };
    return h('div', { class: 'dc-fsbar' }, play, time, seek, mute, exit);
  }

  private fsParts: {
    play: HTMLButtonElement;
    seek: HTMLInputElement;
    time: HTMLElement;
    mute: HTMLButtonElement;
  } | null = null;
  private idleTimer: ReturnType<typeof setTimeout> | null = null;

  toggleFullscreen(): void {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void this.frameEl?.requestFullscreen?.();
  }

  /** In full screen the bar and cursor hide after a moment without mouse movement. */
  private wake(): void {
    const frame = this.frameEl;
    if (!frame || document.fullscreenElement !== frame) return;
    frame.classList.add('dc-frame--awake');
    if (this.idleTimer) clearTimeout(this.idleTimer);
    this.idleTimer = setTimeout(() => frame.classList.remove('dc-frame--awake'), 2200);
  }

  private jump(seconds: number): void {
    this.ctx.playback.seek(this.ctx.store.get().editor.playheadSec + seconds);
  }

  private cycleRate(): void {
    const rate = this.ctx.store.get().editor.rate;
    const next = RATES[(RATES.indexOf(rate) + 1) % RATES.length] ?? 1;
    this.ctx.actions.setRate(next);
  }

  /** First import opens the file picker; once there are files, the button opens the Media panel. */
  private onImport(button: HTMLButtonElement): void {
    this.ctx.actions.openPanel('media', anchorOf(button));
    if (this.ctx.store.get().project.media.length === 0 && this.ctx.store.get().media.available) {
      void this.ctx.media.pickAndImport().catch((error: unknown) => console.error('Import failed', error));
    }
  }

  private control(name: IconName, label: string, onClick: () => void): HTMLButtonElement {
    const btn = h(
      'button',
      {
        class: cx('dc-playback__btn', (name === 'back' || name === 'forward') && 'dc-playback__btn--strong'),
        attrs: { type: 'button', 'aria-label': label, title: label },
        on: { click: onClick },
      },
      icon(name, 16),
    );
    this.controls.push(btn);
    return btn;
  }
}

const RATES = [0.5, 1, 1.5, 2];
