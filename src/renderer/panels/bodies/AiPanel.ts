import { activeVersion } from '@shared/project/createProject';
import { formatTime } from '@shared/project/resolution';
import { versionDuration } from '@shared/timeline/timeline';
import { Component } from '../../core/Component';
import { clear, cx, h } from '../../core/dom';
import { icon } from '../../core/icons';
import { shallowEqual } from '../../core/Store';
import type { AppContext } from '../../state/AppContext';
import type { AppState } from '../../state/AppState';
import { KIT_PANEL_ID } from '../../state/StyleOps';
import './AiPanel.css';

/** Things the AI can answer today (it can read, not edit yet). */
const PROMPTS = [
  'What’s in my project?',
  'Where are the quiet or slow parts?',
  'Look at the first minute and tell me what happens',
  'Ask me about my videos and draft my brand kit',
];

/**
 * The ✦ panel (screen 9): what the AI sees of this project, what it has done, and prompts to try.
 * Opening it clears the dot on the ✦ icon.
 */
export class AiPanel extends Component {
  private body!: HTMLElement;
  private copied: string | null = null;

  constructor(private readonly ctx: AppContext) {
    super();
  }

  protected render(): HTMLElement {
    this.body = h('div', { class: 'dc-ai' });
    return this.body;
  }

  protected override onMount(): void {
    this.own(
      this.ctx.store.select(
        (s) => ({ ai: s.ai, project: s.project, folder: s.session.folder }),
        () => this.draw(this.ctx.store.get()),
        shallowEqual,
      ),
    );
  }

  private draw(state: Readonly<AppState>): void {
    clear(this.body);
    const { project, ai } = state;
    const version = activeVersion(project);
    const videoRows = version.rows.filter((r) => r.kind === 'video' && r.clips.length > 0).length;
    const videoClips = version.rows.filter((r) => r.kind === 'video').reduce((n, r) => n + r.clips.length, 0);
    const soundClips = version.rows.filter((r) => r.kind === 'sound').reduce((n, r) => n + r.clips.length, 0);
    const folderName = state.session.folder?.split(/[\\/]/).pop() ?? 'not saved';

    this.body.append(
      h(
        'div',
        {},
        h('div', { class: 'dc-ai__title' }, project.name),
        h('div', { class: 'dc-ai__sub' }, folderName.toUpperCase()),
      ),
      this.connection(state),
      h(
        'div',
        { class: 'dc-ai__group' },
        h('span', { class: 'dc-ai__label' }, 'WHAT YOUR AI SEES'),
        h(
          'div',
          { class: 'dc-ai__stats' },
          stat(formatTime(versionDuration(version)), 'timeline length'),
          stat(
            String(videoClips),
            `video clip${videoClips === 1 ? '' : 's'} on ${videoRows} row${videoRows === 1 ? '' : 's'}`,
          ),
          stat(String(soundClips), `sound clip${soundClips === 1 ? '' : 's'}`),
          stat(String(project.media.length), 'files imported'),
        ),
      ),
      h(
        'div',
        { class: 'dc-ai__group' },
        h('span', { class: 'dc-ai__label' }, 'ACTIVITY'),
        ...(ai.activity.length === 0
          ? [h('p', { class: 'dc-ai__empty' }, 'Nothing yet. Ask your AI something about this project.')]
          : ai.activity
              .slice(-12)
              .map((a) =>
                h(
                  'div',
                  { class: 'dc-ai__line' },
                  h('span', { class: 'dc-ai__time' }, a.at),
                  h('span', {}, a.text),
                ),
              )),
        this.reviewButton(state),
        ai.kitDraft
          ? h(
              'button',
              {
                class: 'dc-ai__review',
                attrs: { type: 'button' },
                on: { click: () => this.ctx.actions.openPanel(KIT_PANEL_ID) },
              },
              'See the brand kit your AI drafted →',
            )
          : null,
      ),
      h(
        'div',
        { class: 'dc-ai__group' },
        h('span', { class: 'dc-ai__label' }, 'TRY ASKING YOUR AI'),
        ...PROMPTS.map((p) =>
          h(
            'div',
            { class: 'dc-ai__prompt' },
            h('span', { class: 'dc-ai__prompt-text' }, p),
            h(
              'button',
              {
                class: 'dc-ai__copy',
                attrs: {
                  type: 'button',
                  'aria-label': 'Copy prompt',
                  title: this.copied === p ? 'Copied' : 'Copy',
                },
                on: { click: () => void this.copy(p) },
              },
              icon(this.copied === p ? 'download' : 'copy', 14),
            ),
          ),
        ),
      ),
    );
  }

  /** "Review 4 proposed edits →" while a proposal waits. */
  private reviewButton(state: Readonly<AppState>): HTMLElement | null {
    const pending = this.ctx.review.pending(state);
    if (!pending) return null;
    const n = pending.changes.length;
    return h(
      'button',
      {
        class: 'dc-ai__review',
        attrs: { type: 'button' },
        on: { click: () => this.ctx.review.open(pending.id) },
      },
      `Review ${n} proposed edit${n === 1 ? '' : 's'} →`,
    );
  }

  private connection(state: Readonly<AppState>): HTMLElement {
    const { status, clientName } = state.ai;
    const text =
      status === 'connected'
        ? `Connected${clientName ? ` · ${clientName}` : ''}`
        : status === 'waiting'
          ? 'No AI app connected right now'
          : 'AI connection is off';
    return h(
      'div',
      { class: 'dc-ai__status' },
      h('span', { class: cx('dc-ai__dot', `dc-ai__dot--${status}`) }),
      h('span', { class: 'dc-ai__status-text' }, text),
      status === 'connected'
        ? null
        : h(
            'button',
            {
              class: 'dc-ai__setup',
              attrs: { type: 'button' },
              on: { click: () => this.ctx.actions.openPanel('connect') },
            },
            'Set up',
          ),
    );
  }

  private async copy(text: string): Promise<void> {
    try {
      await navigator.clipboard.writeText(text);
      this.copied = text;
    } catch {
      this.copied = null;
    }
    this.draw(this.ctx.store.get());
  }
}

function stat(value: string, label: string): HTMLElement {
  return h(
    'div',
    { class: 'dc-ai__stat' },
    h('div', { class: 'dc-ai__stat-value' }, value),
    h('div', { class: 'dc-ai__stat-label' }, label),
  );
}
