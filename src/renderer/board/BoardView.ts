import { checkedByDeskCut, cleanBoard, isEmptyBoard } from '@shared/board/board';
import { activeVersion } from '@shared/project/createProject';
import { formatTime } from '@shared/project/resolution';
import { versionDuration } from '@shared/timeline/timeline';
import type { BoardStepState, Project, ProjectBoard } from '@shared/types/project';
import { Component } from '../core/Component';
import { shallowEqual } from '../core/Store';
import { cx, h } from '../core/dom';
import { icon } from '../core/icons';
import type { AppContext } from '../state/AppContext';
import type { AppState } from '../state/AppState';
import { BoardFields } from './BoardFields';
import { LookCard } from './LookCard';
import { MomentThumbnails } from './MomentThumbnails';
import { MomentsCard } from './MomentsCard';
import { ReferencesCard } from './ReferencesCard';
import './BoardView.css';

const STATE_NAMES: Record<BoardStepState, string> = {
  next: 'Next',
  later: 'Later',
  review: 'Waiting for review',
  done: 'Done',
};

const PART_TONES = ['#4a3a80', '#2e3a5c', '#22404f', '#4a3b26', '#33333b', '#3b3355'];

const ASK_AI = 'Look at my footage and fill in the DeskCut board: goal, story, moments to keep and steps.';

/**
 * The board (P10, design v3 screen B): what this video is, as cards you edit in place. It shows in
 * the canvas instead of the preview frame (FRAME / BOARD switch, the Board button, B). Every
 * change is saved with the project and written out as edit.md for your AI. "Checked by DeskCut"
 * comes from DeskCut's own log and can't be typed into.
 */
export class BoardView extends Component {
  private body!: HTMLElement;
  /** What the board was last built from. */
  private shown: Record<string, unknown> = {};
  /** The length fields are open under the goal. */
  private lengthOpen = false;
  private readonly fields = new BoardFields((save) => this.commit(save));
  private readonly thumbs: MomentThumbnails;
  private readonly moments: MomentsCard;
  private readonly references: ReferencesCard;
  private readonly look: LookCard;
  private pending = false;
  /** A mouse button is held on the board: rebuilding now would swallow the click. */
  private pointerHeld = false;
  /** A field is saving: wait until focus has moved on before rebuilding. */
  private saving = false;
  /** Something was typed and not saved yet: rebuilding would lose it. */
  private dirty = false;

  constructor(private readonly ctx: AppContext) {
    super();
    this.thumbs = new MomentThumbnails(ctx);
    this.moments = new MomentsCard(ctx, this.fields, this.thumbs, (field) => this.focusField(field));
    this.references = new ReferencesCard(ctx, this.fields);
    this.look = new LookCard(ctx, this.fields);
  }

  protected render(): HTMLElement {
    this.body = h('div', { class: 'dc-board', attrs: { role: 'region', 'aria-label': 'Board (edit.md)' } });
    // Typing: don't rebuild under the cursor; catch up when the field is left.
    this.body.addEventListener('focusout', () => this.flushSoon());
    this.body.addEventListener('pointerdown', () => (this.pointerHeld = true));
    this.body.addEventListener('input', () => (this.dirty = true));
    return this.body;
  }

  protected override onMount(): void {
    this.own(this.ctx.store.subscribe((state) => this.update(state)));
    const release = (): void => {
      if (!this.pointerHeld) return;
      this.pointerHeld = false;
      this.flushSoon();
    };
    this.listen(window, 'pointerup', release);
    this.listen(window, 'pointercancel', release);
    // Released outside the window (or the window lost focus mid-click): don't stay stuck.
    this.listen(window, 'blur', release);
    // The "Edit parts" dropdown closes on a click anywhere else.
    this.listen(window, 'pointerdown', (e) => {
      const menu = this.body.querySelector('details');
      if (menu?.open && !menu.contains(e.target as Node)) menu.open = false;
    });
    this.own(() => this.thumbs.destroy());
    this.update(this.ctx.store.get(), true);
  }

