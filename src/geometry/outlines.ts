// Flat shapes, as plain data: outlines, counter-clockwise around the shape and clockwise around its holes.

import { cos, sin } from '../lang/trigonometry.ts';
import type { Vector2 } from '../lang/tree';

export type Outline = Vector2[];

/** Twice the area. Below zero for holes. */
export function signedArea(outline: Outline): number {
  let sum = 0;
  let [px, py] = outline[outline.length - 1]!;
  for (const [x, y] of outline) {
    sum += px * y - x * py;
    [px, py] = [x, y];
  }
  return sum;
}

export function boundsOfOutlines(outlines: Outline[]): { min: Vector2; max: Vector2 } {
  const min: Vector2 = [Infinity, Infinity];
  const max: Vector2 = [-Infinity, -Infinity];
  for (const outline of outlines) {
    for (const [x, y] of outline) {
      if (x < min[0]) min[0] = x;
      if (y < min[1]) min[1] = y;
      if (x > max[0]) max[0] = x;
      if (y > max[1]) max[1] = y;
    }
  }
  return { min, max };
}

/** Leaves out points in the middle of a straight line, which extrusions with a twist would otherwise bend at. */
export function dropStraightPoints(outlines: Outline[]): Outline[] {
  return outlines.flatMap((outline) => {
    const kept: Outline = [];
    const isStraight = (a: Vector2, b: Vector2, c: Vector2) => {
      const [ux, uy, vx, vy] = [b[0] - a[0], b[1] - a[1], c[0] - b[0], c[1] - b[1]];
      return Math.abs(ux * vy - uy * vx) <= 1e-9 * Math.hypot(ux, uy) * Math.hypot(vx, vy);
    };
    for (const point of outline) {
      while (kept.length > 1 && isStraight(kept[kept.length - 2]!, kept[kept.length - 1]!, point)) kept.pop();
      kept.push(point);
    }
    while (kept.length > 2 && isStraight(kept[kept.length - 2]!, kept[kept.length - 1]!, kept[0]!)) kept.pop();
    while (kept.length > 2 && isStraight(kept[kept.length - 1]!, kept[0]!, kept[1]!)) kept.shift();
    return kept.length > 2 ? [kept] : [];
  });
}

/**
 * Outlines that touch in a point can be drawn in more than one way, such as a star with a
 * hole or as five triangles. This makes them as small as possible.
 */
export function separateAtPoints(outlines: Outline[]): Outline[] {
  const key = ([x, y]: Vector2) => `${x + 0},${y + 0}`;
  const points = outlines.flat();
  const keys = points.map(key);
  if (new Set(keys).size === keys.length) return outlines;
  const next: number[] = [];
  for (const { length } of outlines) for (let i = 0, first = next.length; i < length; i++) next.push(first + ((i + 1) % length));
  const leaving = new Map<string, number[]>();
  keys.forEach((k, i) => leaving.set(k, [...(leaving.get(k) ?? []), i]));
  const result: Outline[] = [];
  const isUsed = new Uint8Array(points.length);
  for (let first = 0; first < points.length; first++) {
    if (isUsed[first]) continue;
    const outline: Outline = [];
    for (let at = first; !isUsed[at]; ) {
      isUsed[at] = 1;
      outline.push(points[at]!);
      const [from, to] = [points[at]!, points[next[at]!]!];
      const [ux, uy] = [to[0] - from[0], to[1] - from[1]];
      // The sharpest turn to the left stays closest to the shape, which is on the left.
      const turn = (i: number) => {
        const [vx, vy] = [points[next[i]!]![0] - to[0], points[next[i]!]![1] - to[1]];
        return Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy);
      };
      const ways = leaving.get(keys[next[at]!]!)!.filter((i) => !isUsed[i] || i === first);
      if (!ways.length) break;
      at = ways.reduce((best, i) => (turn(i) > turn(best) ? i : best));
    }
    result.push(...splitAtPoints(outline, key));
  }
  return result;
}

/** Makes one outline of each loop, if an outline comes back to a point that it has been to. */
function splitAtPoints(outline: Outline, key: (point: Vector2) => string): Outline[] {
  const loops: Outline[] = [];
  const path: Outline = [];
  const places = new Map<string, number>();
  for (const point of outline) {
    const known = places.get(key(point));
    if (known !== undefined) {
      const loop = path.splice(known);
      for (const passed of loop) places.delete(key(passed));
      loops.push(loop);
    }
    places.set(key(point), path.length);
    path.push(point);
  }
  return [...loops, path];
}

// ---- Offset

export type Join = { type: 'round'; fragments: number } | { type: 'sharp' | 'chamfer' };

/** The offset lines of outlines. They can cross themselves: what they go around more often than not is the shape. */
export function offsetOutlines(outlines: Outline[], distance: number, join: Join): Outline[] {
  return outlines.map((outline) => offsetOutline(outline, distance, join));
}

