import type { Recipe } from './recipe';

/**
 * Recipes that ship with DeskCut. They are also the worked examples the AI reads in
 * deskcut://recipes, so each one shows a different part of the format.
 */
export const BUILTIN_RECIPES: readonly Recipe[] = [
  {
    id: 'reveal',
    name: 'Reveal',
    description: 'The clip wipes in from the left over a second, starting at a moment you pick.',
    source: 'builtin',
    params: [
      { name: 'clip', kind: 'clip', label: 'Clip' },
      { name: 'at', kind: 'time', label: 'Start of the wipe' },
      { name: 'length', kind: 'number', label: 'Seconds', default: 1 },
    ],
    steps: [
      {
        op: 'set_mask',
        clip: '{{clip}}',
        mask: {
          kind: 'edge',
          angle: 270,
          feather: 0.04,
          frames: [
            { time: '{{at}}', at: 1 },
            { time: '{{at+length}}', at: 0, ease: 'out' },
          ],
        },
      },
    ],
  },
  {
    id: 'title-behind-horizon',
    name: 'Title from behind the horizon',
    description:
      'A title rises from behind the land: the shot is copied above the title and the copy keeps only what is below the horizon, so the words come up out of it.',
    source: 'builtin',
    params: [
      { name: 'clip', kind: 'clip', label: 'The landscape shot' },
      { name: 'text', kind: 'text', label: 'Title text' },
      { name: 'at', kind: 'time', label: 'When it rises' },
      { name: 'horizon', kind: 'number', label: 'Horizon (0 top … 1 bottom)', default: 0.55 },
      { name: 'length', kind: 'number', label: 'Seconds on screen', default: 4 },
    ],
    steps: [
      {
        op: 'add_text',
        id: '{{new:title}}',
        text: '{{text}}',
        kind: 'title',
        start: '{{at}}',
        length: '{{length}}',
      },
      // The copy goes on a row right above the title's row, so it covers the title's lower part.
      { op: 'duplicate_clip', clip: '{{clip}}', above: '{{new:title}}', id: '{{new:cover}}' },
      {
        op: 'set_mask',
        clip: '{{new:cover}}',
        mask: { kind: 'edge', angle: 180, at: '{{horizon}}', feather: 0.06 },
      },
      {
        op: 'set_keyframes',
        clip: '{{new:title}}',
        frames: [
          { at: '{{at}}', y: 0.18, opacity: 0 },
          { at: '{{at+1.2}}', y: 0, opacity: 1, ease: 'out' },
        ],
      },
    ],
  },
  {
    id: 'ken-burns',
    name: 'Ken Burns',
    description: 'A slow push in across the whole clip: good on photos and still shots.',
    source: 'builtin',
    params: [
      { name: 'clip', kind: 'clip', label: 'Clip' },
      { name: 'zoom', kind: 'number', label: 'End size (1 = normal)', default: 1.15 },
    ],
    steps: [
      {
        op: 'set_keyframes',
        clip: '{{clip}}',
        frames: [
          { at: '{{clip.start}}', scale: 1, x: 0 },
          { at: '{{clip.end}}', scale: '{{zoom}}', x: -0.03, ease: 'linear' },
        ],
      },
    ],
  },
  {
    id: 'lower-third',
    name: 'Lower third',
    description: 'A name line slides in from the left at the bottom, stays, and slides back out.',
    source: 'builtin',
    params: [
      { name: 'text', kind: 'text', label: 'Words (e.g. a name)' },
      { name: 'at', kind: 'time', label: 'When it appears' },
      { name: 'length', kind: 'number', label: 'Seconds on screen', default: 4 },
    ],
    steps: [
      {
        op: 'add_text',
        id: '{{new:line}}',
        text: '{{text}}',
        kind: 'caption',
        start: '{{at}}',
        length: '{{length}}',
      },
      {
        op: 'set_keyframes',
        clip: '{{new:line}}',
        frames: [
          { at: '{{at}}', x: -0.7 },
          { at: '{{at+0.5}}', x: 0, ease: 'out' },
          { at: '{{at+length-0.5}}', x: 0 },
          { at: '{{at+length}}', x: -0.7, ease: 'in' },
        ],
      },
    ],
  },
];

export function findBuiltinRecipe(id: string): Recipe | undefined {
  return BUILTIN_RECIPES.find((r) => r.id === id);
}
