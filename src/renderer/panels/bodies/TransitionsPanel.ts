import { AddTransition, DEFAULT_TRANSITION_SEC, RemoveTransition } from '@shared/commands/transitionCommands';
import { BUILTIN_MOTIONS } from '@shared/motion/builtins';
import { CUT_TOLERANCE_SEC } from '@shared/motion/motionWindows';
import type { MotionSpec } from '@shared/motion/MotionSpec';
import { activeVersion } from '@shared/project/createProject';
import { clipEnd, findClip } from '@shared/timeline/timeline';
import type { Clip, Row, Version } from '@shared/types/project';
import { Component } from '../../core/Component';
import { clear, h } from '../../core/dom';
import type { AppContext } from '../../state/AppContext';
import type { AppState } from '../../state/AppState';
import './TransitionsPanel.css';
import { scrubField } from './scrubField';
import { keyframeSection } from './keyframeControls';
import { KeyPoseFields } from './KeyPoseFields';
import { RecipeList } from './RecipeList';

type Side = 'start' | 'end';

/**
 * Transitions: how the selected clip arrives (start) or leaves (end). A transition sits on a
 * cut: it moves the clip before it out and the clip after it in, sharing one length.
 * Below them, the clip's keyframes with Rotate / Blur at the playhead (pictures and text), then
 * Recipes. Motion lives in one place; the timeline shows each transition as a shaded ramp.
 */
export class TransitionsPanel extends Component {
  private body!: HTMLElement;
  private side: Side = 'start';
  private seconds = DEFAULT_TRANSITION_SEC;
  private builtFor = '';
  /** Motions an AI app made that are already used in this version, so they can be reused. */
  private customs = new Map<string, MotionSpec>();
  private sideButtons = new Map<Side, HTMLButtonElement>();
  private choiceButtons = new Map<string, HTMLButtonElement>();
  private lengthInput: HTMLInputElement | null = null;
  private lengthValue: HTMLElement | null = null;
  /** Keyframes of the selected picture or text clip, redrawn when they change. */
  private readonly keysSection = h('div');
  /** Rotate and Blur at the playhead; kept (not rebuilt) while the same clip stays selected. */
  private readonly poseSlot = h('div');
  private readonly keysBox = h('div', { class: 'dc-trn__keys' }, this.keysSection, this.poseSlot);
  private keysFor = '';
  private pose: KeyPoseFields | null = null;
  private poseFor = '';

  constructor(private readonly ctx: AppContext) {
    super();
  }

  /** Recipes stay mounted while the transition part above is rebuilt. */
  private readonly recipesSlot = h('div', { class: 'dc-trn__recipes' });

  protected render(): HTMLElement {
    this.body = h('div', { class: 'dc-trn' });
    return h('div', { class: 'dc-trn-wrap' }, this.body, this.recipesSlot);
  }

  protected override onMount(): void {
    this.child(new RecipeList(this.ctx), this.recipesSlot);
    this.own(() => this.pose?.destroy());
    this.update(this.ctx.store.get());
    let last: unknown[] = [];
    this.own(
      this.ctx.store.subscribe((state) => {
        const key = [state.project, state.editor.selectedClipIds];
        if (key.every((v, i) => v === last[i])) return;
        last = key;
        this.update(state);
      }),
    );
  }

  private selected(state: Readonly<AppState>): { clip: Clip; row: Row; version: Version } | null {
    const ids = state.editor.selectedClipIds;
    if (ids.length !== 1) return null;
    const version = activeVersion(state.project);
    const found = findClip(version, ids[0]!);
    return found ? { ...found, version } : null;
  }

  private update(state: Readonly<AppState>): void {
    const sel = this.selected(state);
    this.customs = new Map(
      (sel?.version.transitions ?? []).flatMap((t) => (t.motion ? [[t.motion.id, t.motion] as const] : [])),
    );
    const signature = sel
      ? `${sel.clip.id}|${sel.row.kind}|${sel.row.locked}|${sel.clip.text !== undefined}|${[...this.customs.keys()].join(',')}`
      : '';
    if (signature !== this.builtFor) {
      this.builtFor = signature;
      this.keysFor = '';
      this.build(sel);
    }
    if (sel && sel.row.kind === 'video' && sel.clip.text === undefined) this.refresh(sel);
    this.drawKeys(sel);
  }

  /** The Keyframes section for pictures and text (sound clips have none). */
  private drawKeys(sel: { clip: Clip; row: Row } | null): void {
    const poseSignature = sel && sel.row.kind !== 'sound' ? `${sel.clip.id}|${sel.row.locked}` : '';
    if (poseSignature !== this.poseFor) {
      this.poseFor = poseSignature;
      this.pose?.destroy();
      this.pose =
        sel && poseSignature
          ? new KeyPoseFields(this.ctx, sel.clip.id, sel.row.locked).mount(this.poseSlot)
          : null;
    }
    if (!sel || sel.row.kind === 'sound') {
      this.keysSection.replaceChildren();
      this.keysFor = '';
      return;
    }
    const keys = sel.clip.keys ?? [];
    const signature = `${sel.clip.id}|${sel.row.locked}|${keys.length}|${keys.at(-1)?.ease ?? ''}`;
    if (signature === this.keysFor) return;
    this.keysFor = signature;
    this.keysSection.replaceChildren(keyframeSection(this.ctx, sel.clip, sel.row.locked));
  }

  private note(text: string): HTMLElement {
    return h('p', { class: 'dc-trn__note' }, text);
  }

