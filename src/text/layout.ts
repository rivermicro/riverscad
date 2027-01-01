// What text() draws: the outlines of its letters, lined up as the options say.

import type { Drawing } from '../import/drawing';
import { countFragments } from '../geometry/shapes.ts';
import { type Outline, signedArea } from '../geometry/outlines.ts';
import type { Smoothness, Vector2 } from '../lang/tree';
import { type GlyphOutline, UNITS_PER_SIZE } from './font.ts';
import type { FontLibrary } from './fonts';
import { readPattern } from './pattern.ts';
import { type Direction, shape } from './shape.ts';

export interface TextOptions {
  text: string;
  size: number;
  spacing: number;
  font: string;
  direction: string;
  language: string;
  /** Four letters, such as `Arab`. */
  script?: string;
  halign: string;
  valign: string;
}

/** The space that lines of text take is counted in whole ones of these. */
const PIXEL = 64;

export function drawText(options: TextOptions, smoothness: Smoothness, fonts: FontLibrary, warn: (message: string) => void): Drawing {
  const { text, size, spacing, halign, valign } = options;
  const font = fonts.find(options.font);
  if (!font) {
    warn(`Can't get font ${options.font}`);
    return { outlines: [], rule: 'nonzero' };
  }
  const direction = options.direction as Direction;
  const isVertical = direction === 'ttb' || direction === 'btt';
  const glyphs = shape(font, text, { ...options, direction, features: readPattern(options.font)?.features ?? [] });
  const placed: { outline: GlyphOutline; x: number; y: number }[] = [];
  let [x, y] = [0, 0];
  let [left, right, bottom, top] = [Infinity, -Infinity, Infinity, -Infinity];
  for (const { id, advance, offset, isHidden } of glyphs) {
    if (!isHidden) {
      placed.push({ outline: font.outline(id), x: x + offset[0], y: y + offset[1] });
      const bounds = font.boundsOf(id);
      if (bounds) {
        left = Math.min(left, Math.floor(bounds.min[0] / PIXEL) * PIXEL + offset[0]);
        right = Math.max(right, Math.ceil(bounds.max[0] / PIXEL) * PIXEL + offset[0]);
        bottom = Math.min(bottom, Math.floor(bounds.min[1] / PIXEL) * PIXEL);
        top = Math.max(top, Math.ceil(bounds.max[1] / PIXEL) * PIXEL);
      }
    }
    x += advance[0] * spacing;
    y += advance[1] * spacing;
  }
  // Without anything to see, as in spaces, mistakes do not matter either.
  if (left > right) return { outlines: [], rule: 'nonzero' };
  const shiftX = (): number => {
    if (isVertical) return halign === 'left' ? -left : halign === 'right' ? -right : 0;
    return halign === 'center' ? -x / 2 : halign === 'right' ? -x : 0;
  };
  const shiftY = (): number => {
    if (isVertical) return valign === 'center' ? -y / 2 : valign === 'bottom' ? -y : 0;
    return valign === 'top' ? -top : valign === 'center' ? -(top + bottom) / 2 : valign === 'bottom' ? -bottom : 0;
  };
  if (!['left', 'center', 'right', 'default'].includes(halign)) {
    warn(`Unknown value for the halign parameter (use "left", "right" or "center"): '${halign}'`);
  }
  if (!['top', 'center', 'bottom', 'baseline', 'default'].includes(valign)) {
    warn(`Unknown value for the valign parameter (use "baseline", "bottom", "top" or "center"): '${valign}'`);
  } else if (isVertical && valign === 'baseline') {
    warn(`Don't use valign="baseline" with vertical layouts`);
  }
  if (!size) return { outlines: [], rule: 'nonzero' };
  const [dx, dy] = [shiftX(), shiftY()];
  const scale = size / UNITS_PER_SIZE;
  const steps = size > 0 ? Math.max(Math.floor(countFragments(size, smoothness) / 8) + 1, 2) : 2;
  const outlines: Outline[] = [];
  for (const { outline, x: left, y: bottom } of placed) {
    const toPoint = (px: number, py: number): Vector2 => [(left + dx + px) * scale, (bottom + dy + py) * scale];
    const divided = outline.map((segments) => divide(segments, steps, toPoint)).filter((points) => points.length > 2);
    // Fonts differ in which way round they draw letters. Overlapping ones must not cancel each other out.
    const isClockwise = divided.reduce((sum, points) => sum + signedArea(points), 0) < 0;
    outlines.push(...(isClockwise ? divided.map((points) => points.reverse()) : divided));
  }
  return { outlines, rule: 'nonzero' };
}

/** Makes lines of curves. */
function divide(segments: GlyphOutline[number], steps: number, toPoint: (x: number, y: number) => Vector2): Outline {
  const result: Outline = [];
  let [x, y] = segments[segments.length - 1]!.end;
  for (const { bends, end } of segments) {
    const [a, b] = bends;
    for (let i = 1; a && i < steps; i++) {
      const t = i / steps;
      const s = 1 - t;
      if (b) {
        const [p, q, r, u] = [s * s * s, 3 * s * s * t, 3 * s * t * t, t * t * t];
        result.push(toPoint(p * x + q * a[0] + r * b[0] + u * end[0], p * y + q * a[1] + r * b[1] + u * end[1]));
      } else {
        const [p, q, r] = [s * s, 2 * s * t, t * t];
        result.push(toPoint(p * x + q * a[0] + r * end[0], p * y + q * a[1] + r * end[1]));
      }
    }
    result.push(toPoint(...end));
    [x, y] = end;
  }
  return result;
}
