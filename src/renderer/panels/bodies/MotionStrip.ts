import { evalMotion } from '@shared/motion/evalMotion';
import { poseBox } from '@shared/motion/motionWindows';
import type { MotionSpec, PhaseName } from '@shared/motion/MotionSpec';
import { Component } from '../../core/Component';
import { h } from '../../core/dom';
import './MotionStrip.css';

const STEPS = [0, 0.25, 0.5, 0.75, 1];
const WHOLE_FRAME = { left: 0, top: 0, width: 1, height: 1 };

/**
 * A still sketch of a motion: small frames showing where the picture is at 0, 25, 50, 75 and
 * 100% of "out" (leaving) and "in" (arriving). It uses the same poses the preview and the export
 * use, so what you see here is what the clip will do.
 */
export class MotionStrip extends Component {
  constructor(private readonly spec: MotionSpec) {
    super();
  }

  protected render(): HTMLElement {
    const phases = (['out', 'in'] as const).filter((p) => this.spec[p]);
    return h(
      'div',
      { class: 'dc-motion', attrs: { role: 'img', 'aria-label': `Sketch of ${this.spec.name}` } },
      ...phases.map((phase) =>
        h(
          'div',
          { class: 'dc-motion__phase' },
          h('span', { class: 'dc-motion__label' }, phase === 'out' ? 'LEAVES' : 'ARRIVES'),
          h('div', { class: 'dc-motion__frames' }, ...STEPS.map((p) => this.frame(phase, p))),
        ),
      ),
    );
  }

  private frame(phase: PhaseName, progress: number): HTMLElement {
    const pose = evalMotion(this.spec, phase, progress);
    const box = poseBox(WHOLE_FRAME, pose);
    const picture = h('span', { class: 'dc-motion__picture' });
    picture.style.left = `${box.left * 100}%`;
    picture.style.top = `${box.top * 100}%`;
    picture.style.width = `${box.width * 100}%`;
    picture.style.height = `${box.height * 100}%`;
    picture.style.opacity = String(pose.opacity);
    return h('span', { class: 'dc-motion__frame' }, picture);
  }
}
