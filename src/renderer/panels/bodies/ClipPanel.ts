import {
  SetClipCrop,
  SetClipLook,
  SetClipMask,
  SetClipText,
  SetClipTransform,
  SetClipVolume,
} from '@shared/commands/clipCommands';
import { denoiseSwitch, fadeChips } from './soundControls';
import { chips, switchRow } from './styleWidgets';
import type { ClipMask } from '@shared/motion/mask';
import { SetFocus } from '@shared/versions/versions';
import type { TextKind } from '@shared/style/brandKit';
import { CommandBundle, type Command } from '@shared/commands/Command';
import { SetRowFlag } from '@shared/commands/rowCommands';
import { activeVersion } from '@shared/project/createProject';
import { formatTime } from '@shared/project/resolution';
import { frameAt } from '@shared/timeline/frameAt';
import { CORNER_TRANSFORM, pictureBox, snapPosition } from '@shared/timeline/geometry';
import { clipEnd, DEFAULT_TRANSFORM, findClip, transformOf } from '@shared/timeline/timeline';
import type { Clip, ClipLook, ClipTransform, CropEdges, MediaItem, Row } from '@shared/types/project';
import { Component } from '../../core/Component';
import { clear, cx, h } from '../../core/dom';
import { icon, type IconName } from '../../core/icons';
import type { AppContext } from '../../state/AppContext';
import type { AppState } from '../../state/AppState';
import { SAMPLE_TEXT } from '../../state/StyleOps';
import { mainVideoRow } from '../../timeline/rowColors';
import './ClipPanel.css';
import { scrubField } from './scrubField';

interface Selected {
  clip: Clip;
  row: Row;
  media: MediaItem | undefined;
}

const TEXT_KINDS: ReadonlyArray<[TextKind, string]> = [
  ['title', 'Title'],
  ['caption', 'Caption'],
  ['callout', 'Callout'],
];

const SIDE_RIGHT: ClipTransform = { x: 0.75, y: 0.5, scale: 0.5 };
const SIDE_LEFT: ClipTransform = { x: 0.25, y: 0.5, scale: 0.5 };
/** Figma-style alignment: each button moves the picture along one axis only. */
const ALIGN: ReadonlyArray<{ axis: 'x' | 'y'; at: 0 | 1 | 2; label: string; icon: IconName }> = [
  { axis: 'x', at: 0, label: 'Align left', icon: 'alignLeft' },
  { axis: 'x', at: 1, label: 'Align horizontal centre', icon: 'alignHCenter' },
  { axis: 'x', at: 2, label: 'Align right', icon: 'alignRight' },
  { axis: 'y', at: 0, label: 'Align top', icon: 'alignTop' },
  { axis: 'y', at: 1, label: 'Align vertical centre', icon: 'alignVCenter' },
  { axis: 'y', at: 2, label: 'Align bottom', icon: 'alignBottom' },
];

/** Later options, folded under "More" so the panel stays short (screen 4). */

/**
 * Settings for the selected clip (screen 4): size, snap position and layout for pictures,
 * volume for sound, and Delete. Less common options sit under "More".
 *
 * Built once per selected clip and then only updated, so a slider being dragged is never replaced.
 */
export class ClipPanel extends Component {
  private body!: HTMLElement;
  private builtFor = '';
  private sizeInput: HTMLInputElement | null = null;
  private sizeValue: HTMLElement | null = null;
  private volumeInput: HTMLInputElement | null = null;
  private volumeValue: HTMLElement | null = null;
  private meta: HTMLElement | null = null;
  private titleEl: HTMLElement | null = null;
  private cropText: HTMLElement | null = null;
  /** More → sliders, kept in step with the clip after undo / AI edits. */
  private sliders: Array<{
    input: HTMLInputElement;
    value: HTMLElement;
    read: (c: Clip) => number;
    show: (v: number) => string;
  }> = [];
  private gridButtons: HTMLButtonElement[] = [];
  private layoutButtons = new Map<string, HTMLButtonElement>();
  private textInput: HTMLTextAreaElement | null = null;
  private kindButtons = new Map<TextKind, HTMLButtonElement>();
  private textTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(private readonly ctx: AppContext) {
    super();
  }

  protected render(): HTMLElement {
    this.body = h('div', { class: 'dc-clip' });
    return this.body;
  }

