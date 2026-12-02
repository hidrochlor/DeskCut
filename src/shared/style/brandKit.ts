/**
 * The brand kit: how every video looks by default (fonts, colours, text styles, editing rules).
 * It lives in the app settings and applies to every project. A project may override parts of it
 * for that one video ("This video"); everything it doesn't override follows the kit ("Brand").
 */

/** Fonts that ship with DeskCut (and work in preview and export alike). */
export const FONTS = ['Space Grotesk', 'Inter', 'Bitter', 'JetBrains Mono'] as const;
export type FontName = (typeof FONTS)[number];

export type TextPosition = 'top' | 'middle' | 'bottom';
export type CaptionLook = 'bold-pop' | 'plain' | 'boxed';
/** What a text clip is for. */
export type TextKind = 'title' | 'caption' | 'callout';

export interface EditingRule {
  text: string;
  on: boolean;
}

export interface BrandKit {
  schemaVersion: 1;
  headingFont: FontName;
  bodyFont: FontName;
  /** #rrggbb */
  accent: string;
  highlight: string;
  textColor: string;
  titleSize: number;
  titleUppercase: boolean;
  titleUnderline: boolean;
  titlePosition: TextPosition;
  captionLook: CaptionLook;
  captionSize: number;
  captionPosition: TextPosition;
  /** Rules the AI follows on every edit (only the ones switched on). */
  rules: EditingRule[];
  /** The kit interview, when the AI drafted the kit. */
  answers?: Array<{ q: string; a: string }>;
}

/** The look parts of the kit a single video can change. */
export type StyleKey = Exclude<keyof BrandKit, 'schemaVersion' | 'rules' | 'answers'>;
export type StyleOverrides = Partial<Pick<BrandKit, StyleKey>>;
export type Style = Pick<BrandKit, StyleKey>;

export const DEFAULT_KIT: BrandKit = {
  schemaVersion: 1,
  headingFont: 'Space Grotesk',
  bodyFont: 'Inter',
  accent: '#7c4dff',
  highlight: '#ffd24a',
  textColor: '#ffffff',
  titleSize: 0.075,
  titleUppercase: true,
  titleUnderline: true,
  titlePosition: 'middle',
  captionLook: 'bold-pop',
  captionSize: 0.06,
  captionPosition: 'bottom',
  rules: [
    { text: 'Keep the start strong: no slow intro', on: true },
    { text: 'Cut pauses longer than 1 second', on: true },
    { text: 'Never cut someone mid-sentence', on: true },
  ],
};

/** Labels for the Style panel, in the order shown. */
export const STYLE_LABELS: ReadonlyArray<[StyleKey, string]> = [
  ['headingFont', 'Title & caption font'],
  ['bodyFont', 'Small text font'],
  ['accent', 'Accent colour'],
  ['highlight', 'Highlight colour'],
  ['textColor', 'Text colour'],
  ['titleSize', 'Title size'],
  ['titleUppercase', 'Titles in capitals'],
  ['titleUnderline', 'Line under titles'],
  ['titlePosition', 'Title position'],
  ['captionLook', 'Caption look'],
  ['captionSize', 'Caption size'],
  ['captionPosition', 'Caption position'],
];

export function styleOf(kit: BrandKit, overrides: StyleOverrides | undefined): Style {
  const style = {} as Record<StyleKey, unknown>;
  for (const [key] of STYLE_LABELS) style[key] = overrides?.[key] ?? kit[key];
  return style as Style;
}

/** "Space Grotesk", "40% · bottom", "#ffd24a"… for lists. */
export function describeValue(key: StyleKey, value: Style[StyleKey]): string {
  if (typeof value === 'boolean') return value ? 'On' : 'Off';
  if (typeof value === 'number') return `${Math.round(value * 1000) / 10}% of the frame height`;
  if (key === 'captionLook')
    return value === 'bold-pop' ? 'Bold pop (highlighted words)' : value === 'boxed' ? 'Boxed' : 'Plain';
  return String(value);
}

/** The kit with this video's changes saved into it. */
export function saveToKit(kit: BrandKit, overrides: StyleOverrides): BrandKit {
  return { ...kit, ...overrides };
}