  /** Rebuilds when the board changed. Only a text field or a half-done click holds it back. */
  private update(state: Readonly<AppState>, force = false): void {
    // Pictures come from the timeline and colours from the style, so those count as changes too.
    const sources = {
      board: state.project.board,
      style: state.project.style,
      settings: state.settings,
      media: state.project.media,
      version: activeVersion(state.project),
    };
    if (!force && shallowEqual(sources, this.shown)) return;
    if (!force && (this.saving || this.pointerHeld || this.isTyping())) {
      this.pending = true;
      return;
    }
    this.pending = false;
    this.shown = sources;
    const partsOpen = this.body.querySelector('details')?.open ?? false;
    const focus = this.focusedKey();
    this.body.replaceChildren(...this.content(state));
    const parts = this.body.querySelector('details');
    if (parts) parts.open = partsOpen;
    // A cursor that was resting in a field (nothing typed) stays in the same field.
    if (focus) this.body.querySelector<HTMLElement>(focus)?.focus({ preventScroll: true });
  }

  /** A selector for the focused board field, to put the cursor back after a rebuild. */
  private focusedKey(): string | null {
    const el = document.activeElement;
    if (!(el instanceof HTMLElement) || !this.body.contains(el)) return null;
    const field = el.dataset['field'];
    if (field) return `[data-field="${field}"]`;
    const label = el.getAttribute('aria-label');
    return label ? `[aria-label="${CSS.escape(label)}"]` : null;
  }

  /** Typing something not saved yet: the only time a change from your AI waits. */
  private isTyping(): boolean {
    const el = document.activeElement;
    const inField =
      (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) && this.body.contains(el);
    if (!inField) this.dirty = false;
    return inField && this.dirty;
  }

  /** After the current event is over (focus moved, click delivered), shows what's waiting. */
  private flushSoon(): void {
    setTimeout(() => {
      if (!this.isMounted || !this.pending || this.pointerHeld || this.isTyping()) return;
      this.update(this.ctx.store.get(), true);
    });
  }

  /** A save from a field's change event, which fires before focus reaches the next control. */
  private commit(save: () => void): void {
    this.dirty = false;
    this.saving = true;
    save();
    this.saving = false;
    this.flushSoon();
  }

  private content(state: Readonly<AppState>): HTMLElement[] {
    const project = state.project;
    const b = cleanBoard(project.board);
    const empty = isEmptyBoard(b);
    const length = versionDuration(activeVersion(project));
    return [
      this.head(b, state),
      empty ? this.emptyHint() : null,
      this.storyCard(b, length),
      h(
        'div',
        { class: 'dc-board__grid' },
        h('div', { class: 'dc-board__col' }, this.goalCard(b, project), this.moments.build(b)),
        h('div', { class: 'dc-board__col' }, this.references.build(b), this.look.build(b, state)),
        h('div', { class: 'dc-board__col' }, this.stepsCard(b), this.checkedCard(project), this.notesCard(b)),
      ),
    ].filter((x): x is HTMLElement => Boolean(x));
  }

  /* Parts */

  private head(b: ProjectBoard, state: Readonly<AppState>): HTMLElement {
    const when = b.updatedAt ? new Date(b.updatedAt) : null;
    const saved = when
      ? `SAVED ${String(when.getHours()).padStart(2, '0')}:${String(when.getMinutes()).padStart(2, '0')} · ${b.updatedBy === 'ai' ? 'BY YOUR AI' : 'BY YOU'}`
      : 'NOT FILLED IN YET';
    return h(
      'div',
      { class: 'dc-board__head' },
      h('span', { class: 'dc-board__label' }, 'WHAT THIS VIDEO IS · YOUR AI READS IT BEFORE EVERY STEP'),
      h('div', { class: 'dc-board__spacer' }),
      state.editor.boardBefore !== undefined
        ? h(
            'button',
            {
              class: 'dc-board__ghost',
              attrs: { type: 'button', title: 'Put the board back to how it was before your AI changed it' },
              on: { click: () => this.ctx.actions.undoAiBoard() },
            },
            icon('undo', 12),
            'Undo AI change',
          )
        : null,
      h('span', { class: 'dc-board__label' }, `EDIT.MD · ${saved}`),
    );
  }

