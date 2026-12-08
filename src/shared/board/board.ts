import { formatTime } from '../project/resolution';
import type {
  BoardMoment,
  BoardPart,
  BoardPicture,
  BoardStep,
  BoardStepState,
  Project,
  ProjectBoard,
} from '../types/project';

/**
 * The board (P10): what a video is, filled in by you and your AI. One reader for both: anything
 * that comes in (the AI's set_board, a typed field) goes through `cleanBoard`, which keeps only
 * known fields, trims text and clamps numbers, so a bad value can't break the app or the file.
 */

const LIMITS = {
  text: 600,
  short: 120,
  words: 12,
  parts: 12,
  keep: 30,
  refs: 12,
  pictures: 8,
  pictureData: 200_000,
  steps: 12,
  notes: 2000,
  maxSec: 6 * 3600,
};

const STATES: readonly BoardStepState[] = ['next', 'later', 'review', 'done'];

/** True if the board has nothing in it. */
export function isEmptyBoard(board: ProjectBoard | undefined): boolean {
  if (!board) return true;
  const b = cleanBoard(board);
  return Object.keys(b).every((k) => k === 'updatedAt' || k === 'updatedBy');
}

/**
 * Reads a board from anywhere (the AI, the file, a form). Unknown fields are dropped, text is
 * trimmed and shortened, numbers are kept in range, empty parts are left out.
 */
export function cleanBoard(raw: unknown): ProjectBoard {
  const o = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const out: ProjectBoard = {};
  const goal = text(o['goal'], LIMITS.text);
  if (goal) out.goal = goal;
  const words = list(o['words'], LIMITS.words)
    .map((w) => text(w, 40))
    .filter((w): w is string => Boolean(w));
  if (words.length) out.words = [...new Set(words)];
  const target = o['target'];
  if (target && typeof target === 'object') {
    const t = target as Record<string, unknown>;
    const min = seconds(t['min']);
    const max = seconds(t['max']);
    if (min !== null || max !== null) {
      const a = min ?? max!;
      const b = max ?? min!;
      out.target = { min: Math.min(a, b), max: Math.max(a, b) };
    }
  }
  const story = list(o['story'], LIMITS.parts)
    .map((p): BoardPart | null => {
      const r = p && typeof p === 'object' ? (p as Record<string, unknown>) : {};
      const name = text(r['name'], 60);
      const sec = seconds(r['sec']);
      return name ? { name, sec: sec ?? 0 } : null;
    })
    .filter((p): p is BoardPart => p !== null);
  if (story.length) out.story = story;
  const keep = list(o['keep'], LIMITS.keep)
    .map((m): BoardMoment | null => {
      const r = m && typeof m === 'object' ? (m as Record<string, unknown>) : {};
      const at = seconds(r['at']);
      const note = text(r['note'], LIMITS.short) ?? '';
      if (at === null) return null;
      return { at, note, ...(r['by'] === 'you' ? { by: 'you' as const } : {}) };
    })
    .filter((m): m is BoardMoment => m !== null)
    .sort((a, b) => a.at - b.at);
  if (keep.length) out.keep = keep;
  const refs = list(o['refs'], LIMITS.refs)
    .map((r) => text(r, LIMITS.short))
    .filter((r): r is string => Boolean(r));
  if (refs.length) out.refs = refs;
  const pictures = list(o['pictures'], LIMITS.pictures)
    .map((p): BoardPicture | null => {
      const r = p && typeof p === 'object' ? (p as Record<string, unknown>) : {};
      const data = r['data'];
      if (typeof data !== 'string' || data.length > LIMITS.pictureData) return null;
      if (!/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(data)) return null;
      return { data, note: text(r['note'], LIMITS.short) ?? '' };
    })
    .filter((p): p is BoardPicture => p !== null);
  if (pictures.length) out.pictures = pictures;
  const look = text(o['look'], LIMITS.text);
  if (look) out.look = look;
  const sound = text(o['sound'], LIMITS.text);
  if (sound) out.sound = sound;
  const steps = list(o['steps'], LIMITS.steps)
    .map((s): BoardStep | null => {
      const r = s && typeof s === 'object' ? (s as Record<string, unknown>) : {};
      const title = text(r['title'], LIMITS.short);
      const state = STATES.includes(r['state'] as BoardStepState) ? (r['state'] as BoardStepState) : 'later';
      return title ? { title, state } : null;
    })
    .filter((s): s is BoardStep => s !== null);
  if (steps.length) out.steps = steps;
  const notes = text(o['notes'], LIMITS.notes);
  if (notes) out.notes = notes;
  const instead = o['instead'];
  if (instead && typeof instead === 'object') {
    const map: Record<string, string> = {};
    for (const [k, v] of Object.entries(instead as Record<string, unknown>).slice(0, 20)) {
      const key = text(k, LIMITS.short);
      const val = text(v, LIMITS.short);
      if (key && val) map[key] = val;
    }
    if (Object.keys(map).length) out.instead = map;
  }
  if (typeof o['updatedAt'] === 'string') out.updatedAt = o['updatedAt'].slice(0, 40);
  if (o['updatedBy'] === 'you' || o['updatedBy'] === 'ai') out.updatedBy = o['updatedBy'];
  return out;
}

