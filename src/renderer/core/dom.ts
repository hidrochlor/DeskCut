/**
 * Small, safe helpers for building DOM elements. Text is always set as text, never as HTML.
 *
 *   h('button', { class: 'dc-btn', attrs: { type: 'button' }, on: { click: save } }, 'Save')
 */

export type Child = Node | string | number | null | undefined | false;

type AttrValue = string | number | boolean | null | undefined;

type EventHandlers = {
  [K in keyof HTMLElementEventMap]?: (event: HTMLElementEventMap[K]) => void;
};

export interface Props {
  class?: string;
  attrs?: Record<string, AttrValue>;
  dataset?: Record<string, string>;
  style?: Record<string, string>;
  on?: EventHandlers;
}

export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Props = {},
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  if (props.class) el.className = props.class;
  if (props.attrs) setAttrs(el, props.attrs);
  if (props.dataset) Object.assign(el.dataset, props.dataset);
  if (props.style) {
    for (const [name, value] of Object.entries(props.style)) el.style.setProperty(name, value);
  }
  if (props.on) {
    for (const [type, handler] of Object.entries(props.on)) {
      el.addEventListener(type, handler as EventListener);
    }
  }
  append(el, children);
  return el;
}

export function setAttrs(el: Element, attrs: Record<string, AttrValue>): void {
  for (const [name, value] of Object.entries(attrs)) {
    if (value === false || value === null || value === undefined) {
      el.removeAttribute(name);
    } else {
      el.setAttribute(name, value === true ? '' : String(value));
    }
  }
}

export function append(el: Element, children: Child[]): void {
  for (const child of children) {
    if (child === null || child === undefined || child === false) continue;
    el.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
}

/** Joins class names, skipping empty ones: cx('a', on && 'a--on'). */
export function cx(...names: Array<string | false | null | undefined>): string {
  return names.filter(Boolean).join(' ');
}

export function clear(el: Element): void {
  while (el.firstChild) el.firstChild.remove();
}

/**
 * The element under the pointer. Use it for click/dblclick after pointer capture, when the
 * event's own target is the capturing element. Falls back to the target where hit-testing
 * isn't available (tests).
 */
export function elementAt(event: MouseEvent): Element | null {
  const fromPoint =
    typeof document.elementFromPoint === 'function'
      ? document.elementFromPoint(event.clientX, event.clientY)
      : null;
  return fromPoint ?? (event.target instanceof Element ? event.target : null);
}