  private emptyHint(): HTMLElement {
    const copy = h('span', {}, 'Copy');
    return h(
      'div',
      { class: 'dc-board__empty' },
      h('span', {}, 'Empty. Fill in what you can, or ask your AI: ', h('em', {}, `“${ASK_AI}”`)),
      h(
        'button',
        {
          class: 'dc-board__ghost',
          attrs: { type: 'button', title: 'Copy, then paste it into your AI app' },
          on: {
            click: () => {
              void navigator.clipboard?.writeText(ASK_AI).then(() => copy.replaceChildren('Copied'));
            },
          },
        },
        icon('copy', 12),
        copy,
      ),
    );
  }

  private storyCard(b: ProjectBoard, length: number): HTMLElement {
    const parts = b.story ?? [];
    const total = parts.reduce((s, p) => s + p.sec, 0);
    let status = '';
    if (b.target && length > 0) {
      if (length < b.target.min)
        status = `NOW ${formatTime(length)} · ${formatTime(b.target.min - length)} SHORT`;
      else if (length > b.target.max)
        status = `NOW ${formatTime(length)} · ${formatTime(length - b.target.max)} LONG`;
      else status = `NOW ${formatTime(length)} · ON TARGET`;
    } else if (length > 0) status = `NOW ${formatTime(length)}`;
    const target = b.target
      ? `TARGET ${formatTime(b.target.min)}–${formatTime(b.target.max)}`
      : total > 0
        ? `PARTS ADD UP TO ${formatTime(total)}`
        : 'NO TARGET YET';
    const strip = h(
      'div',
      { class: 'dc-board__strip' },
      ...parts.map((p, i) =>
        h(
          'span',
          {
            class: 'dc-board__part',
            style: { flex: `${Math.max(p.sec, 1)} 1 0`, background: PART_TONES[i % PART_TONES.length]! },
            attrs: { title: `${p.name}${p.sec ? ` · ${formatTime(p.sec)}` : ''}` },
          },
          h('span', { class: 'dc-board__part-name' }, p.name),
          h('span', { class: 'dc-board__part-len' }, p.sec ? formatTime(p.sec) : '—'),
        ),
      ),
    );
    const rows = parts.map((p, i) =>
      h(
        'div',
        { class: 'dc-board__row' },
        this.fields.input(p.name, 'Part', (v) => this.patchList('story', i, { name: v }), `story-${i}`),
        this.fields.time(p.sec, 'Length', (sec) => this.patchList('story', i, { sec })),
        this.fields.remove(`Remove ${p.name}`, () => this.removeAt('story', i)),
      ),
    );
    return this.card(
      'dc-board__card--story',
      h(
        'div',
        { class: 'dc-board__card-head' },
        h('span', { class: 'dc-board__label' }, `STORY · ${target}`),
        h('div', { class: 'dc-board__spacer' }),
        status
          ? h(
              'span',
              {
                class: cx(
                  'dc-board__label',
                  status.includes('ON TARGET') ? 'dc-board__ok' : 'dc-board__warn',
                ),
              },
              status,
            )
          : null,
      ),
      parts.length ? strip : null,
      h(
        'details',
        { class: 'dc-board__edit' },
        h('summary', {}, 'Edit parts'),
        h(
          'div',
          { class: 'dc-board__menu' },
          ...rows,
          this.fields.add('+ Part', () => {
            this.append('story', { name: `Part ${parts.length + 1}`, sec: 30 });
            this.focusField(`story-${parts.length}`);
          }),
        ),
      ),
    );
  }

  private goalCard(b: ProjectBoard, project: Project): HTMLElement {
    const goal = this.fields.area(b.goal ?? '', 'What is this video for? One or two sentences.', (v) =>
      this.ctx.actions.editBoard({ goal: v }),
    );
    goal.classList.add('dc-board__goal');
    const words = h(
      'div',
      { class: 'dc-board__chips' },
      ...(b.words ?? []).map((w) =>
        h(
          'span',
          { class: 'dc-board__chip' },
          w,
          h(
            'button',
            {
              class: 'dc-board__chip-x',
              attrs: { type: 'button', 'aria-label': `Remove ${w}` },
              on: {
                click: () =>
                  this.ctx.actions.editBoard({ words: (this.current().words ?? []).filter((x) => x !== w) }),
              },
            },
            '×',
          ),
        ),
      ),
      this.wordInput(),
    );
    return this.card('', this.labelFor('GOAL'), goal, words, ...this.shape(b, project));
  }