const HEX = /^#[0-9a-f]{6}$/i;
const clamp = (v: unknown, lo: number, hi: number, fallback: number): number =>
  typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : fallback;
const oneOf = <T extends string>(v: unknown, options: readonly T[], fallback: T): T =>
  options.includes(v as T) ? (v as T) : fallback;
const color = (v: unknown, fallback: string): string =>
  typeof v === 'string' && HEX.test(v) ? v.toLowerCase() : fallback;

/**
 * Reads a kit from untrusted data (settings file, or the AI's draft), filling anything
 * missing or wrong from `base`. Never throws.
 */
export function parseKit(raw: unknown, base: BrandKit = DEFAULT_KIT): BrandKit {
  const k = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const positions: readonly TextPosition[] = ['top', 'middle', 'bottom'];
  const rules = Array.isArray(k['rules'])
    ? k['rules']
        .map((r) =>
          typeof r === 'string'
            ? { text: r, on: true }
            : r && typeof r === 'object' && typeof (r as EditingRule).text === 'string'
              ? { text: (r as EditingRule).text, on: (r as EditingRule).on !== false }
              : null,
        )
        .filter((r): r is EditingRule => r !== null && r.text.trim().length > 0)
        .map((r) => ({ text: r.text.trim().slice(0, 160), on: r.on }))
        .slice(0, 20)
    : base.rules;
  const answers = Array.isArray(k['answers'])
    ? k['answers']
        .filter(
          (a): a is { q: string; a: string } => !!a && typeof a.q === 'string' && typeof a.a === 'string',
        )
        .map((a) => ({ q: a.q.slice(0, 200), a: a.a.slice(0, 500) }))
        .slice(0, 12)
    : base.answers;
  return {
    schemaVersion: 1,
    headingFont: oneOf(k['headingFont'], FONTS, base.headingFont),
    bodyFont: oneOf(k['bodyFont'], FONTS, base.bodyFont),
    accent: color(k['accent'], base.accent),
    highlight: color(k['highlight'], base.highlight),
    textColor: color(k['textColor'], base.textColor),
    titleSize: clamp(k['titleSize'], 0.03, 0.2, base.titleSize),
    titleUppercase: typeof k['titleUppercase'] === 'boolean' ? k['titleUppercase'] : base.titleUppercase,
    titleUnderline: typeof k['titleUnderline'] === 'boolean' ? k['titleUnderline'] : base.titleUnderline,
    titlePosition: oneOf(k['titlePosition'], positions, base.titlePosition),
    captionLook: oneOf(k['captionLook'], ['bold-pop', 'plain', 'boxed'] as const, base.captionLook),
    captionSize: clamp(k['captionSize'], 0.03, 0.15, base.captionSize),
    captionPosition: oneOf(k['captionPosition'], positions, base.captionPosition),
    rules,
    ...(answers ? { answers } : {}),
  };
}

/** Only the valid, really-different overrides (e.g. after a kit change made some equal). */
/** Keeps only valid look settings from untrusted data (a project file), without comparing to a kit. */
export function validOverrides(raw: unknown): StyleOverrides {
  if (!raw || typeof raw !== 'object') return {};
  const parsed = parseKit(raw);
  const out: StyleOverrides = {};
  for (const [key] of STYLE_LABELS) {
    const value = (raw as Record<string, unknown>)[key];
    const clean = parsed[key];
    // parseKit falls back to the default for bad values: keep numbers (clamped), switches, and
    // words or colours that came through unchanged.
    const ok =
      typeof value === typeof clean &&
      (typeof value !== 'string' || clean === value || clean === value.toLowerCase());
    if (ok) (out as Record<string, unknown>)[key] = clean;
  }
  return out;
}

export function cleanOverrides(raw: unknown, kit: BrandKit): StyleOverrides {
  if (!raw || typeof raw !== 'object') return {};
  const parsed = parseKit({ ...kit, ...(raw as object) }, kit);
  const out: StyleOverrides = {};
  for (const [key] of STYLE_LABELS) {
    if (key in (raw as object) && parsed[key] !== kit[key])
      (out as Record<string, unknown>)[key] = parsed[key];
  }
  return out;
}

/** Small stable hash for cache keys (FNV-1a, 32 bit, hex). */
export function hash(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}
