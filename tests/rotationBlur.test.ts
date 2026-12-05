// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { motionFilters, type MotionClip } from '../src/main/export/motionFilters';
import { cleanKeys, keyPoseAt } from '../src/shared/motion/keyframes';

const base: MotionClip = {
  label: 'v1',
  id: 'm1',
  current: 'bg',
  fps: 30,
  frame: { width: 1920, height: 1080 },
  rest: { w: 1920, h: 1080, x: 0, y: 0 },
  startSec: 2,
  endSec: 6,
  windows: [],
};

describe('rotation and blur keyframes (P9 step 4)', () => {
  it('are kept and interpolated like the other channels', () => {
    const keys = cleanKeys(
      [
        { t: 0, pose: { rotation: 0, blur: 0.04 } },
        { t: 2, pose: { rotation: 400, blur: 0 }, ease: 'linear' },
      ],
      4,
    );
    expect(keys[1]!.pose).toEqual({ rotation: 360, blur: 0 });
    expect(keyPoseAt(keys, 1)).toMatchObject({ rotation: 180, blur: 0.02 });
  });

  it('export: blur by sendcmd when it changes, then turned on a square that fits any angle', () => {
    const { filters } = motionFilters({
      ...base,
      keys: [
        { t: 0, pose: { blur: 0.02, rotation: 0 } },
        { t: 4, pose: { blur: 0, rotation: 90 }, ease: 'linear' },
      ],
    });
    const chain = filters.join(';');
    expect(chain).toContain("sendcmd=c='2 gblur@m1b0 sigma 21.6;");
    expect(chain).toContain('gblur@m1b0=sigma=21.6');
    expect(chain).toMatch(/rotate=a='.*\*PI\/180':ow=2204:oh=2204:c=none/);
  });

  it('export: nothing extra when a clip neither turns nor blurs; a fixed blur needs no commands', () => {
    const plain = motionFilters({ ...base, keys: [{ t: 0, pose: { scale: 1.1 } }] }).filters.join(';');
    expect(plain).not.toContain('rotate=');
    expect(plain).not.toContain('gblur');
    const fixed = motionFilters({ ...base, keys: [{ t: 0, pose: { blur: 0.01, scale: 2 } }] }).filters.join(
      ';',
    );
    // The blur is applied before sizing, so it's divided by the size: 0.01 × 1080 / 2.
    expect(fixed).toContain('gblur@m1b0=sigma=5.4');
    expect(fixed).not.toContain('sendcmd');
  });

  it('export: text turns about its own centre, not the frame’s', () => {
    const { filters } = motionFilters({
      ...base,
      keys: [{ t: 0, pose: { rotation: 90 } }],
      pivot: { x: 0, y: 300 },
    });
    const overlay = filters.find((f) => f.includes('overlay='))!;
    const x = /x='([^']+)'/.exec(overlay)![1]!;
    // At 90° clockwise a pivot 300 px below the centre means the picture's centre moves by
    // s·(d − R·d) = (0 − (−300), 300 − 0) = (+300, +300).
    const value = Function(
      'overlay_w',
      't',
      'cos',
      'sin',
      'PI',
      'iff',
      'lt',
      `return ${x.replace(/if\(/g, 'iff(')};`,
    )(
      0,
      3,
      Math.cos,
      Math.sin,
      Math.PI,
      (c: boolean, a: number, b: number) => (c ? a : b),
      (a: number, b: number) => a < b,
    );
    expect(value).toBeCloseTo(960 + 300, 3);
  });
});
