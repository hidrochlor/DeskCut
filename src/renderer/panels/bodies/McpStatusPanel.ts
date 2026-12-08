import { Component } from '../../core/Component';
import { cx, h } from '../../core/dom';
import { shallowEqual } from '../../core/Store';
import type { AppContext } from '../../state/AppContext';
import type { AiState } from '../../state/AppState';
import { openSettingsAt } from './SettingsPanel';
import './McpStatusPanel.css';

export const MCP_STATUS_PANEL_ID = 'mcp-status';

/** The pop-up under the top bar's plug icon: is an AI app connected, and a way to Settings. */
export class McpStatusPanel extends Component {
  private body!: HTMLElement;

  constructor(private readonly ctx: AppContext) {
    super();
  }

  protected render(): HTMLElement {
    this.body = h('div', { class: 'dc-mcp' });
    return this.body;
  }

  protected override onMount(): void {
    this.own(
      this.ctx.store.select(
        (s) => s.ai,
        (ai) => this.draw(ai),
        shallowEqual,
      ),
    );
  }

  /** One line: the dot, the state, the app's name, and the way to Settings. */
  private draw({ status, clientName }: AiState): void {
    const connected = status === 'connected';
    this.body.replaceChildren(
      h('span', { class: cx('dc-mcp__dot', `dc-mcp__dot--${status}`) }),
      h(
        'span',
        { class: 'dc-mcp__status', attrs: { role: 'status' } },
        connected ? 'MCP connected' : 'MCP not connected',
      ),
      ...(connected && clientName ? [h('span', { class: 'dc-mcp__app' }, clientName)] : []),
      h(
        'button',
        {
          class: 'dc-mcp__link',
          attrs: { type: 'button', title: 'Connection settings' },
          on: { click: () => openSettingsAt(this.ctx, 'ai', 'mcp') },
        },
        'Settings',
      ),
    );
  }
}
