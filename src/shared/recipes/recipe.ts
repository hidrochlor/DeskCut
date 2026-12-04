import { SUPPORTED_OPS } from '../ai/ops';
import { createId } from '../id';
import { clipEnd, findClip } from '../timeline/timeline';
import type { Version } from '../types/project';

/**
 * Recipes (P9 step 3): a named combination of edits with blanks, so a look the user liked can be
 * used again ("the horizon title for 'Lake Nakuru' at 1:05"). A recipe is data, never code: its
 * steps are ordinary edits (the same ops as propose_edits) where any value may be a blank.
 *
 * Blanks (whole strings only, except text blanks which may sit inside a sentence):
 *   {{name}}            the value given for a param
 *   {{at+0.8}}          a time or number param plus or minus numbers or other number params
 *                       ({{at+length-0.5}})
 *   {{clip.start}}      for a clip param: where that clip starts (or .end, .length), ± terms
 *   {{new:title}}       a fresh clip id, the same everywhere in one use of the recipe, so a step
 *                       can refer to something an earlier step made (add_text "id", then
 *                       set_keyframes "clip")
 *
 * Applying a recipe fills the blanks and reads the result like any edit from an AI, so it is
 * checked the same way and arrives in Review as one change.
 */
export interface Recipe {
  /** Lowercase letters, digits and dashes. */
  id: string;
  name: string;
  description: string;
  params: RecipeParam[];
  /** Edits with blanks (see above). */
  steps: Array<Record<string, unknown>>;
  /** Where it came from (built in, saved by your AI, saved by you). */
  source?: 'builtin' | 'ai' | 'user';
}

export interface RecipeParam {
  /** Lowercase letters, digits and underscores; used in blanks. */
  name: string;
  /** text = words; time = timeline seconds; number; clip = a clip id from get_timeline. */
  kind: 'text' | 'time' | 'number' | 'clip';
  /** Short words for people ("Title text"). */
  label?: string;
  /** Used when no value is given. */
  default?: string | number;
}

export type RecipeArgs = Record<string, string | number | undefined>;

export const MAX_RECIPE_STEPS = 30;
export const MAX_RECIPE_PARAMS = 8;
const ID = /^[a-z0-9][a-z0-9-]{0,39}$/;
const PARAM = /^[a-z][a-z0-9_]{0,23}$/;
const BLANK = /\{\{\s*([^{}]+?)\s*\}\}/g;
const WHOLE = /^\{\{\s*([^{}]+?)\s*\}\}$/;

export class RecipeError extends Error {
  override name = 'RecipeError';
}

/** A slug for an id from a name ("Title from behind the horizon" → "title-from-behind-the-horizon"). */
export function recipeId(name: string): string {
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
  return slug || `recipe-${createId('r').slice(-6)}`;
}

/**
 * A recipe from anywhere (the AI, a file, settings), checked: the shape, the ops it uses, and
 * that every blank names a param it declares. Throws a RecipeError explaining the first problem.
 */
