import { EASES, type Ease } from '@shared/motion/MotionSpec';
import type { Clip } from '@shared/types/project';
import { h } from '../../core/dom';
import type { AppContext } from '../../state/AppContext';
import './keyframeControls.css';

const EASE_LABELS: Record<Ease, string> = {
  inOut: 'Smooth',
  linear: 'Steady',
  out: 'Slow down',
  in: 'Speed up',
  outBack: 'Overshoot',
  inBack: 'Wind up',
};

/**
 * Keyframes section of the Transitions panel (pictures and text): how many there are, how the
 * moves between them ease, and clearing them. Adding and shaping keys happens on the timeline
 * (K or the ◆+ tool), by dragging on the frame, and with Rotate / Blur (KeyPoseFields).
 */
export function keyframeSection(ctx: AppContext, clip: Clip, locked: boolean): HTMLElement {
  const keys = clip.keys ?? [];
  if (keys.length === 0) {
    return h(
      'div',
      { class: 'dc-keys' },
      h('span', { class: 'dc-keys__label' }, 'Keyframes'),
      h(
        'span',
        { class: 'dc-keys__hint' },
        'Put the playhead on the clip and press K (or ◆+ in the timeline), then drag or resize on the frame. Add another further on to animate between them.',
      ),
    );
  }
  const current = keys[keys.length - 1]?.ease ?? 'inOut';
  const select = h('select', {
    class: 'dc-style__select dc-keys__ease',
    attrs: { 'aria-label': 'How keyframes move', disabled: locked },
    on: { change: () => ctx.edit.setKeyframeEase(clip.id, select.value as Ease) },
  });
  for (const e of EASES)
    select.append(h('option', { attrs: { value: e, selected: e === current } }, EASE_LABELS[e]));
  return h(
    'div',
    { class: 'dc-keys' },
    h(
      'span',
      { class: 'dc-keys__label' },
      'Keyframes',
      h('span', { class: 'dc-keys__count' }, String(keys.length)),
    ),
    h(
      'div',
      { class: 'dc-keys__row' },
      select,
      h(
        'button',
        {
          class: 'dc-trn__chip dc-trn__chip--dashed dc-keys__clear',
          attrs: { type: 'button', disabled: locked },
          on: { click: () => ctx.edit.clearKeyframes(clip.id) },
        },
        'Clear',
      ),
    ),
  );
}
