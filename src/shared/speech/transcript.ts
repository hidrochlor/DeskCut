import { clipDuration, clipEnd, sortClips } from '../timeline/timeline';
import type { MediaItem, Row, Version } from '../types/project';

/** One spoken word, in seconds of its own file (not the timeline). */
export interface Word {
  t0: number;
  t1: number;
  w: string;
}

/** What was said in one media file. Cached next to its thumbnail and waveform. */
export interface Transcript {
  schemaVersion: 1;
  /** Language the engine heard, e.g. "en", "de". */
  language: string;
  model: SpeechModel;
  words: Word[];
}

export type SpeechModel = 'base' | 'small';

export const SPEECH_MODELS: ReadonlyArray<{ id: SpeechModel; label: string; sizeMb: number; note: string }> =
  [
    {
      id: 'base',
      label: 'Fast',
      sizeMb: 142,
      note: 'Good for clear speech. About 1–2 minutes per 10 minutes of talk.',
    },
    { id: 'small', label: 'Better', sizeMb: 466, note: 'Fewer mistakes, about 3× slower.' },
  ];

/** "auto" lets the engine guess; otherwise a two-letter code. */
export const SPEECH_LANGUAGES: ReadonlyArray<[string, string]> = [
  ['auto', 'Detect'],
  ['en', 'English'],
  ['de', 'German'],
  ['fr', 'French'],
  ['es', 'Spanish'],
  ['it', 'Italian'],
  ['pt', 'Portuguese'],
  ['nl', 'Dutch'],
  ['pl', 'Polish'],
  ['tr', 'Turkish'],
];

export function isSpeechLanguage(value: unknown): value is string {
  return typeof value === 'string' && SPEECH_LANGUAGES.some(([code]) => code === value);
}

/** Sounds the engine writes down that aren't words: [BLANK_AUDIO], (music), ♪ … */
const NOT_SPEECH = /^[[(*♪].*[\])*♪]$|^♪+$/u;

/**
 * Reads whisper.cpp's JSON (`-oj -ml 1 -sow`: one segment per word, offsets in ms).
 * A segment that doesn't start with a space continues the previous word ("don" + "'t").
 */
export function parseWhisperJson(raw: unknown): { language: string; words: Word[] } {
  const data = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const result = (data['result'] ?? {}) as Record<string, unknown>;
  const language = typeof result['language'] === 'string' ? result['language'] : 'auto';
  const segments = Array.isArray(data['transcription']) ? data['transcription'] : [];
  const words: Word[] = [];
  for (const seg of segments as Array<Record<string, unknown>>) {
    const text = typeof seg?.['text'] === 'string' ? seg['text'] : '';
    const offsets = (seg?.['offsets'] ?? {}) as Record<string, unknown>;
    const from = Number(offsets['from']);
    const to = Number(offsets['to']);
    if (!text.trim() || !Number.isFinite(from) || !Number.isFinite(to)) continue;
    const t0 = Math.max(0, from / 1000);
    const t1 = Math.max(t0, to / 1000);
    const last = words.at(-1);
    if (last && !/^\s/.test(text) && t0 - last.t1 < 0.05) {
      last.w += text.trim();
      last.t1 = t1;
      continue;
    }
    for (const part of text.trim().split(/\s+/)) words.push({ t0, t1, w: part });
  }
  return { language, words: words.filter((w) => !NOT_SPEECH.test(w.w)) };
}

/** Checks a cached transcript file; null when it's broken or from an older format. */
export function readTranscript(raw: unknown): Transcript | null {
  if (!raw || typeof raw !== 'object') return null;
  const t = raw as Partial<Transcript>;
  if (t.schemaVersion !== 1 || !Array.isArray(t.words) || typeof t.language !== 'string') return null;
  if (t.model !== 'base' && t.model !== 'small') return null;
  const words = t.words.filter(
    (w): w is Word =>
      !!w && typeof w.w === 'string' && Number.isFinite(w.t0) && Number.isFinite(w.t1) && w.t1 >= w.t0,
  );
  return { schemaVersion: 1, language: t.language, model: t.model, words };
}

/** A caption line on the timeline. */
export interface Phrase {
  start: number;
  end: number;
  text: string;
}

