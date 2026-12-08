import { Component } from '../core/Component';
import { h } from '../core/dom';
import { icon, type IconName } from '../core/icons';
import './WorkflowStrip.css';

interface Stage {
  icon: IconName;
  /** Colour family of the icon tile (see WorkflowStrip.css). */
  tone: 'accent' | 'green' | 'red' | 'yellow';
  title: string;
  text: string;
}

const STAGES: readonly Stage[] = [
  {
    icon: 'film',
    tone: 'green',
    title: 'Import footage',
    text: 'Bring everything into Media and give files clear names (intro-take2, screen-demo). Names and transcripts are how your AI finds the right shot.',
  },
  {
    icon: 'text',
    tone: 'accent',
    title: 'Write the script',
    text: 'Fill in the board: the goal, the story, moments to keep, and the steps. Write it yourself or ask your AI to draft it from your footage.',
  },
  {
    icon: 'scissors',
    tone: 'red',
    title: 'First cut',
    text: 'Your AI works through the board one step at a time: silences, retakes, story order. Each step waits for you in Review.',
  },
  {
    icon: 'sparkle',
    tone: 'yellow',
    title: 'Polish',
    text: 'Captions, titles, transitions and music, one pass at a time. Review each pass on the timeline, then export.',
  },
];

/**
 * "How to get the best cut" on the start screen: the four stages that help your AI (and you)
 * get good results. Advice only; nothing here changes a project.
 */
export class WorkflowStrip extends Component {
  protected render(): HTMLElement {
    const cards: HTMLElement[] = [];
    STAGES.forEach((s, i) => {
      if (i > 0)
        cards.push(
          h('li', { class: 'dc-flow__arrow', attrs: { 'aria-hidden': 'true' } }, icon('forward', 16)),
        );
      cards.push(
        h(
          'li',
          { class: 'dc-flow__stage' },
          h('span', { class: `dc-flow__icon dc-flow__icon--${s.tone}` }, icon(s.icon, 18)),
          h('span', { class: 'dc-flow__step' }, `${i + 1}`),
          h('h3', { class: 'dc-flow__title' }, s.title),
          h('p', { class: 'dc-flow__text' }, s.text),
        ),
      );
    });
    return h(
      'section',
      { class: 'dc-flow', attrs: { 'aria-label': 'How to get the best cut' } },
      h('span', { class: 'dc-flow__label' }, 'HOW TO GET THE BEST CUT'),
      h('ol', { class: 'dc-flow__stages' }, ...cards),
      h(
        'p',
        { class: 'dc-flow__note' },
        'Nothing is final until you accept it: every step shows on the timeline with its timing and length, and undo takes it back.',
      ),
    );
  }
}
