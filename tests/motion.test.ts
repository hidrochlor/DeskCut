import { describe, expect, it } from 'vitest';
import { ease, evalMotion } from '../src/shared/motion/evalMotion';
import { REST, type MotionSpec } from '../src/shared/motion/MotionSpec';
import { parseMotionSpec } from '../src/shared/motion/parseMotionSpec';

const FLY: MotionSpec = {
  id: 'fly',
  name: 'Fly',
  in: { dur: 0.5, ease: 'linear', from: { x: 1, opacity: 0 }, to: {} },
  out: { dur: 0.4, ease: 'linear', from: {}, to: { x: -1, y: -1, scale: 0.5 } },
};

describe('evalMotion', () => {
  it('runs from the start pose to rest, channels left out stay at rest', () => {
    expect(evalMotion(FLY, 'in', 0)).toEqual({ ...REST, x: 1, opacity: 0 });
    expect(evalMotion(FLY, 'in', 0.5)).toEqual({ ...REST, x: 0.5, opacity: 0.5 });
    expect(evalMotion(FLY, 'in', 1)).toEqual(REST);
  });
  it('runs from rest to the end pose when leaving', () => {
    expect(evalMotion(FLY, 'out', 1)).toEqual({ ...REST, x: -1, y: -1, scale: 0.5 });
  });
  it('clamps progress and treats a missing phase as rest', () => {
    expect(evalMotion(FLY, 'in', 7)).toEqual(REST);
    expect(evalMotion({ id: 'a', name: 'a' }, 'out', 0.3)).toEqual(REST);
  });
  it('eases start at 0 and end at 1', () => {
    for (const e of ['linear', 'in', 'out', 'inOut', 'outBack', 'inBack'] as const) {
      expect(ease(e, 0)).toBeCloseTo(0);
      expect(ease(e, 1)).toBeCloseTo(1);
    }
  });
});

describe('parseMotionSpec', () => {
  it('accepts a good spec and makes an id from the name', () => {
    const { spec, issues } = parseMotionSpec({
      name: 'Morph in right',
      in: { dur: 0.5, ease: 'outBack', from: { x: 1, scale: 0.6, opacity: 0.2 }, to: {} },
    });
    expect(issues).toEqual([]);
    expect(spec?.id).toBe('morph-in-right');
    expect(spec?.in?.ease).toBe('outBack');
  });
  it('limits numbers and reports unknown channels, bad ease and long durations', () => {
    const { spec, issues } = parseMotionSpec({
      name: 'x',
      in: { dur: 99, ease: 'wobble', from: { x: 50, shake: 1, opacity: 'a' }, to: {} },
    });
    expect(spec?.in).toEqual({ dur: 3, ease: 'out', from: { x: 2 }, to: {} });
    expect(issues.length).toBe(5);
  });
  it('refuses channels the renderers cannot both do yet', () => {
    const { spec, issues } = parseMotionSpec({ name: 'b', in: { from: { blur: 0.05, x: 1 }, to: {} } });
    expect(spec?.in?.from).toEqual({ x: 1 });
    expect(issues[0]).toMatch(/blur is not available yet/);
  });
  it('rejects junk without throwing', () => {
    for (const junk of [null, 5, 'x', [], {}, { name: 'a' }, { name: 'a', in: { from: {}, to: {} } }])
      expect(parseMotionSpec(junk).spec).toBeNull();
  });
  it('never lets code or expressions through', () => {
    const { spec } = parseMotionSpec({
      name: 'evil',
      in: { dur: 1, from: { x: 'W*t' }, to: { x: 1 } },
    });
    expect(spec?.in?.from).toEqual({});
  });
});
