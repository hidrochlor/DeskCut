/**
 * Base class for every piece of UI.
 *
 *   render()   builds the element once
 *   onMount()  runs after it's in the page: subscribe to state here, wrapped in own(...)
 *   destroy()  removes the element and runs every cleanup registered with own(...)
 *
 * Children created with child() are destroyed together with their parent.
 */
export abstract class Component<E extends HTMLElement = HTMLElement> {
  private rootEl: E | null = null;
  private readonly cleanups: Array<() => void> = [];
  private readonly children: Component[] = [];

  get el(): E {
    if (!this.rootEl) throw new Error(`${this.constructor.name} is not mounted yet.`);
    return this.rootEl;
  }

  get isMounted(): boolean {
    return this.rootEl !== null;
  }

  mount(parent: Element, before: Node | null = null): this {
    this.rootEl = this.render();
    parent.insertBefore(this.rootEl, before);
    this.onMount();
    return this;
  }

  destroy(): void {
    for (const child of this.children.splice(0)) child.destroy();
    for (const cleanup of this.cleanups.splice(0).reverse()) cleanup();
    this.rootEl?.remove();
    this.rootEl = null;
  }

  protected abstract render(): E;

  protected onMount(): void {}

  /** Registers something to undo on destroy (an unsubscribe, a removeEventListener...). */
  protected own(cleanup: () => void): void {
    this.cleanups.push(cleanup);
  }

  /** Mounts a child component inside `parent` and ties its lifetime to this one. */
  protected child<C extends Component>(component: C, parent: Element): C {
    component.mount(parent);
    this.children.push(component);
    return component;
  }

  /** Adds a DOM listener that is removed on destroy. */
  protected listen<K extends keyof WindowEventMap>(
    target: Window,
    type: K,
    handler: (event: WindowEventMap[K]) => void,
  ): void {
    target.addEventListener(type, handler);
    this.own(() => target.removeEventListener(type, handler));
  }
}
