import {
  ANIMATED_CHANNELS,
  CHANNELS,
  EASES,
  LIMITS,
  MAX_PHASE_SECONDS,
  MIN_PHASE_SECONDS,
  type Channel,
  type Ease,
  type MotionPhase,
  type MotionSpec,
  type Pose,
} from './MotionSpec';

export interface ParsedMotion {
  /** The cleaned spec, or null when nothing usable was in there. */
  spec: MotionSpec | null;
  /** Plain-words notes about what was changed or ignored. */
  issues: string[];
}

const ID = /^[a-z0-9-]{1,40}$/;
const isObject = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v);

function slug(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
}

function readPose(raw: unknown, where: string, issues: string[]): Partial<Pose> {
  const out: Partial<Pose> = {};
  if (raw === undefined) return out;
  if (!isObject(raw)) {
    issues.push(`${where} should be an object of channels; ignored.`);
    return out;
  }
  for (const [key, value] of Object.entries(raw)) {
    if (!(CHANNELS as string[]).includes(key)) {
      issues.push(`${where}.${key} is not a channel DeskCut knows (${CHANNELS.join(', ')}); ignored.`);
      continue;
    }
    if (!ANIMATED_CHANNELS.includes(key as Channel)) {
      issues.push(`${where}.${key} is not available yet (use ${ANIMATED_CHANNELS.join(', ')}); ignored.`);
      continue;
    }
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      issues.push(`${where}.${key} should be a number; ignored.`);
      continue;
    }
    const [lo, hi] = LIMITS[key as Channel];
    const clamped = Math.min(hi, Math.max(lo, value));
    if (clamped !== value) issues.push(`${where}.${key} was ${value}; limited to ${clamped}.`);
    out[key as Channel] = clamped;
  }
  return out;
}

function readPhase(raw: unknown, name: string, issues: string[]): MotionPhase | undefined {
  if (raw === undefined) return undefined;
  if (!isObject(raw)) {
    issues.push(`"${name}" should be an object; ignored.`);
    return undefined;
  }
  const wanted = typeof raw['dur'] === 'number' && Number.isFinite(raw['dur']) ? raw['dur'] : 0.5;
  const dur = Math.min(MAX_PHASE_SECONDS, Math.max(MIN_PHASE_SECONDS, wanted));
  if (dur !== wanted) issues.push(`"${name}.dur" was ${wanted}s; limited to ${dur}s.`);
  const easeName = raw['ease'];
  const ease: Ease = EASES.includes(easeName as Ease) ? (easeName as Ease) : 'out';
  if (easeName !== undefined && ease !== easeName)
    issues.push(`"${name}.ease" must be one of ${EASES.join(', ')}; used "${ease}".`);
  const from = readPose(raw['from'], `${name}.from`, issues);
  const to = readPose(raw['to'], `${name}.to`, issues);
  if (!Object.keys(from).length && !Object.keys(to).length) {
    issues.push(`"${name}" changes nothing; ignored.`);
    return undefined;
  }
  return { dur, ease, from, to };
}

/** Reads a motion spec from untrusted data (the AI, or a project file). Never throws. */
export function parseMotionSpec(raw: unknown): ParsedMotion {
  const issues: string[] = [];
  if (!isObject(raw))
    return { spec: null, issues: ['A motion should be an object with a name and an "in" and/or "out".'] };
  const name = (typeof raw['name'] === 'string' ? raw['name'].trim() : '').slice(0, 60);
  const wantedId = typeof raw['id'] === 'string' ? raw['id'] : '';
  const id = ID.test(wantedId) ? wantedId : slug(name || wantedId);
  if (!id) issues.push('A motion needs a name.');
  const inPhase = readPhase(raw['in'], 'in', issues);
  const outPhase = readPhase(raw['out'], 'out', issues);
  if (!inPhase && !outPhase) {
    issues.push('A motion needs an "in" and/or an "out" that changes something.');
    return { spec: null, issues };
  }
  if (!id) return { spec: null, issues };
  return {
    spec: {
      id,
      name: name || id,
      ...(inPhase ? { in: inPhase } : {}),
      ...(outPhase ? { out: outPhase } : {}),
    },
    issues,
  };
}