/** One line of "Checked by DeskCut": something asked for that DeskCut can't do yet. */
export interface CheckedItem {
  asked: string;
  instead?: string;
}

/**
 * "Checked by DeskCut": what was asked for that DeskCut can't do yet. Comes from DeskCut's own
 * log (`requestedFeatures`, written when an AI edit was refused), never from typing, so nobody
 * can turn "can't do" into "will do". The AI may add what it will do instead.
 */
export function checkedByDeskCut(project: Pick<Project, 'requestedFeatures' | 'board'>): CheckedItem[] {
  const seen = new Set<string>();
  const out: CheckedItem[] = [];
  for (const f of [...(project.requestedFeatures ?? [])].reverse()) {
    const asked = f.text.trim();
    if (!asked || seen.has(asked.toLowerCase())) continue;
    seen.add(asked.toLowerCase());
    const instead = project.board?.instead?.[asked];
    out.push({ asked, ...(instead ? { instead } : {}) });
    if (out.length >= 8) break;
  }
  return out;
}

/** The board written out as edit.md: what the AI reads, and what you see in the project folder. */
export function boardToMarkdown(project: Pick<Project, 'name' | 'requestedFeatures' | 'board'>): string {
  const b = cleanBoard(project.board);
  const lines: string[] = [
    `# ${project.name}: edit.md`,
    '',
    '<!-- Written by DeskCut from the board. Edit the board in DeskCut; changes here are not read back. -->',
    '',
  ];
  const section = (title: string, body: string[]): void => {
    if (body.length === 0) return;
    lines.push(`## ${title}`, ...body, '');
  };
  section('Goal', b.goal ? [b.goal] : []);
  section('Mood', b.words?.length ? [b.words.join(', ')] : []);
  section('Length', b.target ? [`${formatTime(b.target.min)} to ${formatTime(b.target.max)}`] : []);
  section(
    'Story',
    (b.story ?? []).map((p, i) => `${i + 1}. ${p.name}${p.sec > 0 ? ` (${formatTime(p.sec)})` : ''}`),
  );
  section(
    'Must keep',
    (b.keep ?? []).map((m) => `- ${formatTime(m.at)} ${m.note}${m.by === 'you' ? ' (added by you)' : ''}`),
  );
  section('References', [
    ...(b.refs ?? []).map((r) => `- ${r}`),
    ...(b.pictures ?? []).map((p) => `- (picture) ${p.note || 'no note'}`),
  ]);
  section('Look', b.look ? [b.look] : []);
  section('Sound', b.sound ? [b.sound] : []);
  const mark: Record<BoardStepState, string> = { done: 'x', review: '~', next: ' ', later: ' ' };
  section(
    'Steps',
    (b.steps ?? []).map(
      (s) =>
        `- [${mark[s.state]}] ${s.title}${s.state === 'review' ? ' (waiting for review)' : s.state === 'next' ? ' (next)' : ''}`,
    ),
  );
  section(
    "Can't do yet (checked by DeskCut)",
    checkedByDeskCut(project).map((c) => `- ${c.asked}${c.instead ? ` -> ${c.instead}` : ''}`),
  );
  section('Notes', b.notes ? [b.notes] : []);
  return `${lines.join('\n').trimEnd()}\n`;
}

function text(value: unknown, max: number): string | undefined {
  if (typeof value !== 'string') return undefined;
  const t = value.replace(/\s+\n/g, '\n').trim();
  return t ? t.slice(0, max) : undefined;
}

function list(value: unknown, max: number): unknown[] {
  return Array.isArray(value) ? value.slice(0, max) : [];
}

function seconds(value: unknown): number | null {
  const n = typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : NaN;
  if (!Number.isFinite(n)) return null;
  return Math.round(Math.min(Math.max(n, 0), LIMITS.maxSec) * 100) / 100;
}