export interface PhraseRules {
  maxWords: number;
  maxSec: number;
  maxChars: number;
  /** A pause this long starts a new line. */
  gapSec: number;
}

export const PHRASE_RULES: PhraseRules = { maxWords: 6, maxSec: 3, maxChars: 32, gapSec: 0.6 };

/** Groups words into short caption lines: breaks at pauses, sentence ends and length limits. */
export function phrasesFrom(words: readonly Word[], rules: PhraseRules = PHRASE_RULES): Phrase[] {
  const out: Phrase[] = [];
  let line: Word[] = [];
  const flush = (): void => {
    if (line.length === 0) return;
    out.push({ start: line[0]!.t0, end: line.at(-1)!.t1, text: line.map((w) => w.w).join(' ') });
    line = [];
  };
  for (const word of words) {
    const prev = line.at(-1);
    if (prev) {
      const chars = line.reduce((n, w) => n + w.w.length + 1, 0) + word.w.length;
      if (
        word.t0 - prev.t1 >= rules.gapSec ||
        line.length >= rules.maxWords ||
        word.t1 - line[0]!.t0 > rules.maxSec ||
        chars > rules.maxChars ||
        /[.!?…]$/.test(prev.w)
      )
        flush();
    }
    line.push(word);
  }
  flush();
  return out;
}

/** Rows whose sound can be written down: sound rows, and picture rows with sound in them. */
export function speechRows(version: Version, media: readonly MediaItem[]): Row[] {
  const byId = new Map(media.map((m) => [m.id, m]));
  return version.rows.filter(
    (row) =>
      row.kind !== 'text' &&
      row.clips.some((c) => {
        const item = c.mediaId ? byId.get(c.mediaId) : undefined;
        if (!item) return false;
        if (row.kind === 'sound') return true;
        return item.kind === 'video' && item.info?.hasAudio !== false;
      }),
  );
}

/** Media files a row plays, in timeline order, each once. */
export function rowMedia(row: Row, media: readonly MediaItem[]): MediaItem[] {
  const byId = new Map(media.map((m) => [m.id, m]));
  const seen = new Set<string>();
  const out: MediaItem[] = [];
  for (const clip of sortClips(row.clips)) {
    const item = clip.mediaId ? byId.get(clip.mediaId) : undefined;
    if (!item || seen.has(item.id)) continue;
    seen.add(item.id);
    out.push(item);
  }
  return out;
}

/**
 * Caption lines for a row, on timeline time: each clip shows the words said in the part of
 * its file it uses. Lines never run past the clip they belong to.
 */
export function phrasesForRow(
  row: Row,
  transcriptOf: (mediaId: string) => Transcript | null,
  rules: PhraseRules = PHRASE_RULES,
): Phrase[] {
  const out: Phrase[] = [];
  for (const clip of sortClips(row.clips)) {
    const transcript = clip.mediaId ? transcriptOf(clip.mediaId) : null;
    if (!transcript || clipDuration(clip) <= 0) continue;
    const shift = clip.startSec - clip.inSec;
    const words = transcript.words
      .filter((w) => (w.t0 + w.t1) / 2 >= clip.inSec && (w.t0 + w.t1) / 2 < clip.outSec)
      .map((w) => ({
        w: w.w,
        t0: Math.max(clip.startSec, w.t0 + shift),
        t1: Math.min(clipEnd(clip), w.t1 + shift),
      }));
    out.push(...phrasesFrom(words, rules));
  }
  return tidy(out);
}

/** Lines are at least 0.3 s long, don't overlap, and rounded to milliseconds. */
function tidy(phrases: Phrase[]): Phrase[] {
  const out: Phrase[] = [];
  for (const p of phrases.sort((a, b) => a.start - b.start)) {
    const prev = out.at(-1);
    const start = Math.max(p.start, prev ? prev.end : 0);
    const end = Math.max(p.end, start + 0.3);
    if (prev && start >= end) continue;
    out.push({ start: round(start), end: round(end), text: p.text });
  }
  // Stretched short lines could now overlap the next one.
  for (let i = 0; i < out.length - 1; i++) out[i]!.end = Math.min(out[i]!.end, out[i + 1]!.start);
  return out.filter((p) => p.end - p.start >= 0.05);
}

function round(t: number): number {
  return Math.round(t * 1000) / 1000;
}
