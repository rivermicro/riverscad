// The basic shapes. Models rely on where exactly the points of round shapes are.

import { cos, sin } from '../lang/trigonometry.ts';
import type { Smoothness, Vector2, Vector3 } from '../lang/tree';
import type { TriangleMesh } from './mesh';
import type { Outline } from './outlines';

/** How many sides a circle has. */
export function countFragments(radius: number, { fn, fa, fs }: Smoothness): number {
  // A number without end, as from dividing by zero, gives the least there is.
  if (fn > 0 || Number.isNaN(fn)) return Number.isFinite(fn) ? Math.ceil(Math.max(fn, 3)) : 3;
  const count = Math.ceil(Math.min(360 / fa, (Math.abs(radius) * 2 * Math.PI) / fs));
  return Number.isFinite(count) ? Math.max(count, 5) : 5;
}

export function circle(radius: number, smoothness: Smoothness): Outline {
  const count = countFragments(radius, smoothness);
  return Array.from({ length: count }, (_, i): Vector2 => [radius * cos((360 * i) / count), radius * sin((360 * i) / count)]);
}

export function square([width, depth]: Vector2, isCentered: boolean): Outline {
  const [x, y] = isCentered ? [-width / 2, -depth / 2] : [0, 0];
  return [[x, y], [x + width, y], [x + width, y + depth], [x, y + depth]]; // prettier-ignore
}

/** Whether a shape of this size exists. Others count as empty. */
export const isSize = (...sizes: number[]): boolean => sizes.every((size) => size > 0 && Number.isFinite(size));

/** A solid from rings of points, from bottom to top. A ring of a single point is a tip. */
function stack(rings: Vector3[][]): TriangleMesh {
  const points = Float64Array.from(rings.flat(2));
  const triangles: number[] = [];
  const addCap = (start: number, count: number, isTop: boolean) => {
    for (let i = 1; i < count - 1; i++) triangles.push(start, ...(isTop ? [start + i, start + i + 1] : [start + i + 1, start + i]));
  };
  let start = 0;
  addCap(0, rings[0]!.length, false);
  rings.forEach((ring, r) => {
    const next = rings[r + 1];
    const above = start + ring.length;
    if (!next) return addCap(start, ring.length, true);
    const count = Math.max(ring.length, next.length);
    for (let i = 0; i < count; i++) {
      const j = (i + 1) % count;
      if (ring.length > 1) triangles.push(start + i, start + j, next.length > 1 ? above + j : above);
      if (next.length > 1) triangles.push(ring.length > 1 ? start + i : start, above + j, above + i);
    }
    start = above;
  });
  return { points, triangles: Uint32Array.from(triangles) };
}

const ringAt = (z: number, outline: Outline): Vector3[] => outline.map(([x, y]) => [x, y, z]);

export function cube([width, depth, height]: Vector3, isCentered: boolean): TriangleMesh {
  const outline = square([width, depth], isCentered);
  const bottom = isCentered ? -height / 2 : 0;
  return stack([ringAt(bottom, outline), ringAt(bottom + height, outline)]);
}

export function cylinder(height: number, bottom: number, top: number, isCentered: boolean, smoothness: Smoothness): TriangleMesh {
  const count = countFragments(Math.max(bottom, top), smoothness);
  const sides = { ...smoothness, fn: count };
  const ring = (z: number, radius: number): Vector3[] => (radius > 0 ? ringAt(z, circle(radius, sides)) : [[0, 0, z]]);
  const start = isCentered ? -height / 2 : 0;
  return stack([ring(start, bottom), ring(start + height, top)]);
}

/** The rings are half a step away from the poles, so there is no point at the very top. */
export function sphere(radius: number, smoothness: Smoothness): TriangleMesh {
  const count = countFragments(radius, smoothness);
  const sides = { ...smoothness, fn: count };
  const rings = (count + 1) >> 1;
  return stack(
    Array.from({ length: rings }, (_, i) => {
      const angle = (180 * (rings - i - 0.5)) / rings;
      return ringAt(radius * cos(angle), circle(radius * sin(angle), sides));
    }),
  );
}
