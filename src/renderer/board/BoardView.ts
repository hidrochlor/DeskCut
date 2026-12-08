import { checkedByDeskCut, cleanBoard, isEmptyBoard } from '@shared/board/board';
import { activeVersion } from '@shared/project/createProject';
import { formatTime } from '@shared/project/resolution';
import { versionDuration } from '@shared/timeline/timeline';
import type { BoardStepState, Project, ProjectBoard } from '@shared/types/project';
import { Component } from '../core/Component';
import { cx, h } from '../core/dom';
import { icon } from '../core/icons';
import type { AppContext } from '../state/AppContext';
import type { AppState } from '../state/AppState';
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
  private shownBoard: ProjectBoard | undefined | null = null;
  private pending = false;
  /** A mouse button is held on the board: rebuilding now would swallow the click. */
  private pointerHeld = false;
  /** A field is saving: wait until focus has moved on before rebuilding. */
  private saving = false;

  constructor(private readonly ctx: AppContext) {
    super();
  }

  protected render(): HTMLElement {
    this.body = h('div', { class: 'dc-board', attrs: { role: 'region', 'aria-label': 'Board (edit.md)' } });
    // Typing: don't rebuild under the cursor; catch up when the field is left.
    this.body.addEventListener('focusout', () => this.flushSoon());
    this.body.addEventListener('pointerdown', () => (this.pointerHeld = true));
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
    this.update(this.ctx.store.get(), true);
  }

  /** Rebuilds when the board changed. Only a text field or a half-done click holds it back. */
  private update(state: Readonly<AppState>, force = false): void {
    const board = state.project.board;
    if (!force && board === this.shownBoard) return;
    if (!force && (this.saving || this.pointerHeld || this.isTyping())) {
      this.pending = true;
      return;
    }
    this.pending = false;
    this.shownBoard = board;
    const partsOpen = this.body.querySelector('details')?.open ?? false;
    this.body.replaceChildren(...this.content(state));
    const parts = this.body.querySelector('details');
    if (parts) parts.open = partsOpen;
  }

  private isTyping(): boolean {
    const el = document.activeElement;
    return (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) && this.body.contains(el);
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
        h('div', { class: 'dc-board__col' }, this.goalCard(b), this.keepCard(b)),
        h('div', { class: 'dc-board__col' }, this.refsCard(b), this.lookCard(b)),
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
        this.input(p.name, 'Part', (v) => this.patchList('story', i, { name: v }), `story-${i}`),
        this.timeInput(p.sec, 'Length', (sec) => this.patchList('story', i, { sec })),
        this.remove(`Remove ${p.name}`, () => this.removeAt('story', i)),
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
        ...rows,
        this.add('+ Part', () => {
          this.append('story', { name: `Part ${parts.length + 1}`, sec: 30 });
          this.focusField(`story-${parts.length}`);
        }),
      ),
    );
  }

  private goalCard(b: ProjectBoard): HTMLElement {
    const goal = this.area(b.goal ?? '', 'What is this video for? One or two sentences.', (v) =>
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
    const t = b.target;
    return this.card(
      '',
      this.labelFor('GOAL'),
      goal,
      words,
      h(
        'div',
        { class: 'dc-board__row' },
        h('span', { class: 'dc-board__small' }, 'Length'),
        this.timeInput(t?.min ?? 0, 'Shortest', (min) => {
          const max = Math.max(min, this.current().target?.max ?? min);
          this.ctx.actions.editBoard({ target: { min, max } });
        }),
        h('span', { class: 'dc-board__small' }, 'to'),
        this.timeInput(t?.max ?? 0, 'Longest', (max) => {
          const min = Math.min(max, this.current().target?.min ?? max);
          this.ctx.actions.editBoard({ target: { min, max } });
        }),
      ),
    );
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

  private keepCard(b: ProjectBoard): HTMLElement {
    const keep = b.keep ?? [];
    return this.card(
      '',
      this.labelFor('MUST KEEP'),
      keep.length === 0
        ? h('p', { class: 'dc-board__small' }, 'Moments that have to stay in. Click a time to jump there.')
        : null,
      ...keep.map((m, i) =>
        h(
          'div',
          { class: 'dc-board__row' },
          h(
            'button',
            {
              class: 'dc-board__time',
              attrs: { type: 'button', title: 'Jump to this moment' },
              on: { click: () => this.ctx.playback.seek(m.at) },
            },
            formatTime(m.at),
          ),
          this.input(m.note, 'What happens here', (v) => this.patchList('keep', i, { note: v }), `keep-${i}`),
          m.by === 'you' ? h('span', { class: 'dc-board__you' }, 'You') : null,
          this.remove(`Remove the moment at ${formatTime(m.at)}`, () => this.removeAt('keep', i)),
        ),
      ),
      this.add('+ Add at the playhead', () => {
        const at = this.ctx.store.get().editor.playheadSec;
        this.append('keep', { at, note: '', by: 'you' });
        // Moments are kept in time order, so find where the new one landed.
        const index = (this.current().keep ?? []).findIndex((m) => !m.note && Math.abs(m.at - at) < 0.01);
        this.focusField(`keep-${index}`);
      }),
    );
  }

  private refsCard(b: ProjectBoard): HTMLElement {
    const refs = b.refs ?? [];
    return this.card(
      '',
      this.labelFor('REFERENCES · WHAT IT SHOULD FEEL LIKE'),
      ...refs.map((r, i) =>
        h(
          'div',
          { class: 'dc-board__row' },
          this.input(r, 'A note or a link', (v) => this.setAt('refs', i, v), `refs-${i}`),
          this.remove('Remove this reference', () => this.removeAt('refs', i)),
        ),
      ),
      this.add('+ Reference', () => {
        this.append('refs', 'New reference');
        this.focusField(`refs-${refs.length}`);
      }),
    );
  }

  private lookCard(b: ProjectBoard): HTMLElement {
    return this.card(
      '',
      this.labelFor('LOOK'),
      this.area(b.look ?? '', 'Colours, captions, cuts: “quick on the fight, slower on the build”', (v) =>
        this.ctx.actions.editBoard({ look: v }),
      ),
      this.labelFor('SOUND'),
      this.area(b.sound ?? '', 'Music feel, levels: “lo-fi, under my voice”', (v) =>
        this.ctx.actions.editBoard({ sound: v }),
      ),
    );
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
        return h(
          'div',
          { class: cx('dc-board__step', `dc-board__step--${s.state}`) },
          h('span', { class: 'dc-board__num' }, s.state === 'done' ? '✓' : String(i + 1)),
          this.input(s.title, 'Step', (v) => this.patchList('steps', i, { title: v }), `steps-${i}`),
          select,
          s.state === 'review'
            ? h(
                'button',
                {
                  class: 'dc-board__review',
                  attrs: { type: 'button', title: 'Open the AI edits waiting for you' },
                  on: { click: () => this.ctx.actions.openPanel('ai') },
                },
                'Review',
              )
            : null,
          this.remove(`Remove step ${i + 1}`, () => this.removeAt('steps', i)),
        );
      }),
      this.add('+ Step', () => {
        this.append('steps', { title: `Step ${steps.length + 1}`, state: 'later' });
        this.focusField(`steps-${steps.length}`);
      }),
    );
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
      this.area(b.notes ?? '', 'Anything else: “don’t show my desktop at 3:40”', (v) =>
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

  private input(value: string, label: string, save: (v: string) => void, field: string): HTMLInputElement {
    const input = h('input', {
      class: 'dc-board__input',
      attrs: { type: 'text', 'aria-label': label, placeholder: label, maxlength: 120 },
      dataset: { field },
      on: {
        change: (e) => this.commit(() => save((e.target as HTMLInputElement).value)),
        keydown: (e) => {
          if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
        },
      },
    });
    input.value = value;
    return input;
  }

  private area(value: string, placeholder: string, save: (v: string) => void): HTMLTextAreaElement {
    const area = h('textarea', {
      class: 'dc-board__area',
      attrs: { rows: 2, placeholder, 'aria-label': placeholder },
      on: { change: (e) => this.commit(() => save((e.target as HTMLTextAreaElement).value)) },
    });
    area.value = value;
    return area;
  }

  private timeInput(sec: number, label: string, save: (sec: number) => void): HTMLInputElement {
    const input = h('input', {
      class: 'dc-board__input dc-board__input--time',
      attrs: { type: 'text', 'aria-label': `${label} (m:ss)`, placeholder: 'm:ss', inputmode: 'numeric' },
      on: {
        change: (e) => {
          const parsed = parseTime((e.target as HTMLInputElement).value);
          if (parsed !== null) this.commit(() => save(parsed));
          else (e.target as HTMLInputElement).value = sec ? formatTime(sec) : '';
        },
      },
    });
    input.value = sec ? formatTime(sec) : '';
    return input;
  }

  private add(text: string, run: () => void): HTMLButtonElement {
    return h('button', { class: 'dc-board__add', attrs: { type: 'button' }, on: { click: run } }, text);
  }

  private remove(label: string, run: () => void): HTMLButtonElement {
    return h(
      'button',
      {
        class: 'dc-board__x',
        attrs: { type: 'button', 'aria-label': label, title: label },
        on: { click: run },
      },
      icon('close', 12),
    );
  }

  /* Edits to lists */

  private current(): ProjectBoard {
    return cleanBoard(this.ctx.store.get().project.board);
  }

  private patchList<K extends 'story' | 'keep' | 'steps'>(
    key: K,
    index: number,
    patch: Partial<NonNullable<ProjectBoard[K]>[number]>,
  ): void {
    const list = [...((this.current()[key] ?? []) as Array<NonNullable<ProjectBoard[K]>[number]>)];
    if (!list[index]) return;
    list[index] = { ...list[index], ...patch };
    this.ctx.actions.editBoard({ [key]: list } as Partial<ProjectBoard>);
  }

  private setAt(key: 'refs', index: number, value: string): void {
    const list = [...(this.current()[key] ?? [])];
    list[index] = value;
    this.ctx.actions.editBoard({ [key]: list });
  }

  private removeAt(key: 'story' | 'keep' | 'steps' | 'refs', index: number): void {
    const list = [...((this.current()[key] ?? []) as unknown[])];
    list.splice(index, 1);
    this.ctx.actions.editBoard({ [key]: list } as Partial<ProjectBoard>);
  }

  private append(key: 'story' | 'keep' | 'steps' | 'refs', item: unknown): void {
    const list = [...((this.current()[key] ?? []) as unknown[]), item];
    this.ctx.actions.editBoard({ [key]: list } as Partial<ProjectBoard>);
  }
}

/** "1:05", "65", "1:02:03" → seconds; null if it doesn't read as a time. */
export function parseTime(text: string): number | null {
  const t = text.trim();
  if (!t) return 0;
  if (!/^\d+(:\d{1,2}){0,2}(\.\d+)?$/.test(t)) return null;
  return t.split(':').reduce((acc, part) => acc * 60 + Number(part), 0);
}
