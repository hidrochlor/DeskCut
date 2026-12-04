import {
  STYLE_LABELS,
  describeValue,
  type BrandKit,
  type Style,
  type StyleKey,
  type TextPosition,
} from '@shared/style/brandKit';
import { cx, h } from '../../core/dom';
import { icon } from '../../core/icons';
import './styleWidgets.css';
import { scrubField } from './scrubField';

/** Kit settings that belong together, as the Text and Style panels show them. */
export const STYLE_GROUPS = {
  colors: ['accent', 'highlight', 'textColor'],
  fonts: ['headingFont', 'bodyFont'],
  title: ['titleSize', 'titleUppercase', 'titleUnderline', 'titlePosition'],
  captions: ['captionLook', 'captionSize', 'captionPosition', 'highlight'],
} as const satisfies Record<string, readonly StyleKey[]>;

export const POSITIONS: ReadonlyArray<[TextPosition, string]> = [
  ['top', 'Top'],
  ['middle', 'Middle'],
  ['bottom', 'Bottom'],
];

export const LOOKS: ReadonlyArray<[Style['captionLook'], string]> = [
  ['bold-pop', 'Bold pop'],
  ['plain', 'Plain'],
  ['boxed', 'Boxed'],
];

export function labelOf(key: StyleKey): string {
  return STYLE_LABELS.find(([k]) => k === key)?.[1] ?? key;
}

export function fontStack(font: string): string {
  return `'${font}', Inter, system-ui, sans-serif`;
}

/**
 * 🔗 Brand (follows the brand kit) or 🟡 This video + ↺ (changed here; ↺ goes back to the kit).
 */
export function linkTag(own: boolean, what: string, onReset: () => void): HTMLElement {
  if (!own)
    return h(
      'span',
      { class: 'dc-style__brand', attrs: { title: 'Follows your brand kit' } },
      icon('link', 12, 2.2),
      h('span', { class: 'dc-style__brand-text' }, 'Brand'),
    );
  return h(
    'span',
    { class: 'dc-style__own-wrap' },
    h(
      'span',
      { class: 'dc-style__own', attrs: { title: 'Changed in this video only' } },
      h('span', { class: 'dc-style__own-dot' }),
      h('span', { class: 'dc-style__own-text' }, 'This video'),
    ),
    h(
      'button',
      {
        class: 'dc-style__reset',
        attrs: { type: 'button', 'aria-label': `Reset ${what} to brand kit`, title: 'Back to the brand kit' },
        on: { click: onReset },
      },
      icon('reset', 13, 2.2),
    ),
  );
}

/** A segmented control: a row of buttons, one pressed. */
export function chips<T extends string>(
  label: string,
  options: ReadonlyArray<[T, string]>,
  value: T,
  onPick: (value: T) => void,
  disabled = false,
): HTMLElement {
  return h(
    'div',
    { class: 'dc-style__chips', attrs: { role: 'group', 'aria-label': label } },
    ...options.map(([v, text]) =>
      h(
        'button',
        {
          class: 'dc-style__chip',
          attrs: { type: 'button', 'aria-pressed': v === value ? 'true' : 'false', disabled, title: text },
          on: { click: () => onPick(v) },
        },
        text,
      ),
    ),
  );
}

/** On/off switch row. */
export function switchRow(
  label: string,
  on: boolean,
  onChange: (on: boolean) => void,
  disabled = false,
): HTMLElement {
  const input = h('input', {
    attrs: { type: 'checkbox', role: 'switch', disabled },
    on: { change: () => onChange(input.checked) },
  });
  input.checked = on;
  return h('label', { class: 'dc-style__switch' }, h('span', {}, label), input);
}

/** A colour swatch that opens the colour picker. */
export function swatch(
  label: string,
  value: string,
  onChange: (hex: string) => void,
  big = false,
): HTMLElement {
  const input = h('input', {
    class: cx('dc-style__swatch', big && 'dc-style__swatch--big'),
    attrs: { type: 'color', value, 'aria-label': label, title: `${label} · ${value}` },
    on: { change: () => onChange(input.value) },
  });
  return h(
    'label',
    { class: 'dc-style__swatch-wrap' },
    input,
    h('span', { class: 'dc-style__swatch-name' }, label),
  );
}

/** Value field for a size given as a fraction of the frame height. */
export function sizeSlider(
  id: string,
  label: string,
  value: number,
  min: number,
  max: number,
  onChange: (value: number) => void,
): HTMLElement {
  const out = h('span', { class: 'dc-style__value' }, percent(value));
  const input = h('input', {
    class: 'dc-style__range',
    attrs: { id, type: 'range', min: min * 1000, max: max * 1000, step: 1, value: Math.round(value * 1000) },
    on: {
      input: () => out.replaceChildren(percent(Number(input.value) / 1000)),
      change: () => onChange(Number(input.value) / 1000),
    },
  });
  return scrubField(h('label', { class: 'dc-style__slider-label', attrs: { for: id } }, label, out), input);
}

export function fontSelect(
  label: string,
  value: string,
  fonts: readonly string[],
  onChange: (font: string) => void,
  bold = false,
): HTMLSelectElement {
  const el = h('select', {
    class: 'dc-style__select',
    attrs: { 'aria-label': label },
    style: { 'font-family': fontStack(value), 'font-weight': bold ? '700' : '400' },
    on: { change: () => onChange(el.value) },
  });
  for (const f of fonts) el.append(h('option', { attrs: { value: f, selected: f === value } }, f));
  return el;
}

function percent(v: number): string {
  return `${Math.round(v * 1000) / 10}%`;
}

/** Small preview tiles (title, captions, callout) drawn with CSS from a style. */
export function textSample(kind: 'title' | 'caption' | 'callout', style: Style, scale = 1): HTMLElement {
  const font = fontStack(style.headingFont);
  if (kind === 'callout')
    return h(
      'span',
      {
        class: 'dc-style__sample-callout',
        style: { 'font-family': font, background: style.highlight, 'font-size': `${12 * scale}px` },
      },
      'Look here',
    );
  if (kind === 'caption') {
    const upper = style.captionLook === 'bold-pop';
    return h(
      'span',
      {
        class: cx(
          'dc-style__sample-caption',
          style.captionLook === 'boxed' && 'dc-style__sample-caption--boxed',
        ),
        style: { 'font-family': font, color: style.textColor, 'font-size': `${11 * scale}px` },
      },
      upper ? 'SO ' : 'So ',
      h('span', { style: { color: style.highlight } }, upper ? 'CLEAN' : 'clean'),
    );
  }
  return h(
    'span',
    {
      class: 'dc-style__sample-title',
      style: {
        'font-family': font,
        color: style.textColor,
        'font-size': `${15 * scale}px`,
        'text-transform': style.titleUppercase ? 'uppercase' : 'none',
        'border-bottom': style.titleUnderline ? `${2 * scale}px solid ${style.accent}` : 'none',
      },
    },
    'Ep. 12',
  );
}

/** "Space Grotesk + Inter", "#7c4dff, #ffd24a, #ffffff"… one line per group. */
export function describeGroup(keys: readonly StyleKey[], style: Style | BrandKit): string {
  return keys.map((k) => describeValue(k, style[k])).join(' · ');
}
