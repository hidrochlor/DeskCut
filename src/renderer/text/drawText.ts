import type { TextImageSpec } from '@shared/style/textImage';

/** Where the text ended up on the frame, in pixels. */
export interface TextBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * Draws a text clip onto a transparent canvas the size of the frame.
 * Titles: heading font, optional capitals and accent line. Captions: *words* in stars get the
 * highlight colour ("bold pop" outlines the letters, "boxed" puts a dark box behind each line).
 * Callouts: a highlight-coloured label in the top-left corner.
 */
export function drawText(g: CanvasRenderingContext2D, spec: TextImageSpec): TextBounds {
  const { width: W, height: H, style, kind } = spec;
  g.clearRect(0, 0, W, H);
  g.textBaseline = 'alphabetic';

  if (kind === 'callout') {
    const size = Math.round(H * 0.045);
    g.font = `700 ${size}px "${style.headingFont}"`;
    const text = spec.text.toUpperCase().replace(/\*/g, '');
    const pad = size * 0.45;
    const w = Math.min(W * 0.6, g.measureText(text).width) + pad * 2;
    const h = size * 1.5;
    const x = W * 0.05;
    const y = H * 0.07;
    g.fillStyle = style.highlight;
    roundRect(g, x, y, w, h, size * 0.3);
    g.fill();
    g.fillStyle = '#0e0e12';
    g.fillText(text, x + pad, y + h / 2 + size * 0.36, W * 0.6);
    return { x, y, width: w, height: h };
  }

  const title = kind === 'title';
  const size = Math.round(H * (title ? style.titleSize : style.captionSize));
  g.font = `700 ${size}px "${style.headingFont}"`;
  const upper = title ? style.titleUppercase : style.captionLook === 'bold-pop';
  const raw = upper ? spec.text.toUpperCase() : spec.text;
  const lines = wrap(g, raw, W * 0.84);
  const lineHeight = size * 1.18;
  const block = lines.length * lineHeight;
  const position = title ? style.titlePosition : style.captionPosition;
  const margin = H * (title ? 0.12 : 0.09);
  const top = position === 'top' ? margin : position === 'bottom' ? H - margin - block : (H - block) / 2;

  lines.forEach((line, i) => {
    const words = line.map((w) => w.text).join(' ');
    const lineWidth = g.measureText(words).width;
    let x = (W - lineWidth) / 2;
    const y = top + i * lineHeight + size;
    if (!title && style.captionLook === 'boxed') {
      g.fillStyle = 'rgba(0,0,0,0.72)';
      roundRect(g, x - size * 0.35, y - size * 0.95, lineWidth + size * 0.7, size * 1.3, size * 0.2);
      g.fill();
    }
    for (const [j, word] of line.entries()) {
      const text = j < line.length - 1 ? `${word.text} ` : word.text;
      const color = word.highlight ? style.highlight : style.textColor;
      if (!title && style.captionLook === 'bold-pop') {
        g.lineJoin = 'round';
        g.lineWidth = size * 0.16;
        g.strokeStyle = '#000000';
        g.strokeText(text, x, y);
      } else {
        g.shadowColor = 'rgba(0,0,0,0.6)';
        g.shadowBlur = size * 0.15;
        g.shadowOffsetY = size * 0.05;
      }
      g.fillStyle = color;
      g.fillText(text, x, y);
      g.shadowColor = 'transparent';
      x += g.measureText(text).width;
    }
  });

  const widest = Math.max(0, ...lines.map((l) => g.measureText(l.map((w) => w.text).join(' ')).width));
  const bar = Math.max(2, Math.round(H * 0.006));
  if (title && style.titleUnderline && lines.length > 0) {
    g.fillStyle = style.accent;
    g.fillRect((W - widest) / 2, top + block + size * 0.12, widest, bar);
  }
  // A little room around the letters (outlines, boxes, the line under titles).
  const pad = size * 0.35;
  return {
    x: (W - widest) / 2 - pad,
    y: top - pad * 0.5,
    width: widest + pad * 2,
    height: block + pad * 1.5,
  };
}

interface Word {
  text: string;
  highlight: boolean;
}

/** Splits into lines no wider than maxWidth; *starred* words are marked as highlighted. */
export function wrap(
  g: Pick<CanvasRenderingContext2D, 'measureText'>,
  text: string,
  maxWidth: number,
): Word[][] {
  const words: Word[] = text
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => {
      const highlight = /^\*.+\*$/.test(w) || /^\*[^*]+\*[.,!?]*$/.test(w);
      return { text: w.replace(/\*/g, ''), highlight };
    });
  const lines: Word[][] = [];
  let line: Word[] = [];
  for (const word of words) {
    const next = [...line, word];
    if (line.length > 0 && g.measureText(next.map((w) => w.text).join(' ')).width > maxWidth) {
      lines.push(line);
      line = [word];
    } else line = next;
  }
  if (line.length > 0) lines.push(line);
  return lines;
}

function roundRect(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  g.beginPath();
  g.moveTo(x + r, y);
  g.arcTo(x + w, y, x + w, y + h, r);
  g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r);
  g.arcTo(x, y, x + w, y, r);
  g.closePath();
}