  protected override onMount(): void {
    this.update(this.ctx.store.get());
    let last: unknown[] = [];
    this.own(
      this.ctx.store.subscribe((state) => {
        const key = [state.project, state.editor.selectedClipIds, state.ai.status];
        if (key.every((v, i) => v === last[i])) return;
        last = key;
        this.update(state);
      }),
    );
  }

  private selected(state: Readonly<AppState>): Selected[] {
    const version = activeVersion(state.project);
    return state.editor.selectedClipIds.flatMap((id) => {
      const found = findClip(version, id);
      if (!found) return [];
      return [{ ...found, media: state.project.media.find((m) => m.id === found.clip.mediaId) }];
    });
  }

  private update(state: Readonly<AppState>): void {
    const selected = this.selected(state);
    const one = selected.length === 1 ? selected[0]! : null;
    const signature = one
      ? [
          one.clip.id,
          one.row.id,
          one.row.locked,
          one.row.hidden,
          one.row.name,
          one.media?.info?.hasAudio,
          state.ai.status,
          Boolean(one.clip.transform?.band),
          one.clip.fadeInSec,
          one.clip.fadeOutSec,
          one.clip.denoise,
          one.clip.mask?.kind,
          one.clip.mask?.angle,
          one.clip.mask?.invert,
          one.clip.mask?.keys?.length ?? 0,
        ].join('|')
      : `many:${selected.length}`;
    if (signature !== this.builtFor) {
      // Rebuilding for the same clip (e.g. a mask setting changed) keeps open folds open.
      const sameClip = one !== null && this.builtFor.startsWith(`${one.clip.id}|`);
      const open = sameClip
        ? [...this.body.querySelectorAll('details[open] > summary')].map((s) => s.textContent)
        : [];
      const scroll = this.body.parentElement?.scrollTop ?? 0;
      this.builtFor = signature;
      clear(this.body);
      this.sizeInput = this.volumeInput = null;
      this.textInput = null;
      this.cropText = null;
      this.gridButtons = [];
      this.sliders = [];
      this.layoutButtons.clear();
      this.kindButtons.clear();
      if (one) this.build(one, state);
      else this.body.append(this.multiple(selected.length));
      for (const s of this.body.querySelectorAll('details > summary'))
        if (open.includes(s.textContent)) (s.parentElement as HTMLDetailsElement).open = true;
      if (sameClip && this.body.parentElement) this.body.parentElement.scrollTop = scroll;
    }
    if (one) this.refresh(one, state);
  }

  private multiple(count: number): HTMLElement {
    return h(
      'div',
      {},
      h(
        'div',
        { class: 'dc-clip__head' },
        h('span', { class: 'dc-clip__title' }, count === 0 ? 'No clip' : `${count} clips`),
        h(
          'div',
          { class: 'dc-clip__meta' },
          count === 0 ? 'CLICK A CLIP ON THE TIMELINE OR IN THE FRAME' : 'SELECTED TOGETHER',
        ),
      ),
      count > 0 ? this.footer(false) : null,
    );
  }

