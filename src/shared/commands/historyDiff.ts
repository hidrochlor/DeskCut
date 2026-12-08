import type { Clip, Version } from '../types/project';
import { clipEnd } from '../timeline/timeline';
import type { Span } from '../timeline/placement';
import type { HistoryEntry } from './history';

/**
 * Where a history step changed the timeline: the time spans of every clip it added, removed or
 * changed (before and after), in the version that changed, merged and sorted. Shown on the
 * timeline when you click a step in History. Empty when only the list of versions changed.
 */
export function changedSpans(entry: Pick<HistoryEntry, 'before' | 'after'>): {
  versionId: string | null;
  spans: Span[];
} {
  for (const after of entry.after) {
    const before = entry.before.find((v) => v.id === after.id);
    if (!before || before === after) continue;
    const spans = diffVersion(before, after);
    if (spans.length > 0) return { versionId: after.id, spans };
  }
  return { versionId: null, spans: [] };
}

function diffVersion(before: Version, after: Version): Span[] {
  const old = clipsById(before);
  const now = clipsById(after);
  const spans: Span[] = [];
  const add = (c: Clip): void => {
    spans.push({ from: c.startSec, to: Math.max(clipEnd(c), c.startSec + 0.05) });
  };
  for (const [id, c] of now) {
    const prev = old.get(id);
    if (!prev) add(c);
    else if (prev !== c && JSON.stringify(prev) !== JSON.stringify(c)) {
      add(prev);
      add(c);
    }
  }
  for (const [id, c] of old) if (!now.has(id)) add(c);
  // Transitions keep their own time.
  const tOld = new Map(before.transitions.map((t) => [t.id, t]));
  for (const t of after.transitions) {
    const p = tOld.get(t.id);
    if (!p || JSON.stringify(p) !== JSON.stringify(t))
      spans.push({ from: t.atSec - t.durationSec / 2, to: t.atSec + t.durationSec / 2 });
  }
  return merge(spans);
}

function clipsById(version: Version): Map<string, Clip> {
  const out = new Map<string, Clip>();
  for (const row of version.rows) for (const c of row.clips) out.set(c.id, c);
  return out;
}

function merge(spans: Span[]): Span[] {
  const sorted = spans.map((s) => ({ from: Math.max(0, s.from), to: s.to })).sort((a, b) => a.from - b.from);
  const out: Span[] = [];
  for (const s of sorted) {
    const last = out[out.length - 1];
    if (last && s.from <= last.to + 1e-6) last.to = Math.max(last.to, s.to);
    else out.push({ ...s });
  }
  return out;
}