  /** "16:9 · 8–9 MIN" and any Shorts; the first opens the length fields. */
  private shape(b: ProjectBoard, project: Project): HTMLElement[] {
    const version = activeVersion(project);
    const t = b.target;
    const chips = h(
      'div',
      { class: 'dc-board__chips' },
      h(
        'button',
        {
          class: 'dc-board__meta',
          attrs: {
            type: 'button',
            title: 'Set how long it should be',
            'aria-expanded': String(this.lengthOpen),
          },
          on: {
            click: () => {
              this.lengthOpen = !this.lengthOpen;
              this.update(this.ctx.store.get(), true);
            },
          },
        },
        `${version.aspect} · ${t ? lengthRange(t.min, t.max) : 'SET A LENGTH'}`,
      ),
      ...project.versions
        .filter((v) => v.aspect === '9:16' && v.id !== version.id)
        .map((v) => h('span', { class: 'dc-board__meta' }, `SHORT · ${Math.round(versionDuration(v))} S`)),
    );
    if (!this.lengthOpen) return [chips];
    const fields = h(
      'div',
      { class: 'dc-board__row' },
      h('span', { class: 'dc-board__small' }, 'Length'),
      this.fields.time(t?.min ?? 0, 'Shortest', (min) => {
        const max = Math.max(min, this.current().target?.max ?? min);
        this.ctx.actions.editBoard({ target: { min, max } });
      }),
      h('span', { class: 'dc-board__small' }, 'to'),
      this.fields.time(t?.max ?? 0, 'Longest', (max) => {
        const min = Math.min(max, this.current().target?.min ?? max);
        this.ctx.actions.editBoard({ target: { min, max } });
      }),
    );
    return [chips, fields];
  }

  /** Enter adds the word and keeps the cursor here for the next one; leaving the field adds it too. */
  private wordInput(): HTMLInputElement {
    const add = (input: HTMLInputElement): boolean => {
      const word = input.value.trim();
      input.value = '';
      if (word) this.ctx.actions.editBoard({ words: [...(this.current().words ?? []), word] });
      return Boolean(word);
    };
    return h('input', {
      class: 'dc-board__chip-add',
      attrs: { type: 'text', placeholder: '+ mood word', 'aria-label': 'Add a mood word', maxlength: 40 },
      on: {
        change: (e) => this.commit(() => add(e.target as HTMLInputElement)),
        keydown: (e) => {
          if (e.key !== 'Enter') return;
          e.preventDefault();
          if (!add(e.target as HTMLInputElement)) return;
          this.update(this.ctx.store.get(), true);
          this.body.querySelector<HTMLInputElement>('.dc-board__chip-add')?.focus();
        },
      },
    });
  }

  private stepsCard(b: ProjectBoard): HTMLElement {
    const steps = b.steps ?? [];
    return this.card(
      '',
      this.labelFor('STEPS'),
      steps.length === 0
        ? h('p', { class: 'dc-board__small' }, 'The plan, one step per set of edits. Your AI fills these in.')
        : null,
      ...steps.map((s, i) => {
        const select = h(
          'select',
          {
            class: 'dc-board__state',
            attrs: { 'aria-label': `State of step ${i + 1}` },
            on: {
              change: (e) =>
                this.patchList('steps', i, {
                  state: (e.target as HTMLSelectElement).value as BoardStepState,
                }),
            },
          },
          ...(Object.keys(STATE_NAMES) as BoardStepState[]).map((k) =>
            h('option', { attrs: { value: k, selected: k === s.state } }, STATE_NAMES[k]),
          ),
        );
        const action = (label: string, title: string, run: () => void, quiet = false): HTMLElement =>
          h(
            'button',
            {
              class: cx('dc-board__review', quiet && 'dc-board__review--quiet'),
              attrs: { type: 'button', title },
              on: { click: run },
            },
            label,
          );
        return h(
          'div',
          { class: cx('dc-board__step', `dc-board__step--${s.state}`) },
          h('span', { class: 'dc-board__num' }, s.state === 'done' ? '✓' : String(i + 1)),
          h(
            'div',
            { class: 'dc-board__step-text' },
            this.fields.input(s.title, 'Step', (v) => this.patchList('steps', i, { title: v }), `steps-${i}`),
            select,
          ),
          s.state === 'review'
            ? action('Review', 'Open the AI edits waiting for you', () => this.ctx.actions.openPanel('ai'))
            : null,
          s.state === 'next'
            ? action('Start', 'Ask your AI to do this step', () => void this.start(i + 1, s.title), true)
            : null,
          this.fields.remove(`Remove step ${i + 1}`, () => this.removeAt('steps', i)),
        );
      }),
      this.fields.add('+ Step', () => {
        this.append('steps', { title: `Step ${steps.length + 1}`, state: 'later' });
        this.focusField(`steps-${steps.length}`);
      }),
    );
  }

