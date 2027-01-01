// The area of a line with a width, as SVG files draw it.

import type { Point } from './svgNumbers';

export interface Stroke {
  width: number;
  cap: 'butt' | 'round' | 'square';
  join: 'miter' | 'round' | 'bevel';
}

/** A corner that would stick out further than this many times half the width is cut off. */
const MITER_LIMIT = 2;
/** Round ends have a point for every so much of a turn: as much as keeps them within 0.2% of the circle. */
const ROUND_STEP = 2 * Math.acos(1 - 0.002);

/** Goes around the line, also through itself: what it goes around more often counter-clockwise is the area (if y goes up). */
export function strokeOutline(line: Point[], { width, cap, join }: Stroke): Point[] {
  const points = line.filter(([x, y], i) => !i || x !== line[i - 1]![0] || y !== line[i - 1]![1]);
  const half = width / 2;
  const [[x, y]] = points as [Point];
  if (points.length === 1) return [[x - half, y - half], [x + half, y - half], [x + half, y + half], [x - half, y + half]]; // prettier-ignore
  return [...oneSide(points, half, cap, join), ...oneSide(points.reverse(), half, cap, join)];
}

/** The side on the right, and the end. */
function oneSide(points: Point[], half: number, cap: Stroke['cap'], join: Stroke['join']): Point[] {
  const result: Point[] = [];
  // How far the side is from the line, for each of its parts.
  const sides = points.slice(1).map(([x, y], i): Point => {
    const [px, py] = points[i]!;
    const length = Math.hypot(x - px, y - py);
    return [((y - py) / length) * half, (-(x - px) / length) * half];
  });
  const turnAround = ([x, y]: Point, [ax, ay]: Point, angle: number) => {
    const steps = Math.ceil(angle / ROUND_STEP);
    for (let i = 0; i < steps; i++) {
      const [sin, cos] = [Math.sin(ROUND_STEP * i), Math.cos(ROUND_STEP * i)];
      result.push([x + ax * cos - ay * sin, y + ax * sin + ay * cos]);
    }
  };

  result.push([points[0]![0] + sides[0]![0], points[0]![1] + sides[0]![1]]);
  for (let i = 1; i < sides.length; i++) {
    const [point, [ax, ay], [bx, by]] = [points[i]!, sides[i - 1]!, sides[i]!];
    const [x, y] = point;
    const turn = (ax * by - ay * bx) / (half * half);
    const along = (ax * bx + ay * by) / (half * half);
    if (turn < 0 && along > -0.999) {
      // An inner corner. The sides cross, and the loop that they make does not count.
      result.push([x + ax, y + ay], point, [x + bx, y + by]);
    } else if (join === 'round') {
      turnAround(point, [ax, ay], Math.atan2(Math.abs(turn), along));
      result.push([x + bx, y + by]);
    } else if (along > 0.999 || (join === 'miter' && 2 / (1 + along) <= MITER_LIMIT ** 2 + 1e-9)) {
      result.push([x + (ax + bx) / (1 + along), y + (ay + by) / (1 + along)]);
    } else {
      // Cut off at half the width from the corner. A line that goes back, and turns a little to the other side, ends in a square.
      const [fx, fy] = [by - ay, ax - bx];
      const reach = half / Math.hypot(fx, fy);
      const [cx, cy] = [fx * reach, fy * reach];
      const cut = turn <= 0 ? 1 : Math.tan(Math.atan2(turn, along) / 4);
      // The corners are as far from the middle of the cut as they are from the sides.
      result.push([x + cx + cy * cut, y + cy - cx * cut], [x + cx - cy * cut, y + cy + cx * cut]);
    }
  }
  const end = points.at(-1)!;
  const [ax, ay] = sides.at(-1)!;
  if (cap === 'round') turnAround(end, [ax, ay], Math.PI);
  const reach = cap === 'square' ? 1 : 0;
  if (cap !== 'round') result.push([end[0] + ax - ay * reach, end[1] + ay + ax * reach], [end[0] - ax - ay * reach, end[1] - ay + ax * reach]);
  return result;
}