  private build(sel: Selected, state: Readonly<AppState>): void {
    const { clip, row, media } = sel;
    const picture = row.kind === 'video';
    const hasSound = row.kind === 'sound' || (media?.kind === 'video' && media.info?.hasAudio === true);
    const locked = row.locked;
    this.meta = h('div', { class: 'dc-clip__meta' });

    this.body.append(
      h(
        'div',
        { class: 'dc-clip__head' },
        (this.titleEl = h(
          'span',
          { class: 'dc-clip__title', attrs: { title: media?.path ?? '' } },
          displayName(clip, media),
        )),
        this.meta,
        locked
          ? h(
              'p',
              { class: 'dc-clip__note' },
              icon('lock', 12),
              `${row.name} is locked. Unlock it in Layers to edit.`,
            )
          : null,
      ),
    );

    if (clip.text !== undefined) {
      this.buildText(clip, locked);
      this.body.append(
        h(
          'div',
          { class: 'dc-clip__more' },
          h('span', { class: 'dc-clip__more-label' }, 'MORE'),
          h(
            'details',
            { class: 'dc-clip__more-item' },
            h('summary', {}, 'Mask'),
            this.maskBody(clip, locked),
          ),
        ),
        this.footer(state.ai.status === 'connected', 'or ask your AI “add a title at the start”', true),
      );
      return;
    }

    if (picture && clip.transform?.band) {
      this.buildStrip(clip, row, locked);
    } else if (picture) {
      this.sizeValue = h('span', { class: 'dc-clip__value' });
      this.sizeInput = h('input', {
        class: 'dc-clip__range',
        attrs: { id: 'dc-clip-size', type: 'range', min: 5, max: 100, step: 1, disabled: locked },
        on: { input: () => this.setScale(clip.id, Number(this.sizeInput?.value ?? 100) / 100) },
      });
      this.body.append(
        h(
          'div',
          { class: 'dc-clip__section' },
          scrubField(
            h('label', { class: 'dc-clip__label', attrs: { for: 'dc-clip-size' } }, 'Size', this.sizeValue),
            this.sizeInput,
          ),
        ),
      );

      const grid = h('div', { class: 'dc-clip__grid', attrs: { role: 'group', 'aria-label': 'Position' } });
      ALIGN.forEach((a) => {
        const btn = h(
          'button',
          {
            class: 'dc-clip__cell',
            attrs: {
              type: 'button',
              disabled: locked,
              'aria-label': a.label,
              title: a.label,
              'aria-pressed': 'false',
            },
            on: { click: () => this.snapTo(clip.id, a.axis, a.at) },
          },
          icon(a.icon, 16),
        );
        this.gridButtons.push(btn);
        grid.append(btn);
      });
      const layout = (id: string, label: string, onClick: () => void, dashed = false): HTMLButtonElement => {
        const btn = h(
          'button',
          {
            class: cx('dc-clip__layout', dashed && 'dc-clip__layout--dashed'),
            attrs: { type: 'button', 'aria-pressed': 'false', disabled: locked && id !== 'off' },
            on: { click: onClick },
          },
          label,
        );
        this.layoutButtons.set(id, btn);
        return btn;
      };
      this.body.append(
        h(
          'div',
          { class: 'dc-clip__section dc-clip__section--split' },
          h('div', { class: 'dc-clip__col' }, h('span', { class: 'dc-clip__label' }, 'Align'), grid),
          h(
            'div',
            { class: 'dc-clip__col dc-clip__col--grow' },
            h('span', { class: 'dc-clip__label' }, 'Layout'),
            layout('corner', 'Corner', () => this.run(new SetClipTransform(clip.id, CORNER_TRANSFORM))),
            layout('side', 'Side by side', () => this.sideBySide(clip.id)),
            layout('full', 'Full screen', () => this.run(new SetClipTransform(clip.id, DEFAULT_TRANSFORM))),
            layout(
              'off',
              row.hidden ? `Off · show ${row.name}` : `Off · hide ${row.name}`,
              () => this.run(new SetRowFlag(row.id, 'hidden', !row.hidden)),
              true,
            ),
          ),
        ),
      );
    }

    if (hasSound) {
      this.volumeValue = h('span', { class: 'dc-clip__value' });
      this.volumeInput = h('input', {
        class: 'dc-clip__range',
        attrs: { id: 'dc-clip-volume', type: 'range', min: 0, max: 100, step: 1, disabled: locked },
        on: {
          input: () =>
            this.run(
              new SetClipVolume(clip.id, Number(this.volumeInput?.value ?? 100) / 100),
              `volume:${clip.id}`,
            ),
        },
      });
    }
    const volume = this.volumeInput
      ? h(
          'div',
          { class: 'dc-clip__section dc-clip__section--plain' },
          scrubField(
            h(
              'label',
              { class: 'dc-clip__label', attrs: { for: 'dc-clip-volume' } },
              'Volume',
              this.volumeValue,
            ),
            this.volumeInput,
          ),
        )
      : null;
    // Sound clips: volume is the main control. Pictures: it sits under More → Speed & sound.
    if (!picture && volume) this.body.append(volume);

    const more = (title: string, content: HTMLElement | string = 'Arrives in a later update.'): HTMLElement =>
      h(
        'details',
        { class: 'dc-clip__more-item' },
        h('summary', {}, title),
        typeof content === 'string' ? h('div', { class: 'dc-clip__soon' }, content) : content,
      );
    const body = (...children: Array<HTMLElement | null>): HTMLElement =>
      h('div', { class: 'dc-clip__more-body' }, ...children);
    const strip = Boolean(clip.transform?.band);
    const look = (patch: ClipLook, key: string): void =>
      void this.ctx.actions.execute(new SetClipLook(clip.id, patch), { mergeKey: `${key}:${clip.id}` });
    const crop = (side: keyof CropEdges, v: number): void =>
      void this.ctx.actions.execute(new SetClipCrop(clip.id, { [side]: v }), {
        mergeKey: `crop-${side}:${clip.id}`,
      });
    const signed = (v: number): string => (v > 0 ? `+${Math.round(v * 100)}` : String(Math.round(v * 100)));
    const sound = hasSound ? [fadeChips(this.ctx, clip, locked), denoiseSwitch(this.ctx, clip, locked)] : [];
    this.body.append(
      h(
        'div',
        { class: 'dc-clip__more' },
        h('span', { class: 'dc-clip__more-label' }, 'MORE'),
        ...(picture && !strip
          ? [
              more(
                'Crop edges',
                body(
                  h('span', { class: 'dc-clip__soon' }, 'Trim each side of the picture.'),
                  ...(['left', 'right', 'top', 'bottom'] as const).map((side) =>
                    this.slider(
                      `crop-${side}`,
                      side[0]!.toUpperCase() + side.slice(1),
                      0,
                      45,
                      (c) => (c.transform?.crop?.[side] ?? 0) * 100,
                      (v) => crop(side, v / 100),
                      (v) => `${Math.round(v)}%`,
                      locked,
                    ),
                  ),
                ),
              ),
              more('Mask', this.maskBody(clip, locked)),
            ]
          : []),
        ...(picture
          ? [
              more(
                'Look — corners, shadow, see-through',
                body(
                  strip
                    ? null
                    : this.slider(
                        'radius',
                        'Rounded corners',
                        0,
                        50,
                        (c) => (c.look?.radius ?? 0) * 100,
                        (v) => look({ radius: v / 100 }, 'radius'),
                        (v) => `${Math.round(v)}%`,
                        locked,
                      ),
                  this.slider(
                    'opacity',
                    'See-through',
                    0,
                    90,
                    (c) => (1 - (c.look?.opacity ?? 1)) * 100,
                    (v) => look({ opacity: 1 - v / 100 }, 'opacity'),
                    (v) => `${Math.round(v)}%`,
                    locked,
                  ),
                  h('span', { class: 'dc-clip__soon' }, 'Shadows arrive in a later update.'),
                ),
              ),
            ]
          : []),
        more(
          picture ? 'Speed & sound' : 'Speed & fades',
          body(
            picture && volume ? volume : null,
            ...sound,
            h('div', { class: 'dc-clip__soon' }, 'Speed changes arrive in a later update.'),
          ),
        ),
        ...(picture
          ? [
              more(
                'Color fix',
                body(
                  this.slider(
                    'brightness',
                    'Brightness',
                    -50,
                    50,
                    (c) => ((c.look?.brightness ?? 1) - 1) * 100,
                    (v) => look({ brightness: 1 + v / 100 }, 'brightness'),
                    (v) => signed(v / 100),
                    locked,
                  ),
                  this.slider(
                    'contrast',
                    'Contrast',
                    -50,
                    50,
                    (c) => ((c.look?.contrast ?? 1) - 1) * 100,
                    (v) => look({ contrast: 1 + v / 100 }, 'contrast'),
                    (v) => signed(v / 100),
                    locked,
                  ),
                  this.slider(
                    'saturation',
                    'Colour',
                    -100,
                    100,
                    (c) => ((c.look?.saturation ?? 1) - 1) * 100,
                    (v) => look({ saturation: 1 + v / 100 }, 'saturation'),
                    (v) => signed(v / 100),
                    locked,
                  ),
                  this.slider(
                    'warmth',
                    'Warmth',
                    -100,
                    100,
                    (c) => (c.look?.warmth ?? 0) * 100,
                    (v) => look({ warmth: v / 100 }, 'warmth'),
                    (v) => signed(v / 100),
                    locked,
                  ),
                  h(
                    'button',
                    {
                      class: 'dc-clip__link',
                      attrs: { type: 'button', disabled: locked },
                      on: {
                        click: () =>
                          void this.ctx.actions.execute(
                            new SetClipLook(clip.id, {
                              brightness: 1,
                              contrast: 1,
                              saturation: 1,
                              warmth: 0,
                            }),
                          ),
                      },
                    },
                    'Reset colour',
                  ),
                ),
              ),
            ]
          : []),
      ),
      this.footer(state.ai.status === 'connected', undefined, true),
    );
  }

