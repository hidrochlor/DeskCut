import { Component } from '../core/Component';
import { h } from '../core/dom';
import { icon } from '../core/icons';
import { PanelManager } from '../panels/PanelManager';
import { WindowDropHandler } from '../services/WindowDropHandler';
import type { AppContext } from '../state/AppContext';
import { Rail } from './Rail';
import { StartScreen } from './StartScreen';
import { TopBar } from './TopBar';
import { Workspace } from './Workspace';
import './Shell.css';

/**
 * The whole window, as separate panels with a thin gap between them:
 *   ┌ top bar ───────────────────────────────────┐
 *   ┌rail┐ ┌dock┐ ┌ canvas ───────────┐ ┌dock┐
 *   │    │ │    │ ├ timeline ─────────┤ │    │
 * Floating panels live over the canvas and timeline; dialogs cover the whole window.
 */
export class Shell extends Component {
  private panelManager: PanelManager | null = null;
  private dialogHost: HTMLElement | null = null;
  private frame: HTMLElement | null = null;
  private dropOverlay: HTMLElement | null = null;

  constructor(private readonly ctx: AppContext) {
    super();
  }

  protected render(): HTMLElement {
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
    const { ctx, frame, dialogHost } = this;
    if (!frame || !dialogHost) return;

    this.child(new TopBar(ctx), frame);
    this.child(new Rail(ctx), frame);
    const workspace = new Workspace(ctx);
    this.panelManager = new PanelManager(ctx, { ...workspace.hosts, dialog: dialogHost });
    this.child(workspace, frame);
    this.child(new StartScreen(ctx), frame);
    frame.append(dialogHost);
    if (this.dropOverlay) workspace.el.append(this.dropOverlay);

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
