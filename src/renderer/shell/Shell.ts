import { Component } from '../core/Component';
import { h } from '../core/dom';
import { PanelManager } from '../panels/PanelManager';
import type { AppContext } from '../state/AppContext';
import { BottomBar } from './BottomBar';
import { Canvas } from './Canvas';
import { Rail } from './Rail';
import { Timeline } from './Timeline';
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

  constructor(private readonly ctx: AppContext) {
    super();
  }

  protected render(): HTMLElement {
    this.work = h('main', { class: 'dc-work' });
    this.floatingHost = h('div', { class: 'dc-work__panels' });
    this.dialogHost = h('div', { class: 'dc-app__dialogs' });
    this.frame = h('div', { class: 'dc-app' });
    return this.frame;
  }

  protected override onMount(): void {
    const { ctx, frame, work, floatingHost, dialogHost } = this;
    if (!frame || !work || !floatingHost || !dialogHost) return;

    this.child(new TopBar(ctx), frame);
    this.child(new Rail(ctx), frame);
    frame.append(work, dialogHost);

    this.child(new Canvas(ctx), work);
    this.child(new Timeline(ctx), work);
    this.child(new BottomBar(ctx), work);
    work.append(floatingHost);

    this.panelManager = new PanelManager(ctx, floatingHost, dialogHost);
    this.panelManager.start();
    this.own(() => this.panelManager?.destroy());
  }
}
