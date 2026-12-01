import type { AspectRatio, ClipTransform, MediaItem } from '../types/project';

/** Small picture in the bottom-right corner, like a facecam over gameplay. */
export const CORNER_TRANSFORM: ClipTransform = { x: 0.82, y: 0.8, scale: 0.3 };

export interface Box {
  /** Fractions of the frame (0..1); may go outside when a picture is pushed off the edge. */
  left: number;
  top: number;
  width: number;
  height: number;
}

export function aspectValue(aspect: AspectRatio): number {
  return aspect === '16:9' ? 16 / 9 : aspect === '9:16' ? 9 / 16 : 1;
}

/**
 * Where a picture lands in the frame. At scale 1 it fits inside the frame without cropping
 * (a vertical clip in a 16:9 frame gets bars on the sides); scale grows or shrinks it from its centre.
 */
export function pictureBox(media: MediaItem | undefined, aspect: AspectRatio, transform: ClipTransform): Box {
  const frame = aspectValue(aspect);
  const w0 = media?.info?.width;
  const h0 = media?.info?.height;
  const picture = w0 && h0 ? w0 / h0 : frame;
  let width = 1;
  let height = 1;
  if (picture > frame) height = frame / picture;
  else width = picture / frame;
  width *= transform.scale;
  height *= transform.scale;
  return { left: transform.x - width / 2, top: transform.y - height / 2, width, height };
}

/** Preset spots for the 3×3 "snap to" grid, with a small margin from the edges. */
export function snapPosition(
  index: number,
  box: Pick<Box, 'width' | 'height'>,
  margin = 0.03,
): { x: number; y: number } {
  const col = index % 3;
  const row = Math.floor(index / 3);
  const pick = (i: number, size: number): number =>
    i === 0 ? margin + size / 2 : i === 1 ? 0.5 : 1 - margin - size / 2;
  return { x: pick(col, box.width), y: pick(row, box.height) };
}
