/**
 * One shared state object for the whole UI.
 *
 * - Read with `get()`.
 * - Change only with `update(actionName, fn)`: `fn` returns the next state (never mutate the old one).
 *   The name shows up in the dev log, so every change on screen can be traced to its cause.
 * - Components react with `select(pick, onChange)`: it only fires when the picked value changes.
 */

export type Listener<T> = (state: Readonly<T>, previous: Readonly<T>, action: string) => void;
export type Equals<V> = (a: V, b: V) => boolean;

export interface StoreOptions {
  /** Log every action to the console. On in dev builds. */
  debug?: boolean;
}

export class Store<T extends object> {
  private state: T;
  private readonly listeners = new Set<Listener<T>>();
  private readonly debug: boolean;

  constructor(initial: T, options: StoreOptions = {}) {
    this.state = initial;
    this.debug = options.debug ?? false;
  }

  get(): Readonly<T> {
    return this.state;
  }

  /**
   * `quiet` skips the dev log; use it for updates that happen many times a second
   * (the playhead during playback).
   */
  update(action: string, next: (state: Readonly<T>) => T, options: { quiet?: boolean } = {}): void {
    const previous = this.state;
    const updated = next(previous);
    if (updated === previous) return;
    this.state = updated;
    if (this.debug && !options.quiet) console.debug(`[action] ${action}`, updated);
    // A listener may update the store again; later listeners then get the newest state,
    // never the one from before that nested update.
    for (const listener of [...this.listeners]) listener(this.state, previous, action);
  }

  subscribe(listener: Listener<T>): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** Calls `onChange` now and whenever the picked value changes. Returns an unsubscribe function. */
  select<V>(
    pick: (state: Readonly<T>) => V,
    onChange: (value: V) => void,
    equals: Equals<V> = Object.is,
  ): () => void {
    let current = pick(this.state);
    onChange(current);
    return this.subscribe((state) => {
      const value = pick(state);
      if (equals(value, current)) return;
      current = value;
      onChange(value);
    });
  }
}

/** Equality for small arrays/objects of primitives, e.g. select(s => [a, b], fn, shallowEqual). */
export function shallowEqual<V>(a: V, b: V): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  if (ka.length !== kb.length) return false;
  return ka.every((k) => Object.is((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}
