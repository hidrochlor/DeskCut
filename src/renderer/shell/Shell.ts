import { Component } from '../core/Component';
import { h } from '../core/dom';
import { icon } from '../core/icons';
import { PanelManager } from '../panels/PanelManager';
import { WindowDropHandler } from '../services/WindowDropHandler';
import type { AppContext } from '../state/AppContext';
import { BottomBar } from './BottomBar';
import { Canvas } from './Canvas';
import { Rail } from './Rail';
import { StartScreen } from './StartScreen';
import { TimelineView } from '../timeline/TimelineView';
import { Toast } from './Toast';
import { TopBar } from './TopBar';
import './Shell.css';

/**
 * The whole window:
 *   ┌ top bar ──────────────────────────────┐
 *   │rail│ ╭ work area (rounded corner) ───╮ │
 *   │    │ │ canvas / timeline / bottom bar │ │
 * Floating panels live inside the work area; dialogs cover the whole window.
 */
export class Shell extends Component {
  private panelManager: PanelManager | null = null;
  private floatingHost: HTMLElement | null = null;
  private dialogHost: HTMLElement | null = null;
  private work: HTMLElement | null = null;
  private frame: HTMLElement | null = null;
  private dropOverlay: HTMLElement | null = null;

  constructor(private readonly ctx: AppContext) {
    super();
  }

  protected render(): HTMLElement {
    this.work = h('main', { class: 'dc-work' });
    this.floatingHost = h('div', { class: 'dc-work__panels' });
    this.dialogHost = h('div', { class: 'dc-app__dialogs' });
    this.dropOverlay = h(
      'div',
      { class: 'dc-drop', attrs: { hidden: true, 'aria-hidden': 'true' } },
      h('div', { class: 'dc-drop__card' }, icon('upload', 28, 1.8), h('span', {}, 'Drop to import')),
    );
    this.frame = h('div', { class: 'dc-app' });
    return this.frame;
  }

  protected override onMount(): void {
    const { ctx, frame, work, floatingHost, dialogHost } = this;
    if (!frame || !work || !floatingHost || !dialogHost) return;

    this.child(new TopBar(ctx), frame);
    this.child(new Rail(ctx), frame);
    frame.append(work);
    this.child(new StartScreen(ctx), frame);
    frame.append(dialogHost);

    this.child(new Canvas(ctx), work);
    this.child(new TimelineView(ctx), work);
    this.child(new BottomBar(ctx), work);
    work.append(floatingHost);
    this.child(new Toast(ctx), work);
    if (this.dropOverlay) work.append(this.dropOverlay);

    this.panelManager = new PanelManager(ctx, floatingHost, dialogHost);
    this.panelManager.start();
    this.own(() => this.panelManager?.destroy());

    const drop = new WindowDropHandler(
      ctx.actions,
      ctx.media,
      () => ctx.store.get().session.screen === 'start',
    );
    drop.start();
    this.own(() => drop.stop());
    this.own(
      ctx.store.select(
        (s) => s.ui.dropActive,
        (active) => this.dropOverlay?.toggleAttribute('hidden', !active),
      ),
    );
  }
}
