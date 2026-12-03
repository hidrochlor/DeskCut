import './scrubField.css';

/**
 * Turns a range input into a compact value field: the label and the value sit inside one box,
 * and the box fills up to the value. Click or drag anywhere in it to change the value; arrow
 * keys work when it has focus.
 *
 * The range input stays underneath (invisible, covering the box), so existing `input` and
 * `change` listeners and code that sets `input.value` keep working unchanged.
 */
export function scrubField(label: HTMLElement, input: HTMLInputElement): HTMLElement {
  const box = document.createElement('div');
  box.className = 'dc-scrub';
  label.classList.add('dc-scrub__label');
  input.classList.add('dc-scrub__input');
  box.append(input, label);

  const sync = (): void => {
    const min = Number(input.min || 0);
    const max = Number(input.max || 100);
    const share = max > min ? (Number(input.value) - min) / (max - min) : 0;
    box.style.setProperty('--dc-fill', `${Math.min(Math.max(share, 0), 1) * 100}%`);
    box.classList.toggle('dc-scrub--disabled', input.disabled);
  };
  input.addEventListener('input', sync);
  input.addEventListener('change', sync);
  // Code elsewhere sets input.value directly (to follow the clip); keep the fill in step with it.
  const own = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
  if (own?.get && own.set) {
    const { get, set } = own;
    Object.defineProperty(input, 'value', {
      configurable: true,
      get(this: HTMLInputElement) {
        return get.call(this) as string;
      },
      set(this: HTMLInputElement, v: string) {
        set.call(this, v);
        sync();
      },
    });
  }
  sync();
  return box;
}
