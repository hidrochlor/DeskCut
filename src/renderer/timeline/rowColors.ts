import { mainRow } from '@shared/timeline/placement';
import type { Row, Version } from '@shared/types/project';

/** Colours of one row: the bar in Layers and the clips on the timeline (screens 3 and 12). */
export interface RowColors {
  /** Bar in Layers, clip border. */
  line: string;
  /** Clip fill. */
  fill: string;
  /** Every other clip on the row, so neighbouring clips are easy to tell apart. */
  altLine: string;
  altFill: string;
  /** Clip name. */
  text: string;
}

const c = (line: string, fill: string, altLine: string, altFill: string, text = '#ECECEF'): RowColors => ({
  line,
  fill,
  altLine,
  altFill,
  text,
});

/** Picture rows, counted from the bottom (Video 1 first). */
const VIDEO: RowColors[] = [
  c('#4A5A8A', '#2E3A5C', '#3E6E85', '#22404F'),
  c('#3E6E73', '#1C2F33', '#4C7F84', '#21383C', '#CFE6E9'),
  c('#6A5A8A', '#352E4A', '#7A6A9A', '#3D3554'),
  c('#8A5A6A', '#4A2E38', '#9A6A7A', '#543540'),
];
const TEXT: RowColors[] = [c('#8A6B3A', '#4A3B26', '#9A7B4A', '#54432C')];
/** Sound rows, counted from the top. */
const SOUND: RowColors[] = [
  c('#44704F', '#23362A', '#548060', '#2A4032'),
  c('#5E5390', '#3B3355', '#6E63A0', '#433A60', '#D9CCFF'),
  c('#5A5A64', '#2A2A30', '#6A6A74', '#323238'),
];

export function rowColors(version: Version, row: Row): RowColors {
  const same = version.rows.filter((r) => r.kind === row.kind);
  if (row.kind === 'sound') return SOUND[same.indexOf(row) % SOUND.length]!;
  const fromBottom = same.length - 1 - same.indexOf(row);
  const palette = row.kind === 'text' ? TEXT : VIDEO;
  return palette[fromBottom % palette.length]!;
}

/** Main: the video row whose clips make up the story, the bottom-most one. Drawn taller. */
export function mainVideoRow(version: Version): Row | undefined {
  return mainRow(version) ?? undefined;
}