function offsetOutline(outline: Outline, distance: number, join: Join): Outline {
  const count = outline.length;
  const directions = outline.map(([x, y], i): Vector2 => {
    const [nx, ny] = outline[(i + 1) % count]!;
    const length = Math.hypot(nx - x, ny - y);
    return [(nx - x) / length, (ny - y) / length];
  });
  const result: Outline = [];
  outline.forEach(([x, y], i) => {
    const [ux, uy] = directions[(i + count - 1) % count]!;
    const [vx, vy] = directions[i]!;
    const turn = ux * vy - uy * vx;
    const along = ux * vx + uy * vy;
    // Outside is to the right.
    const [ax, ay, bx, by] = [uy * distance, -ux * distance, vy * distance, -vx * distance];
    const start: Vector2 = [x + ax, y + ay];
    const end: Vector2 = [x + bx, y + by];
    if (along > 1 - 1e-12) {
      result.push(end);
    } else if (turn * distance < 0) {
      // An inner corner. The lines cross, and the loop that they make does not count.
      result.push(start, [x, y], end);
    } else if (join.type === 'round') {
      const angle = (Math.atan2(Math.abs(turn), along) * 180) / Math.PI;
      const steps = Math.ceil((angle * join.fragments) / 360 - 1e-9);
      result.push(start);
      for (let step = 1; step < steps; step++) {
        const turned = (Math.sign(turn) * 360 * step) / join.fragments;
        const [s, c] = [sin(turned), cos(turned)];
        result.push([x + ax * c - ay * s, y + ax * s + ay * c]);
      }
      result.push(end);
    } else if (join.type === 'sharp') {
      // Lines that go straight back would meet infinitely far away.
      const reach = 1 / Math.max(1 + along, 1e-12);
      result.push([x + (ax + bx) * reach, y + (ay + by) * reach]);
    } else {
      // Cut off at the same distance from the corner.
      const size = Math.hypot(ax + bx, ay + by) || 1;
      const [mx, my] = size > 1e-9 ? [(ax + bx) / size, (ay + by) / size] : [ux, uy];
      const far = (px: number, py: number, dx: number, dy: number) => (Math.abs(distance) - (px * mx + py * my)) / (dx * mx + dy * my || 1);
      const first = far(ax, ay, ux, uy);
      const second = far(bx, by, vx, vy);
      result.push([start[0] + ux * first, start[1] + uy * first], [end[0] + vx * second, end[1] + vy * second]);
    }
  });
  return result;
}

// ---- Minkowski sum

const isConvex = (outline: Outline): boolean => {
  let turns = 0;
  for (let i = 0; i < outline.length; i++) {
    const [a, b, c] = [outline[i]!, outline[(i + 1) % outline.length]!, outline[(i + 2) % outline.length]!];
    const turn = (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]);
    if (turn < 0) return false;
    if (b[0] >= a[0] !== c[0] >= b[0]) turns++; // a star turns the same way all along, but more than once
  }
  return turns <= 2;
};

/** The sum of convex outlines: their edges in the order of their directions. A line counts, as an outline of two points. */
function addConvex(a: Outline, b: Outline): Outline {
  const lowest = (outline: Outline) => outline.reduce((best, [x, y], i) => (y < outline[best]![1] || (y === outline[best]![1] && x < outline[best]![0]) ? i : best), 0);
  let [i, j] = [lowest(a), lowest(b)];
  const [ends, endsOfB] = [i + a.length, j + b.length];
  const result: Outline = [];
  while (i < ends || j < endsOfB) {
    const [p, q] = [a[i % a.length]!, b[j % b.length]!];
    result.push([p[0] + q[0], p[1] + q[1]]);
    const [pn, qn] = [a[(i + 1) % a.length]!, b[(j + 1) % b.length]!];
    const turn = (pn[0] - p[0]) * (qn[1] - q[1]) - (pn[1] - p[1]) * (qn[0] - q[0]);
    if (j >= endsOfB || (i < ends && turn > 0)) i++;
    else if (i >= ends || turn < 0) j++;
    else {
      i++;
      j++;
    }
  }
  return result;
}

/** Outlines that together cover the Minkowski sum. All go counter-clockwise, and they overlap. */
export function addOutlines(a: Outline[], b: Outline[]): Outline[] {
  if (b.length !== 1 || !isConvex(b[0]!)) {
    if (a.length === 1 && isConvex(a[0]!)) return addOutlines(b, a);
    return addAnyOutlines(a, b);
  }
  const [shape] = b as [Outline];
  if (a.length === 1 && isConvex(a[0]!)) return [addConvex(a[0]!, shape)];
  // Every edge with the convex shape moved along it, and what is inside.
  const edges = a.flatMap((outline) => outline.map((point, i) => addConvex([point, outline[(i + 1) % outline.length]!], shape)));
  return [...edges, ...move(a, shape[0]!)];
}

const move = (outlines: Outline[], [dx, dy]: Vector2): Outline[] => outlines.map((outline) => outline.map(([x, y]): Vector2 => [x + dx, y + dy]));

function addAnyOutlines(a: Outline[], b: Outline[]): Outline[] {
  const result: Outline[] = [];
  const edges = (outlines: Outline[]) => outlines.flatMap((outline) => outline.map((p, i) => [p, outline[(i + 1) % outline.length]!] as const));
  const edgesOfB = edges(b);
  for (const [p, q] of edges(a)) {
    for (const [r, s] of edgesOfB) {
      const area = (q[0] - p[0]) * (s[1] - r[1]) - (q[1] - p[1]) * (s[0] - r[0]);
      const corners: Outline = [[p[0] + r[0], p[1] + r[1]], [q[0] + r[0], q[1] + r[1]], [q[0] + s[0], q[1] + s[1]], [p[0] + s[0], p[1] + s[1]]]; // prettier-ignore
      if (area !== 0) result.push(area > 0 ? corners : corners.reverse());
    }
  }
  const outer = (outlines: Outline[]) => outlines.filter((outline) => signedArea(outline) > 0);
  return [...result, ...outer(b).flatMap((outline) => move(a, outline[0]!)), ...outer(a).flatMap((outline) => move(b, outline[0]!))];
}