  /**
   * Mask (MORE → Mask): none, an edge (keep one side of a line) or a box, feathered, inverted,
   * and a one-click reveal. Values are read fresh when written, so dragging one keeps the others.
   */
  private maskBody(clip: Clip, locked: boolean): HTMLElement {
    const now = (): ClipMask | undefined =>
      findClip(activeVersion(this.ctx.store.get().project), clip.id)?.clip.mask;
    const set = (patch: Partial<ClipMask> | null, merge?: string): void => {
      const current = now();
      const next = patch === null || !current ? (patch as ClipMask | null) : { ...current, ...patch };
      this.run(new SetClipMask(clip.id, next), merge ? `mask-${merge}:${clip.id}` : undefined);
    };
    const mask = clip.mask;
    const animated = (ch: 'at' | 'left' | 'top' | 'width' | 'height' | 'feather'): boolean =>
      Boolean(mask?.keys?.some((k) => k[ch] !== undefined));
    const kind = chips(
      'Mask',
      [
        ['none', 'None'],
        ['edge', 'Edge'],
        ['rect', 'Box'],
      ] as const,
      mask?.kind ?? 'none',
      (k) =>
        set(
          k === 'none'
            ? null
            : k === 'edge'
              ? { kind: 'edge', angle: 180, at: 0.5, feather: 0.04 }
              : { kind: 'rect', left: 0.2, top: 0.2, width: 0.6, height: 0.6, feather: 0.04 },
        ),
      locked,
    );
    const parts: Array<HTMLElement | null> = [
      h(
        'span',
        { class: 'dc-clip__soon' },
        'Hide part of the picture. Put a copy above with a mask to tuck text behind it.',
      ),
      kind,
    ];
    if (mask?.kind === 'edge') {
      parts.push(
        h('span', { class: 'dc-clip__label' }, 'Keep'),
        chips(
          'Keep side',
          [
            ['0', 'Top'],
            ['180', 'Bottom'],
            ['270', 'Left'],
            ['90', 'Right'],
          ] as const,
          String(Math.round(mask.angle ?? 180)) as '0' | '180' | '270' | '90',
          (v) => set({ angle: Number(v) }),
          locked,
        ),
        this.slider(
          'mask-at',
          animated('at') ? 'Line (animated)' : 'Line',
          0,
          100,
          (c) => (c.mask?.at ?? 0.5) * 100,
          (v) => set({ at: v / 100 }, 'at'),
          (v) => `${Math.round(v)}%`,
          locked || animated('at'),
        ),
      );
    }
    if (mask?.kind === 'rect') {
      for (const ch of ['left', 'top', 'width', 'height'] as const)
        parts.push(
          this.slider(
            `mask-${ch}`,
            ch[0]!.toUpperCase() + ch.slice(1),
            0,
            100,
            (c) => (c.mask?.[ch] ?? (ch === 'width' || ch === 'height' ? 0.6 : 0.2)) * 100,
            (v) => set({ [ch]: v / 100 }, ch),
            (v) => `${Math.round(v)}%`,
            locked || animated(ch),
          ),
        );
    }
    if (mask) {
      parts.push(
        this.slider(
          'mask-feather',
          'Soft edge',
          0,
          30,
          (c) => (c.mask?.feather ?? 0.02) * 100,
          (v) => set({ feather: v / 100 }, 'feather'),
          (v) => `${Math.round(v)}%`,
          locked || animated('feather'),
        ),
        switchRow('Invert (keep the other part)', mask.invert === true, (on) => set({ invert: on }), locked),
      );
      const keyCount = mask.keys?.length ?? 0;
      parts.push(
        keyCount > 0
          ? h(
              'div',
              { class: 'dc-clip__kinds' },
              h('span', { class: 'dc-clip__soon' }, `Animated (${keyCount} keys)`),
              h(
                'button',
                {
                  class: 'dc-clip__layout dc-clip__layout--dashed',
                  attrs: { type: 'button', disabled: locked },
                  on: { click: () => set({ keys: undefined }) },
                },
                'Stop animating',
              ),
            )
          : mask.kind === 'edge'
            ? h(
                'button',
                {
                  class: 'dc-clip__layout',
                  attrs: {
                    type: 'button',
                    disabled: locked,
                    title: 'Reveals from the kept side',
                  },
                  on: {
                    click: () => {
                      const length = clip.outSec - clip.inSec;
                      set({
                        keys: [
                          { t: 0, at: 1 },
                          { t: Math.min(1, length / 2), at: mask.at ?? 0.5, ease: 'out' },
                        ],
                      });
                    },
                  },
                },
                'Reveal at the start (1 s)',
              )
            : null,
      );
    }
    return h('div', { class: 'dc-clip__more-body' }, ...parts);
  }