export function parseRecipe(raw: unknown, source?: Recipe['source']): Recipe {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw))
    throw new RecipeError('A recipe must be an object.');
  const r = raw as Record<string, unknown>;
  const name = typeof r['name'] === 'string' ? r['name'].trim().slice(0, 60) : '';
  if (!name) throw new RecipeError('A recipe needs a "name".');
  const id = typeof r['id'] === 'string' && ID.test(r['id']) ? r['id'] : recipeId(name);
  const description = typeof r['description'] === 'string' ? r['description'].trim().slice(0, 300) : '';

  const paramsRaw = r['params'] ?? [];
  if (!Array.isArray(paramsRaw) || paramsRaw.length > MAX_RECIPE_PARAMS)
    throw new RecipeError(`"params" must be a list of at most ${MAX_RECIPE_PARAMS}.`);
  const params: RecipeParam[] = paramsRaw.map((p, i) => {
    const o = (p ?? {}) as Record<string, unknown>;
    const pname = typeof o['name'] === 'string' ? o['name'] : '';
    if (!PARAM.test(pname))
      throw new RecipeError(`Param ${i + 1} needs a "name" of lowercase letters (e.g. "title_text").`);
    const kind = o['kind'];
    if (kind !== 'text' && kind !== 'time' && kind !== 'number' && kind !== 'clip')
      throw new RecipeError(`Param "${pname}" needs a kind: text, time, number or clip.`);
    const param: RecipeParam = { name: pname, kind };
    if (typeof o['label'] === 'string' && o['label'].trim()) param.label = o['label'].trim().slice(0, 40);
    const d = o['default'];
    if (typeof d === 'string' || (typeof d === 'number' && Number.isFinite(d))) param.default = d;
    return param;
  });
  if (new Set(params.map((p) => p.name)).size !== params.length)
    throw new RecipeError('Two params have the same name.');

  const stepsRaw = r['steps'];
  if (!Array.isArray(stepsRaw) || stepsRaw.length === 0 || stepsRaw.length > MAX_RECIPE_STEPS)
    throw new RecipeError(`"steps" must list 1 to ${MAX_RECIPE_STEPS} edits.`);
  const steps = stepsRaw.map((s, i) => {
    if (!s || typeof s !== 'object' || Array.isArray(s))
      throw new RecipeError(`Step ${i + 1} must be an edit object.`);
    const op = (s as Record<string, unknown>)['op'];
    if (typeof op !== 'string' || !(SUPPORTED_OPS as readonly string[]).includes(op))
      throw new RecipeError(`Step ${i + 1} has no known "op" (${String(op)}).`);
    return s as Record<string, unknown>;
  });

  // Every blank must name a declared param (or be a new id).
  const names = new Set(params.map((p) => p.name));
  const clips = new Set(params.filter((p) => p.kind === 'clip').map((p) => p.name));
  const numbers = new Set(params.filter((p) => p.kind === 'time' || p.kind === 'number').map((p) => p.name));
  for (const text of strings(steps)) {
    for (const m of text.matchAll(BLANK)) {
      const blank = parseBlank(m[1]!);
      if (blank.kind === 'new') continue;
      if (!names.has(blank.name))
        throw new RecipeError(`The blank {{${m[1]}}} names no param of this recipe.`);
      if (blank.kind === 'clipTime' && !clips.has(blank.name))
        throw new RecipeError(`{{${m[1]}}} needs "${blank.name}" to be a clip param.`);
      for (const t of blank.terms)
        if ('param' in t && !numbers.has(t.param))
          throw new RecipeError(`{{${m[1]}}} adds "${t.param}", which isn't a time or number param.`);
    }
  }
  return { id, name, description, params, steps, ...(source ? { source } : {}) };
}

/** One added or subtracted part of a blank: a number or another (number) param. */
type Term = { sign: 1 | -1; value: number } | { sign: 1 | -1; param: string };

type Blank =
  | { kind: 'param'; name: string; terms: Term[] }
  | { kind: 'clipTime'; name: string; field: 'start' | 'end' | 'length'; terms: Term[] }
  | { kind: 'new'; name: string };

function parseBlank(inner: string): Blank {
  const s = inner.replace(/\s+/g, '');
  const fresh = /^new:([a-z0-9_]{1,24})$/.exec(s);
  if (fresh) return { kind: 'new', name: fresh[1]! };
  const m = /^([a-z][a-z0-9_]*)(?:\.(start|end|length))?((?:[+-](?:\d+(?:\.\d+)?|[a-z][a-z0-9_]*))*)$/.exec(
    s,
  );
  if (!m) throw new RecipeError(`Can't read the blank {{${inner}}}.`);
  const terms: Term[] = [...(m[3] ?? '').matchAll(/([+-])(\d+(?:\.\d+)?|[a-z][a-z0-9_]*)/g)].map((t) => {
    const sign = t[1] === '-' ? -1 : 1;
    return /^\d/.test(t[2]!) ? { sign, value: Number(t[2]) } : { sign, param: t[2]! };
  });
  return m[2]
    ? { kind: 'clipTime', name: m[1]!, field: m[2] as 'start' | 'end' | 'length', terms }
    : { kind: 'param', name: m[1]!, terms };
}

