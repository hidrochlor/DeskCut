import { keyPoseAt } from '@shared/motion/keyframes';
import type { Channel } from '@shared/motion/MotionSpec';
import { activeVersion } from '@shared/project/createProject';
import { clipDuration, findClip } from '@shared/timeline/timeline';
import { Component } from '../../core/Component';
import { h } from '../../core/dom';
import type { AppContext } from '../../state/AppContext';
import { scrubField } from './scrubField';

interface Field {
  channel: Channel;
  label: string;
  min: number;
  max: number;
  /** Field steps per unit of the channel. */
  per: number;
  show: (v: number) => string;
}

const FIELDS: readonly Field[] = [
  { channel: 'rotation', label: 'Rotate', min: -180, max: 180, per: 1, show: (v) => `${Math.round(v)}°` },
  // Blur is a share of the frame height (0..0.1); shown 0..100.
  { channel: 'blur', label: 'Blur', min: 0, max: 100, per: 1000, show: (v) => String(Math.round(v * 1000)) },
];

let dragCounter = 0;

/**
 * Rotate and Blur for the selected picture or text clip, at the playhead (P9 step 4). Changing
 * one sets a keyframe there (or changes the one that is there); with a single key the clip just
 * holds that pose. Values follow the playhead; the fields are kept while dragging.
 */
export class KeyPoseFields extends Component {
  private readonly inputs = new Map<Channel, { input: HTMLInputElement; value: HTMLElement }>();
  /** One undo step per drag. */
  private mergeKey = '';

  constructor(
    private readonly ctx: AppContext,
    private readonly clipId: string,
    private readonly locked: boolean,
  ) {
    super();
  }

  protected render(): HTMLElement {
    const box = h('div', { class: 'dc-keys__pose' });
    for (const f of FIELDS) {
      const id = `dc-keys-${f.channel}`;
      const value = h('span', { class: 'dc-clip__value' });
      const input = h('input', {
        class: 'dc-clip__range',
        attrs: { id, type: 'range', min: f.min, max: f.max, step: 1, disabled: this.locked },
        on: {
          pointerdown: () => (this.mergeKey = `pose:${this.clipId}:${(dragCounter += 1)}`),
          keydown: () => (this.mergeKey = `pose:${this.clipId}:${(dragCounter += 1)}`),
          input: () => {
            const v = Number(input.value) / f.per;
            value.textContent = f.show(v);
            this.ctx.edit.setKeyChannel(f.channel, v, this.mergeKey || undefined);
          },
        },
      });
      this.inputs.set(f.channel, { input, value });
      box.append(
        scrubField(h('label', { class: 'dc-clip__label', attrs: { for: id } }, f.label, value), input),
      );
    }
    return box;
  }

  protected override onMount(): void {
    this.sync();
    this.own(
      this.ctx.store.select(
        (s) => [s.project, s.editor.playing ? -1 : s.editor.playheadSec],
        () => this.sync(),
        (a, b) => a[0] === b[0] && a[1] === b[1],
      ),
    );
  }

  /** Shows the pose at the playhead; off the clip the fields can't be used. */
  private sync(): void {
    const state = this.ctx.store.get();
    const found = findClip(activeVersion(state.project), this.clipId);
    if (!found) return;
    const t = state.editor.playheadSec - found.clip.startSec;
    const inside = t >= -1e-6 && t <= clipDuration(found.clip) + 1e-6;
    const pose = keyPoseAt(found.clip.keys, Math.min(Math.max(t, 0), clipDuration(found.clip)));
    for (const f of FIELDS) {
      const entry = this.inputs.get(f.channel);
      if (!entry) continue;
      entry.input.disabled = this.locked || !inside;
      entry.input.title = inside ? 'Sets a keyframe at the playhead' : 'Move the playhead onto the clip';
      if (document.activeElement !== entry.input)
        entry.input.value = String(Math.round(pose[f.channel] * f.per));
      entry.value.textContent = f.show(pose[f.channel]);
    }
  }
}