  /** Text clips: the words, the kind, and where the look comes from. */
  private buildText(clip: Clip, locked: boolean): void {
    const commit = (merge: boolean): void => {
      if (this.textTimer) clearTimeout(this.textTimer);
      this.textTimer = null;
      const value = this.textInput?.value.trim() ?? '';
      const current = findClip(activeVersion(this.ctx.store.get().project), clip.id)?.clip.text;
      if (!value || value === current) return;
      this.run(new SetClipText(clip.id, { text: value }), merge ? `text:${clip.id}` : undefined);
    };
    this.textInput = h('textarea', {
      class: 'dc-clip__textarea',
      attrs: { id: 'dc-clip-text', rows: 3, maxlength: 300, disabled: locked, spellcheck: 'true' },
      on: {
        input: () => {
          if (this.textTimer) clearTimeout(this.textTimer);
          this.textTimer = setTimeout(() => commit(true), 450);
        },
        change: () => commit(true),
        keydown: (e) => {
          e.stopPropagation(); // typing must not trigger editor shortcuts
          if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) this.textInput?.blur();
        },
      },
    });
    this.textInput.value = clip.text ?? '';
    this.own(() => this.textTimer && clearTimeout(this.textTimer));
    // A brand-new text clip: select the placeholder so typing replaces it.
    if (!locked && Object.values(SAMPLE_TEXT).includes(clip.text ?? '')) {
      const input = this.textInput;
      requestAnimationFrame(() => {
        if (input.isConnected) {
          input.focus();
          input.select();
        }
      });
    }

