import { Component } from '../../core/Component';
import { h } from '../../core/dom';
import './PlaceholderBody.css';

/** Stand-in content for panels that arrive in a later phase. Replace per panel as phases land. */
export class PlaceholderBody extends Component {
  constructor(
    private readonly description: string,
    private readonly phase: string,
  ) {
    super();
  }

  protected render(): HTMLElement {
    return h(
      'div',
      { class: 'dc-placeholder' },
      h('p', { class: 'dc-placeholder__text' }, this.description),
      h('span', { class: 'dc-placeholder__phase' }, `Arrives in ${this.phase}`),
    );
  }
}
