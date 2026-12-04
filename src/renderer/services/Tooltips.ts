import './Tooltips.css';

const SHOW_DELAY_MS = 450;
/** Moving to a neighbour while one shows switches at once (toolbars). */
const SWITCH_WINDOW_MS = 300;
const GAP = 6;

/**
 * Styled tooltips for the whole app. Any element with a `title` keeps working as before: on
 * hover the text moves to `data-tip` (so the system's plain white tooltip never shows) and one
 * shared tooltip in DeskCut's style appears below the element (above when there's no room).
 */
export class Tooltips {
  private readonly tip = document.createElement('div');
  private target: HTMLElement | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private hiddenAt = 0;

  start(): () => void {
    this.tip.className = 'dc-tip';
    this.tip.setAttribute('role', 'tooltip');
    this.tip.hidden = true;
    document.body.append(this.tip);
    const over = (e: MouseEvent): void => this.over(e.target);
    const hide = (): void => this.hide();
    document.addEventListener('mouseover', over, true);
    for (const type of ['mousedown', 'keydown', 'wheel', 'blur'] as const)
      window.addEventListener(type, hide, true);
    return () => {
      document.removeEventListener('mouseover', over, true);
      for (const type of ['mousedown', 'keydown', 'wheel', 'blur'] as const)
        window.removeEventListener(type, hide, true);
      this.tip.remove();
    };
  }

  private over(node: EventTarget | null): void {
    const el = node instanceof Element ? node.closest<HTMLElement>('[title], [data-tip]') : null;
    if (el?.hasAttribute('title')) {
      const text = el.getAttribute('title') ?? '';
      el.removeAttribute('title');
      if (text) el.dataset['tip'] = text;
      else delete el.dataset['tip'];
    }
    const next = el?.dataset['tip'] ? el : null;
    if (next === this.target) return;
    const wasShowing = !this.tip.hidden || Date.now() - this.hiddenAt < SWITCH_WINDOW_MS;
    this.hide();
    this.target = next;
    if (!next) return;
    this.timer = setTimeout(() => this.show(), wasShowing ? 0 : SHOW_DELAY_MS);
  }

  private show(): void {
    const el = this.target;
    if (!el?.isConnected || !el.dataset['tip']) return;
    this.tip.textContent = el.dataset['tip'];
    this.tip.hidden = false;
    const r = el.getBoundingClientRect();
    const w = this.tip.offsetWidth;
    const h = this.tip.offsetHeight;
    const left = Math.min(Math.max(4, r.left + r.width / 2 - w / 2), window.innerWidth - w - 4);
    const below = r.bottom + GAP + h <= window.innerHeight - 4;
    this.tip.style.left = `${left}px`;
    this.tip.style.top = `${below ? r.bottom + GAP : r.top - GAP - h}px`;
  }

  private hide(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    if (!this.tip.hidden) this.hiddenAt = Date.now();
    this.tip.hidden = true;
    this.target = null;
  }
}
