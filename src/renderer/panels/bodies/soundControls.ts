import { SetClipSound } from '@shared/commands/clipCommands';
import type { Clip } from '@shared/types/project';
import { h } from '../../core/dom';
import type { AppContext } from '../../state/AppContext';
import { chips, switchRow } from './styleWidgets';

type Fade = 'none' | 'in' | 'out' | 'both';

const FADES: ReadonlyArray<[Fade, string]> = [
  ['both', 'In & out'],
  ['in', 'In'],
  ['out', 'Out'],
  ['none', 'None'],
];

/** Fades set from the panel last this long; the AI can pick other lengths. */
export const PANEL_FADE_SEC = 1;

export function fadeOf(clip: Clip): Fade {
  const i = (clip.fadeInSec ?? 0) > 0;
  const o = (clip.fadeOutSec ?? 0) > 0;
  return i && o ? 'both' : i ? 'in' : o ? 'out' : 'none';
}

/** Fade chips: sets 1 s fades (keeps a longer fade the AI chose, when it stays on). */
export function fadeChips(ctx: AppContext, clip: Clip, disabled: boolean): HTMLElement {
  return h(
    'div',
    { class: 'dc-sound__field' },
    h('span', { class: 'dc-clip__label' }, 'Fade'),
    chips(
      'Fade',
      FADES,
      fadeOf(clip),
      (f) =>
        void ctx.actions.execute(
          new SetClipSound(clip.id, {
            fadeInSec: f === 'in' || f === 'both' ? clip.fadeInSec || PANEL_FADE_SEC : 0,
            fadeOutSec: f === 'out' || f === 'both' ? clip.fadeOutSec || PANEL_FADE_SEC : 0,
          }),
        ),
      disabled,
    ),
  );
}

export function duckSwitch(ctx: AppContext, clip: Clip, disabled: boolean): HTMLElement {
  return switchRow(
    'Lower it when someone talks',
    clip.duck === true,
    (on) => void ctx.actions.execute(new SetClipSound(clip.id, { duck: on })),
    disabled,
  );
}

export function denoiseSwitch(ctx: AppContext, clip: Clip, disabled: boolean): HTMLElement {
  return h(
    'div',
    { class: 'dc-sound__field' },
    switchRow(
      'Clean up background noise',
      clip.denoise === true,
      (on) => void ctx.actions.execute(new SetClipSound(clip.id, { denoise: on })),
      disabled,
    ),
    h(
      'span',
      { class: 'dc-clip__soon' },
      'Best for mic rows. Fans, hiss and hum are taken out of the exported file; the preview plays the original.',
    ),
  );
}