    const kinds = h('div', {
      class: 'dc-clip__kinds',
      attrs: { role: 'group', 'aria-label': 'Kind of text' },
    });
    for (const [kind, label] of TEXT_KINDS) {
      const btn = h(
        'button',
        {
          class: 'dc-clip__layout dc-clip__kind',
          attrs: { type: 'button', 'aria-pressed': 'false', disabled: locked },
          on: { click: () => this.run(new SetClipText(clip.id, { kind })) },
        },
        label,
      );
      this.kindButtons.set(kind, btn);
      kinds.append(btn);
    }
    this.body.append(
      h(
        'div',
        { class: 'dc-clip__section' },
        h('label', { class: 'dc-clip__label', attrs: { for: 'dc-clip-text' } }, 'Text'),
        this.textInput,
        h('span', { class: 'dc-clip__soon' }, 'Put *stars* around words to highlight them.'),
      ),
      h('div', { class: 'dc-clip__section' }, h('span', { class: 'dc-clip__label' }, 'Kind'), kinds),
      h(
        'div',
        { class: 'dc-clip__section' },
        h(
          'span',
          { class: 'dc-clip__soon' },
          "Fonts, colours and position come from this video's style. ",
          h(
            'button',
            {
              class: 'dc-clip__link',
              attrs: { type: 'button' },
              on: { click: () => this.ctx.actions.openPanel('text') },
            },
            'Change them in Text',
          ),
        ),
      ),
    );
  }

  /** One More → slider: label with value, range input; its value follows the clip. */
  private slider(
    id: string,
    label: string,
    min: number,
    max: number,
    read: (c: Clip) => number,
    write: (v: number) => void,
    show: (v: number) => string,
    disabled: boolean,
  ): HTMLElement {
    const value = h('span', { class: 'dc-clip__value' });
    const input = h('input', {
      class: 'dc-clip__range',
      attrs: { id: `dc-clip-${id}`, type: 'range', min, max, step: 1, disabled },
      on: { input: () => write(Number(input.value)) },
    });
    this.sliders.push({ input, value, read, show });
    return h(
      'div',
      { class: 'dc-clip__slider' },
      scrubField(
        h('label', { class: 'dc-clip__label', attrs: { for: `dc-clip-${id}` } }, label, value),
        input,
      ),
    );
  }

  /** A picture in a vertical layout's strip: zoom and where the crop looks. */
  private buildStrip(clip: Clip, row: Row, locked: boolean): void {
    this.sizeValue = h('span', { class: 'dc-clip__value' });
    this.sizeInput = h('input', {
      class: 'dc-clip__range',
      attrs: { id: 'dc-clip-size', type: 'range', min: 100, max: 300, step: 5, disabled: locked },
      on: { input: () => this.setScale(clip.id, Number(this.sizeInput?.value ?? 100) / 100) },
    });
    this.cropText = h('span', { class: 'dc-clip__soon' });
    this.body.append(
      h(
        'div',
        { class: 'dc-clip__section' },
        scrubField(
          h('label', { class: 'dc-clip__label', attrs: { for: 'dc-clip-size' } }, 'Zoom', this.sizeValue),
          this.sizeInput,
        ),
      ),
      h(
        'div',
        { class: 'dc-clip__section' },
        h('span', { class: 'dc-clip__label' }, 'Crop'),
        this.cropText,
        h(
          'div',
          { class: 'dc-clip__kinds' },
          h(
            'button',
            {
              class: 'dc-clip__layout',
              attrs: { type: 'button', disabled: locked },
              on: { click: () => this.run(new SetFocus(clip.id, { x: 0.5, y: 0.5, keys: null })) },
            },
            'Centre it',
          ),
          h(
            'button',
            {
              class: 'dc-clip__layout dc-clip__layout--dashed',
              attrs: { type: 'button' },
              on: { click: () => this.run(new SetRowFlag(row.id, 'hidden', !row.hidden)) },
            },
            row.hidden ? `Show ${row.name}` : `Hide ${row.name}`,
          ),
        ),
      ),
    );
  }

  private footer(
    aiConnected: boolean,
    hint = 'or ask your AI “move my camera left”',
    restack = false,
  ): HTMLElement {
    const stackButton = (direction: 'front' | 'back'): HTMLElement =>
      h(
        'button',
        {
          class: 'dc-clip__stack',
          attrs: {
            type: 'button',
            title:
              direction === 'front'
                ? 'Bring to front: one row up, same time (Ctrl+])'
                : 'Send back: one row down, same time (Ctrl+[)',
            'aria-label': direction === 'front' ? 'Bring to front' : 'Send back',
          },
          on: { click: () => this.ctx.edit.restackSelected(direction) },
        },
        icon(direction === 'front' ? 'front' : 'backward', 14),
      );
    return h(
      'div',
      { class: 'dc-clip__footer' },
      h('span', { class: 'dc-clip__hint' }, aiConnected ? hint : ''),
      restack ? h('div', { class: 'dc-clip__stacks' }, stackButton('front'), stackButton('back')) : null,
      h(
        'button',
        {
          class: 'dc-clip__delete',
          attrs: { type: 'button', title: 'Delete (Del)' },
          on: { click: () => this.ctx.edit.deleteSelection() },
        },
        icon('trash', 14),
        'Delete',
      ),
    );
  }

  private refresh(sel: Selected, state: Readonly<AppState>): void {
    const { clip, row } = sel;
    const version = activeVersion(state.project);
    const pictureRows = version.rows.filter((r) => r.kind === 'video');
    const where =
      row.kind !== 'video'
        ? null
        : row === mainVideoRow(version)
          ? 'MAIN PICTURE'
          : row === pictureRows[0]
            ? 'ON TOP'
            : null;
    this.meta?.replaceChildren(
      [row.name.toUpperCase(), where, `${formatTime(clip.startSec)}–${formatTime(clipEnd(clip))}`]
        .filter(Boolean)
        .join(' · '),
    );

    const t = transformOf(clip);
    const scale = Math.round(t.scale * 100);
    if (this.sizeInput && document.activeElement !== this.sizeInput)
      this.sizeInput.value = String(t.band ? scale : Math.min(100, scale));
    this.cropText?.replaceChildren(
      t.focus?.length
        ? 'Following the action. Drag in the frame to fix it in place.'
        : 'Fixed. Drag the picture in the frame to choose what shows.',
    );
    this.sizeValue?.replaceChildren(`${scale}%`);
    for (const sl of this.sliders) {
      const v = sl.read(clip);
      if (document.activeElement !== sl.input) sl.input.value = String(Math.round(v));
      sl.value.replaceChildren(sl.show(v));
    }
    const volume = Math.round(Math.min(1, clip.volume ?? 1) * 100);
    if (this.volumeInput && document.activeElement !== this.volumeInput)
      this.volumeInput.value = String(volume);
    this.volumeValue?.replaceChildren(`${volume}%`);
    const name = displayName(clip, sel.media);
    if (this.titleEl && this.titleEl.textContent !== name) this.titleEl.textContent = name;
    if (this.textInput && document.activeElement !== this.textInput && !this.textTimer)
      this.textInput.value = clip.text ?? '';
    for (const [kind, btn] of this.kindButtons) press(btn, (clip.textKind ?? 'title') === kind);

    const box = pictureBox(sel.media, version.aspect, t);
    this.gridButtons.forEach((btn, i) => {
      const a = ALIGN[i]!;
      const p = snapPosition(a.axis === 'x' ? a.at : a.at * 3, box);
      press(btn, near(p[a.axis], t[a.axis]));
    });
    const same = (a: ClipTransform): boolean => near(a.x, t.x) && near(a.y, t.y) && near(a.scale, t.scale);
    const pressed = row.hidden
      ? 'off'
      : same(CORNER_TRANSFORM)
        ? 'corner'
        : same(SIDE_RIGHT)
          ? 'side'
          : same(DEFAULT_TRANSFORM)
            ? 'full'
            : '';
    for (const [id, btn] of this.layoutButtons) press(btn, id === pressed);
  }

  private run(command: Command, mergeKey?: string): void {
    this.ctx.actions.execute(command, mergeKey ? { mergeKey } : {});
  }

  private current(clipId: string): { clip: Clip; media: MediaItem | undefined } | null {
    const state = this.ctx.store.get();
    const found = findClip(activeVersion(state.project), clipId);
    if (!found) return null;
    return { clip: found.clip, media: state.project.media.find((m) => m.id === found.clip.mediaId) };
  }

  private setScale(clipId: string, scale: number): void {
    const found = this.current(clipId);
    if (found)
      this.run(new SetClipTransform(clipId, { ...transformOf(found.clip), scale }), `size:${clipId}`);
  }

  private snapTo(clipId: string, axis: 'x' | 'y', at: 0 | 1 | 2): void {
    const found = this.current(clipId);
    if (!found) return;
    const t = transformOf(found.clip);
    const box = pictureBox(found.media, activeVersion(this.ctx.store.get().project).aspect, t);
    const p = snapPosition(axis === 'x' ? at : at * 3, box);
    this.run(new SetClipTransform(clipId, { ...t, [axis]: p[axis] }));
  }

  /** This clip on the right half; the picture under it (if any) on the left half. One undo step. */
  private sideBySide(clipId: string): void {
    const state = this.ctx.store.get();
    const version = activeVersion(state.project);
    const found = findClip(version, clipId);
    if (!found) return;
    const t = state.editor.playheadSec;
    const at = t >= found.clip.startSec && t < clipEnd(found.clip) ? t : found.clip.startSec;
    const layers = frameAt(version, state.project.media, at).pictures;
    const mine = layers.find((l) => l.clip.id === clipId);
    const below = mine ? layers.filter((l) => l.depth < mine.depth && !l.row.locked).pop() : undefined;
    const commands: Command[] = [new SetClipTransform(clipId, SIDE_RIGHT)];
    if (below) commands.push(new SetClipTransform(below.clip.id, SIDE_LEFT));
    this.run(commands.length === 1 ? commands[0]! : new CommandBundle('Side by side', commands));
  }
}

function displayName(clip: Clip, media: MediaItem | undefined): string {
  if (clip.text) return clip.text.replace(/\*/g, '');
  const name = media?.name ?? media?.path.split(/[\\/]/).pop();
  return name ? name.replace(/\.[^.]+$/, '') : 'Missing file';
}

function near(a: number, b: number): boolean {
  return Math.abs(a - b) < 0.005;
}

function press(btn: HTMLButtonElement, on: boolean): void {
  btn.setAttribute('aria-pressed', String(on));
}