  private build(sel: { clip: Clip; row: Row } | null): void {
    clear(this.body);
    this.sideButtons.clear();
    this.choiceButtons.clear();
    this.lengthInput = this.lengthValue = null;
    if (!sel) {
      this.body.append(this.note('Click a clip in a picture row, then pick how it arrives or leaves.'));
      return;
    }
    if (sel.row.kind === 'text' || sel.clip.text !== undefined) {
      // Text has no transitions yet, but it can be keyframed.
      this.body.append(
        this.note('Transitions work on video and image clips. Text can move with keyframes:'),
        this.keysBox,
      );
      return;
    }
    if (sel.row.kind !== 'video') {
      this.body.append(
        this.note('Transitions and keyframes work on picture and text clips. Pick one on those rows.'),
      );
      return;
    }
    const locked = sel.row.locked;
    const sides = h(
      'div',
      { class: 'dc-trn__sides', attrs: { role: 'group', 'aria-label': 'Where' } },
      ...(['start', 'end'] as const).map((side) => {
        const btn = h(
          'button',
          {
            class: 'dc-trn__chip',
            attrs: { type: 'button', 'aria-pressed': 'false' },
            on: {
              click: () => {
                this.side = side;
                this.refresh(sel);
              },
            },
          },
          side === 'start' ? 'Start of clip' : 'End of clip',
        );
        this.sideButtons.set(side, btn);
        return btn;
      }),
    );
    const choose = (id: string, label: string, dashed = false): HTMLButtonElement => {
      const btn = h(
        'button',
        {
          class: dashed ? 'dc-trn__chip dc-trn__chip--dashed' : 'dc-trn__chip',
          attrs: { type: 'button', 'aria-pressed': 'false', disabled: locked },
          on: { click: () => this.choose(sel, id) },
        },
        label,
      );
      this.choiceButtons.set(id, btn);
      return btn;
    };
    this.lengthValue = h('span', { class: 'dc-trn__value' });
    this.lengthInput = h('input', {
      class: 'dc-trn__range',
      attrs: { id: 'dc-trn-length', type: 'range', min: 0.2, max: 2, step: 0.1, disabled: locked },
      on: { input: () => this.setLength(sel, Number(this.lengthInput?.value ?? this.seconds)) },
    });
    this.body.append(
      h('div', { class: 'dc-trn__section' }, h('span', { class: 'dc-trn__label' }, 'Where'), sides),
      h(
        'div',
        { class: 'dc-trn__section' },
        h('span', { class: 'dc-trn__label' }, 'Transition'),
        h(
          'div',
          { class: 'dc-trn__choices' },
          choose('', 'None', true),
          ...BUILTIN_MOTIONS.map((m) => choose(m.id, m.name)),
          ...[...this.customs.values()].map((m) => choose(m.id, `✦ ${m.name}`)),
        ),
      ),
      h(
        'div',
        { class: 'dc-trn__section' },
        scrubField(
          h('label', { class: 'dc-trn__label', attrs: { for: 'dc-trn-length' } }, 'Length', this.lengthValue),
          this.lengthInput,
        ),
      ),
      this.note(
        locked
          ? `${sel.row.name} is locked. Unlock it in Layers to edit.`
          : 'The clip before leaves and this one arrives, sharing the length. Sound is not changed.',
      ),
      this.keysBox,
    );
  }

  private edgeOf(sel: { clip: Clip }): number {
    return this.side === 'start' ? sel.clip.startSec : clipEnd(sel.clip);
  }

  private currentAt(sel: { clip: Clip; row: Row }): { type: string; durationSec: number } | null {
    const at = this.edgeOf(sel);
    const version = activeVersion(this.ctx.store.get().project);
    return (
      version.transitions.find(
        (t) => t.rowId === sel.row.id && Math.abs(t.atSec - at) <= CUT_TOLERANCE_SEC,
      ) ?? null
    );
  }

  private refresh(sel: { clip: Clip; row: Row }): void {
    const current = this.currentAt(sel);
    for (const [side, btn] of this.sideButtons) btn.setAttribute('aria-pressed', String(side === this.side));
    for (const [id, btn] of this.choiceButtons)
      btn.setAttribute('aria-pressed', String(id === (current?.type ?? '')));
    if (current) this.seconds = current.durationSec;
    if (this.lengthInput && document.activeElement !== this.lengthInput)
      this.lengthInput.value = String(this.seconds);
    this.lengthValue?.replaceChildren(`${this.seconds.toFixed(1)} s`);
  }

  private choose(sel: { clip: Clip; row: Row }, id: string): void {
    const at = this.edgeOf(sel);
    if (id === '') {
      if (this.currentAt(sel)) this.ctx.actions.execute(new RemoveTransition(sel.row.id, at));
      return;
    }
    const custom = this.customs.get(id);
    this.ctx.actions.execute(new AddTransition(sel.row.id, at, id, this.seconds, undefined, custom));
  }

  private setLength(sel: { clip: Clip; row: Row }, seconds: number): void {
    this.seconds = seconds;
    this.lengthValue?.replaceChildren(`${seconds.toFixed(1)} s`);
    const current = this.currentAt(sel);
    if (current)
      this.ctx.actions.execute(
        new AddTransition(
          sel.row.id,
          this.edgeOf(sel),
          current.type,
          seconds,
          undefined,
          this.customs.get(current.type),
        ),
        { mergeKey: `transition-length:${sel.row.id}:${this.edgeOf(sel)}` },
      );
  }
}
