import { describe, expect, it } from 'vitest';
import { PanelDrag } from '../src/renderer/panels/PanelDrag';

/** A host 1000×800 with a card at (700, 50), 300 wide and 400 tall, and a title bar on it. */
function setup(id: string) {
  const host = document.createElement('div');
  const card = document.createElement('section');
  const header = document.createElement('header');
  const button = document.createElement('button');
  header.append(button);
  card.append(header);
  host.append(card);
  document.body.append(host);
  const rect = (l: number, t: number, w: number, h: number): DOMRect =>
    ({ left: l, top: t, width: w, height: h, right: l + w, bottom: t + h, x: l, y: t }) as DOMRect;
  host.getBoundingClientRect = () => rect(0, 0, 1000, 800);
  card.getBoundingClientRect = () => rect(700, 50, 300, 400);
  Object.defineProperty(card, 'offsetParent', { value: host });
  Object.defineProperty(card, 'offsetWidth', { value: 300 });
  Object.defineProperty(card, 'offsetHeight', { value: 400 });
  const drag = new PanelDrag(id, card, header);
  drag.attach();
  const fire = (type: string, x: number, y: number, target: Element = header): void => {
    const e = new MouseEvent(type, { clientX: x, clientY: y, button: 0, bubbles: true }) as PointerEvent;
    target.dispatchEvent(e);
  };
  return { card, header, button, fire, drag };
}

describe('PanelDrag', () => {
  it('moves the card with the title bar and keeps it inside its area', () => {
    const { card, header, fire } = setup('t1');
    expect(header.classList.contains('dc-panel__header--draggable')).toBe(true);
    fire('pointerdown', 800, 60);
    fire('pointermove', 600, 160);
    expect(card.style.left).toBe('500px');
    expect(card.style.top).toBe('150px');
    expect(card.classList.contains('dc-panel--moved')).toBe(true);
    fire('pointermove', -500, 5000);
    expect(card.style.left).toBe('0px');
    expect(Number.parseInt(card.style.top)).toBeLessThanOrEqual(800 - 48);
    fire('pointerup', 0, 0);
  });

  it('does not start from a button, and a double click puts the card back', () => {
    const { card, button, fire, header } = setup('t2');
    fire('pointerdown', 800, 60, button);
    fire('pointermove', 100, 100);
    expect(card.classList.contains('dc-panel--moved')).toBe(false);
    fire('pointerdown', 800, 60);
    fire('pointermove', 700, 100);
    fire('pointerup', 700, 100);
    expect(card.classList.contains('dc-panel--moved')).toBe(true);
    fire('dblclick', 700, 100, header);
    expect(card.classList.contains('dc-panel--moved')).toBe(false);
    expect(card.style.left).toBe('');
  });
});