function* strings(value: unknown): Generator<string> {
  if (typeof value === 'string') yield value;
  else if (Array.isArray(value)) for (const v of value) yield* strings(v);
  else if (value && typeof value === 'object') for (const v of Object.values(value)) yield* strings(v);
}

/**
 * Fills a recipe's blanks for one use: the params given (or their defaults), times of clip
 * params read from the version, and fresh ids. Returns plain edits for readChanges.
 * Throws a RecipeError when a param is missing or of the wrong kind.
 */
export function expandRecipe(
  recipe: Recipe,
  args: RecipeArgs,
  version: Version,
): Array<Record<string, unknown>> {
  const values = new Map<string, string | number>();
  for (const p of recipe.params) {
    const given = args[p.name] ?? p.default;
    if (given === undefined || given === '')
      throw new RecipeError(`"${recipe.name}" needs "${p.name}"${p.label ? ` (${p.label})` : ''}.`);
    if (p.kind === 'time' || p.kind === 'number') {
      const n = typeof given === 'number' ? given : Number(given);
      if (!Number.isFinite(n)) throw new RecipeError(`"${p.name}" must be a number.`);
      values.set(p.name, n);
    } else if (p.kind === 'clip') {
      const id = String(given);
      if (!findClip(version, id))
        throw new RecipeError(`No clip "${id}" for "${p.name}" (clip ids come from get_timeline).`);
      values.set(p.name, id);
    } else values.set(p.name, String(given).slice(0, 300));
  }
  const fresh = new Map<string, string>();
  const round = (n: number): number => Math.round(n * 1000) / 1000;
  const resolve = (b: Blank): string | number => {
    if (b.kind === 'new') {
      if (!fresh.has(b.name)) fresh.set(b.name, createId(`clip_${b.name}`));
      return fresh.get(b.name)!;
    }
    const value = values.get(b.name)!;
    const offset = b.terms.reduce(
      (sum, t) => sum + t.sign * ('value' in t ? t.value : Number(values.get(t.param))),
      0,
    );
    if (b.kind === 'clipTime') {
      const found = findClip(version, String(value))!;
      const start = found.clip.startSec;
      const end = clipEnd(found.clip);
      const base = b.field === 'start' ? start : b.field === 'end' ? end : end - start;
      return round(base + offset);
    }
    if (typeof value === 'number') return round(value + offset);
    if (b.terms.length > 0) throw new RecipeError(`"${b.name}" is words; it can't be added to.`);
    return value;
  };
  const fill = (v: unknown): unknown => {
    if (typeof v === 'string') {
      const whole = WHOLE.exec(v);
      if (whole) return resolve(parseBlank(whole[1]!));
      return v.replace(BLANK, (_, inner: string) => String(resolve(parseBlank(inner))));
    }
    if (Array.isArray(v)) return v.map(fill);
    if (v && typeof v === 'object')
      return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, fill(x)]));
    return v;
  };
  return recipe.steps.map((s) => fill(s) as Record<string, unknown>);
}

/** Recipes from settings or a project file, keeping only the readable ones. */
export function parseRecipes(raw: unknown, source?: Recipe['source']): Recipe[] {
  if (!Array.isArray(raw)) return [];
  const out: Recipe[] = [];
  for (const r of raw.slice(0, 100)) {
    try {
      const recipe = parseRecipe(r, (r as Recipe | undefined)?.source ?? source);
      if (!out.some((x) => x.id === recipe.id)) out.push(recipe);
    } catch {
      // A broken recipe is skipped, not fatal.
    }
  }
  return out;
}
