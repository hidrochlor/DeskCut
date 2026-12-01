import { describe, expect, it } from 'vitest';
import { createRow } from '@shared/project/createProject';
import { CORNER_TRANSFORM, pictureBox, snapPosition } from '@shared/timeline/geometry';
import {
  clipAt,
  DEFAULT_TRANSFORM,
  nearestFreeStart,
  snap,
  snapPoints,
  versionDuration,
} from '@shared/timeline/timeline';
import type { Clip, Row, Version } from '@shared/types/project';
import { MEDIA } from './helpers/project';

const clip = (id: string, startSec: number, length: number): Clip => ({
  id,
  mediaId: 'm-video',
  startSec,
  inSec: 0,
  outSec: length,
});
const rowWith = (...clips: Clip[]): Row => ({ ...createRow('video', 'V'), clips });

describe('timeline helpers', () => {
  it('finds the clip under a time (start included, end excluded)', () => {
    const row = rowWith(clip('a', 0, 5), clip('b', 5, 5));
    expect(clipAt(row, 0)?.id).toBe('a');
    expect(clipAt(row, 4.99)?.id).toBe('a');
    expect(clipAt(row, 5)?.id).toBe('b');
    expect(clipAt(row, 10)).toBeNull();
  });

  it('nearestFreeStart keeps a free spot and moves off a taken one', () => {
    const row = rowWith(clip('a', 0, 5), clip('b', 10, 5));
    expect(nearestFreeStart(row, 5, 5)).toBe(5); // the gap fits exactly
    expect(nearestFreeStart(row, 3, 2)).toBe(5); // inside "a": nearest is right after it
    expect(nearestFreeStart(row, 11, 8)).toBe(15); // too long for the gap: after "b"
    expect(nearestFreeStart(row, 2, 5, 'a')).toBe(2); // ignoring itself
  });

  it('version length is where the last clip ends', () => {
    const version = { rows: [rowWith(clip('a', 2, 3)), rowWith(clip('b', 1, 10))] } as Version;
    expect(versionDuration(version)).toBe(11);
  });

  it('snaps to the nearest point within the threshold only', () => {
    const version = { rows: [rowWith(clip('a', 0, 5))] } as Version;
    const points = snapPoints(version, 7.5);
    expect(snap(5.1, points, 0.2)).toBe(5);
    expect(snap(7.4, points, 0.2)).toBe(7.5);
    expect(snap(6.2, points, 0.2)).toBe(6.2);
  });
});

describe('picture geometry', () => {
  const [landscape, portrait] = MEDIA;

  it('fits a picture inside the frame without cropping', () => {
    expect(pictureBox(landscape, '16:9', DEFAULT_TRANSFORM)).toEqual({
      left: 0,
      top: 0,
      width: 1,
      height: 1,
    });
    // A phone video in a 16:9 frame: full height, bars at the sides.
    const box = pictureBox(portrait, '16:9', DEFAULT_TRANSFORM);
    expect(box.height).toBe(1);
    expect(box.width).toBeCloseTo(9 / 16 / (16 / 9));
    expect(box.left + box.width / 2).toBeCloseTo(0.5);
  });

  it('scales from the centre point given by the transform', () => {
    const box = pictureBox(landscape, '16:9', CORNER_TRANSFORM);
    expect(box.width).toBeCloseTo(0.3);
    expect(box.left + box.width / 2).toBeCloseTo(CORNER_TRANSFORM.x);
  });

  it('snap positions keep the picture inside the frame', () => {
    const size = { width: 0.3, height: 0.3 };
    expect(snapPosition(0, size)).toEqual({ x: 0.03 + 0.15, y: 0.03 + 0.15 });
    expect(snapPosition(4, size)).toEqual({ x: 0.5, y: 0.5 });
    expect(snapPosition(8, size).x).toBeCloseTo(1 - 0.03 - 0.15);
  });
});