  /** Sends the step to the in-app chat, or copies it for an AI app when there is no key. */
  private async start(num: number, title: string): Promise<void> {
    const request = `Do step ${num} on the DeskCut board: ${title}`;
    if (this.ctx.chat.available) await this.ctx.chat.loadKey();
    if (this.ctx.store.get().chat.key?.saved) {
      this.ctx.actions.openPanel('ai');
      this.ctx.chat.send(request);
      return;
    }
    try {
      await navigator.clipboard.writeText(request);
      this.ctx.actions.notify('Copied. Paste it into your AI app.');
    } catch {
      this.ctx.actions.notify(`Ask your AI: ${request}`);
    }
  }

  private checkedCard(project: Project): HTMLElement {
    const items = checkedByDeskCut(project);
    return this.card(
      'dc-board__card--checked',
      h('span', { class: 'dc-board__label dc-board__locked' }, icon('lock', 11), 'CHECKED BY DESKCUT'),
      items.length === 0
        ? h(
            'p',
            { class: 'dc-board__small' },
            "Nothing so far. When your AI asks for something DeskCut can't do yet, it shows here.",
          )
        : null,
      ...items.map((c) =>
        h(
          'div',
          { class: 'dc-board__checked' },
          h('span', { class: 'dc-board__asked' }, c.asked),
          h('span', {}, c.instead ? `→ ${c.instead}` : '→ not available yet'),
        ),
      ),
    );
  }

  private notesCard(b: ProjectBoard): HTMLElement {
    return this.card(
      '',
      this.labelFor('NOTES'),
      this.fields.area(b.notes ?? '', 'Anything else: “don’t show my desktop at 3:40”', (v) =>
        this.ctx.actions.editBoard({ notes: v }),
      ),
    );
  }

  /* Small builders */

  private card(extra: string, ...children: Array<HTMLElement | null>): HTMLElement {
    return h('section', { class: cx('dc-board__card', extra) }, ...children);
  }

  private labelFor(text: string): HTMLElement {
    return h('span', { class: 'dc-board__label' }, text);
  }

  /** Puts the cursor in a new row, its placeholder text selected, ready to type over. */
  private focusField(field: string): void {
    const input = this.body.querySelector<HTMLInputElement>(`[data-field="${field}"]`);
    input?.focus();
    input?.select();
  }

  /* Edits to lists */

  private current(): ProjectBoard {
    return cleanBoard(this.ctx.store.get().project.board);
  }

  private patchList<K extends 'story' | 'steps'>(
    key: K,
    index: number,
    patch: Partial<NonNullable<ProjectBoard[K]>[number]>,
  ): void {
    const list = [...((this.current()[key] ?? []) as Array<NonNullable<ProjectBoard[K]>[number]>)];
    if (!list[index]) return;
    list[index] = { ...list[index], ...patch };
    this.ctx.actions.editBoard({ [key]: list } as Partial<ProjectBoard>);
  }

  private removeAt(key: 'story' | 'steps', index: number): void {
    const list = [...((this.current()[key] ?? []) as unknown[])];
    list.splice(index, 1);
    this.ctx.actions.editBoard({ [key]: list } as Partial<ProjectBoard>);
  }

  private append(key: 'story' | 'steps', item: unknown): void {
    const list = [...((this.current()[key] ?? []) as unknown[]), item];
    this.ctx.actions.editBoard({ [key]: list } as Partial<ProjectBoard>);
  }
}

/** "8–9 MIN", "45–60 S". */
function lengthRange(min: number, max: number): string {
  const inMinutes = min >= 60;
  const [a, b] = [min, max].map((sec) => Math.round(inMinutes ? sec / 60 : sec));
  return `${a === b ? a : `${a}–${b}`} ${inMinutes ? 'MIN' : 'S'}`;
}
