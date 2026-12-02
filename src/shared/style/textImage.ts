import { resolutionFor } from '../project/resolution';
import type { AspectRatio, Clip, ProjectSettings } from '../types/project';
import { hash, type Style, type TextKind } from './brandKit';

/**
 * Text clips are drawn once as transparent PNG pictures (same drawing for preview, export and
 * the AI's still frames), cached by a key made from everything that changes how they look.
 */
export interface TextImageSpec {
  text: string;
  kind: TextKind;
  style: Style;
  width: number;
  height: number;
}

/** Bump when the drawing changes, so old cached pictures aren't reused. */
const DRAWING_VERSION = 1;

export function textSpec(
  clip: Clip,
  style: Style,
  settings: ProjectSettings,
  aspect: AspectRatio,
): TextImageSpec {
  const { width, height } = resolutionFor(settings, aspect);
  return { text: clip.text ?? '', kind: clip.textKind ?? 'title', style, width, height };
}

export function textImageKey(spec: TextImageSpec): string {
  return `txt-${hash(JSON.stringify([DRAWING_VERSION, spec]))}`;
}

export const TEXT_KEY = /^txt-[0-9a-f]{8}$/;
