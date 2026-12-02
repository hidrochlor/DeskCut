import type { ClipLook } from '../types/project';

/**
 * Colour fix as numbers both renderers use: a 3×3 matrix (brightness, saturation, warmth)
 * applied first, then contrast around the middle grey. Values are for 0..1 colour, in the
 * colours as stored (sRGB), so the preview's SVG filter and FFmpeg's filters agree.
 */
export interface ColorRecipe {
  /** Row-major 3×3: out = matrix × (r, g, b). */
  matrix: number[];
  contrast: number;
}

/** Rec. 709 luma weights (how bright each channel looks). */
const LUMA = [0.2126, 0.7152, 0.0722] as const;

export function hasColorFix(look: ClipLook | undefined): boolean {
  return (
    !!look &&
    (look.brightness !== undefined ||
      look.contrast !== undefined ||
      look.saturation !== undefined ||
      look.warmth !== undefined)
  );
}

export function colorRecipe(look: ClipLook | undefined): ColorRecipe | null {
  if (!look || !hasColorFix(look)) return null;
  const b = look.brightness ?? 1;
  const s = look.saturation ?? 1;
  const w = look.warmth ?? 0;
  // Saturation: mix each channel with grey.
  const sat = [0, 1, 2].flatMap((row) =>
    [0, 1, 2].map((col) => (1 - s) * LUMA[col]! + (row === col ? s : 0)),
  );
  // Warmth: a little more red, a little less blue.
  const warm = [1 + 0.12 * w, 1, 1 - 0.12 * w];
  const matrix = sat.map((v, i) => round4(v * warm[Math.floor(i / 3)]! * b));
  return { matrix, contrast: round4(look.contrast ?? 1) };
}

/** Values for an SVG feColorMatrix (4×5, no offsets). */
export function svgMatrix(recipe: ColorRecipe): string {
  const m = recipe.matrix;
  return [m[0], m[1], m[2], 0, 0, m[3], m[4], m[5], 0, 0, m[6], m[7], m[8], 0, 0, 0, 0, 0, 1, 0].join(' ');
}

/** FFmpeg filters for the same recipe (the picture must be RGB before them). */
export function ffmpegColor(recipe: ColorRecipe): string {
  const [rr, rg, rb, gr, gg, gb, br, bg, bb] = recipe.matrix;
  const mixer = `colorchannelmixer=rr=${rr}:rg=${rg}:rb=${rb}:gr=${gr}:gg=${gg}:gb=${gb}:br=${br}:bg=${bg}:bb=${bb}`;
  if (recipe.contrast === 1) return mixer;
  const c = recipe.contrast;
  const curve = `clip((val-127.5)*${c}+127.5,0,255)`;
  return `${mixer},lutrgb=r='${curve}':g='${curve}':b='${curve}'`;
}

/** Rounded-corner alpha for FFmpeg's geq (to be single-quoted): keeps alpha inside the rounded box. */
export function roundedAlpha(radiusPx: number): string {
  const r = Math.max(1, Math.round(radiusPx));
  const dx = `max(abs(X-W/2)-(W/2-${r}),0)`;
  const dy = `max(abs(Y-H/2)-(H/2-${r}),0)`;
  return `if(lte(hypot(${dx},${dy}),${r}),alpha(X,Y),0)`;
}

function round4(v: number): number {
  return Math.round(v * 10000) / 10000;
}
