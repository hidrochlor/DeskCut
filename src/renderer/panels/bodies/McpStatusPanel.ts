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

  private draw({ status, clientName }: AiState): void {
    const [title, hint] =
      status === 'connected'
        ? ['Connected', clientName ?? 'Your AI app can see this project.']
        : status === 'waiting'
          ? ['Not connected', 'Waiting for your AI app.']
          : ['Not connected', 'The AI connection is off.'];
    this.body.replaceChildren(
      h(
        'div',
        { class: 'dc-mcp__status', attrs: { role: 'status' } },
        h('span', { class: cx('dc-mcp__dot', `dc-mcp__dot--${status}`) }),
        title,
      ),
      h('span', { class: 'dc-mcp__hint' }, hint),
      h(
        'button',
        {
          class: 'dc-mcp__link',
          attrs: { type: 'button' },
          on: { click: () => openSettingsAt(this.ctx, 'ai', 'mcp') },
        },
        'Connection settings',
      ),
    );
  }
}
