import { describe, expect, it, vi } from 'vitest';
import { shallowEqual, Store } from '@renderer/core/Store';

describe('Store', () => {
  it('updates state and tells subscribers which action ran', () => {
    const store = new Store({ count: 0 });
    const listener = vi.fn();
    store.subscribe(listener);

    store.update('count/add', (s) => ({ count: s.count + 1 }));

    expect(store.get().count).toBe(1);
    expect(listener).toHaveBeenCalledWith({ count: 1 }, { count: 0 }, 'count/add');
  });

  it('does nothing when an action returns the same state', () => {
    const store = new Store({ count: 0 });
    const listener = vi.fn();
    store.subscribe(listener);

    store.update('noop', (s) => s);

    expect(listener).not.toHaveBeenCalled();
  });

  it('select fires immediately and then only when the picked value changes', () => {
    const store = new Store({ a: 1, b: 1 });
    const onChange = vi.fn();
    store.select((s) => s.a, onChange);

    store.update('b/set', (s) => ({ ...s, b: 2 }));
    store.update('a/set', (s) => ({ ...s, a: 5 }));

    expect(onChange.mock.calls).toEqual([[1], [5]]);
  });

  it('unsubscribe stops updates', () => {
    const store = new Store({ a: 1 });
    const onChange = vi.fn();
    const stop = store.select((s) => s.a, onChange);
    stop();

    store.update('a/set', () => ({ a: 2 }));

    expect(onChange).toHaveBeenCalledTimes(1);
  });
});

describe('shallowEqual', () => {
  it('compares one level deep', () => {
    expect(shallowEqual({ a: 1, b: 'x' }, { a: 1, b: 'x' })).toBe(true);
    expect(shallowEqual({ a: 1 }, { a: 2 })).toBe(false);
    expect(shallowEqual({ a: {} }, { a: {} })).toBe(false);
  });
});
