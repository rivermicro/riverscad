// linear_extrude() and rotate_extrude().

import { cos, sin } from '../lang/trigonometry.ts';
import type { Shape, Smoothness, Vector2 } from '../lang/tree';
import type { TriangleMesh } from './mesh';
import { boundsOfOutlines, type Outline, signedArea } from './outlines.ts';
import { countFragments } from './shapes.ts';

/** Divides a flat shape into triangles, by the numbers of its points, counted through all outlines. */
export type Triangulate = (outlines: Outline[]) => number[];

export type LinearExtrusion = Omit<Extract<Shape, { type: 'linear_extrude' }>, 'type' | 'convexity'>;

const radians = (degrees: number): number => (degrees * Math.PI) / 180;

/** The length of a line that turns by an angle while its distance from the centre goes evenly from one value to another. */
function spiralLength(from: number, to: number, angle: number): number {
  const pace = Math.abs(from - to) / angle;
  if (pace < 1e-9 * Math.max(from, to)) return from * angle;
  const upTo = (r: number) => (r * Math.hypot(r, pace)) / 2 / pace + (pace / 2) * Math.asinh(r / pace);
  return Math.abs(upTo(from) - upTo(to));
}

function countSlices(outlines: Outline[], { height, twist, scale, smoothness: { fn, fa, fs } }: LinearExtrusion): number {
  const isEven = scale[0] === scale[1];
  let radius = 0;
  let shift = 0; // how far scaling moves a point
  for (const [x, y] of outlines.flat()) {
    radius = Math.max(radius, Math.hypot(x, y));
    shift = Math.max(shift, Math.hypot(x * (scale[0] - 1), y * (scale[1] - 1)));
  }
  const forScale = isEven ? 1 : fn > 0 ? fn : Math.hypot(shift, height) / fs;
  const turns = Math.abs(twist) / 360;
  // It makes no difference which end is the smaller one.
  const end = isEven ? radius * (scale[0] > 1 ? 1 / scale[0] : scale[0]) : radius;
  const length = twist ? Math.hypot(spiralLength(radius, end, radians(Math.abs(twist))), height) : 0;
  const forTwist = fn > 0 ? fn * turns : Math.min(Math.ceil((360 / fa) * turns), Math.ceil(length / fs));
  const count = Math.max(1, Math.ceil(forScale), Math.ceil(forTwist));
  return Number.isFinite(count) ? count : 1;
}

/**
 * Shares out a number of pieces among lines by their length. Each time, the line whose pieces
 * are the longest gets one more. If there are not enough left for lines that are
 * equally in need, none of them gets any.
 */
function sharePieces(lengths: number[], total: number): number[] {
  const pieces = lengths.map(() => 1);
  let left = total - lengths.length;
  while (left > 0) {
    const needs = lengths.map((length, i) => length / (pieces[i]! + 0.5));
    const most = Math.max(...needs);
    const next = needs.flatMap((need, i) => (need >= most * (1 - 1e-9) ? [i] : []));
    if (next.length > left || !(most > 0)) break;
    for (const i of next) pieces[i]!++;
    left -= next.length;
  }
  return pieces;
}

/** Where the points of an extruded shape are, at a part of its height. Turned first, then scaled. */
function placeAt(part: number, twist: number, scale: Vector2): (point: Vector2) => Vector2 {
  const [s, c] = [sin(-twist * part), cos(-twist * part)];
  const [fx, fy] = scale.map((factor) => 1 + (factor - 1) * part) as Vector2;
  return ([x, y]) => [(x * c - y * s) * fx, (x * s + y * c) * fy];
}

/** Adds points to the sides, so that they can bend. */
function divideSides(outline: Outline, slices: number, { twist, scale, segments, smoothness: { fn, fa, fs } }: LinearExtrusion): Outline {
  const canBend = twist !== 0 || scale[0] !== scale[1];
  if (segments === undefined && !canBend) return outline;
  const places = Array.from({ length: slices + 1 }, (_, slice) => placeAt(slice / slices, twist, scale));
  // In the slice where a side is the longest. Places go through the origin, so they work for distances too.
  const lengths = outline.map(([x, y], i) => {
    const [nx, ny] = outline[(i + 1) % outline.length]!;
    return places.reduce((most, place) => Math.max(most, Math.hypot(...place([nx - x, ny - y]))), 0);
  });
  let pieces = lengths.map((length) => Math.max(1, Math.ceil(length / fs - 1e-9)));
  const most = segments ?? (fn > 0 ? countFragments(1, { fn, fa, fs }) : Math.ceil(360 / fa));
  const sum = pieces.reduce((a, b) => a + b, 0);
  if (segments !== undefined || fn > 0 || sum > most) pieces = sharePieces(lengths, most);
  return outline.flatMap(([x, y], i) => {
    const [nx, ny] = outline[(i + 1) % outline.length]!;
    const count = pieces[i]!;
    return Array.from({ length: count }, (_, k): Vector2 => [x + ((nx - x) * k) / count, y + ((ny - y) * k) / count]);
  });
}

export function extrudeLinear(shape: Outline[], extrusion: LinearExtrusion, triangulate: Triangulate): TriangleMesh {
  const { height, direction = [0, 0, 1], center, twist, scale } = extrusion;
  const slices = extrusion.slices ?? countSlices(shape, extrusion);
  const outlines = shape.map((outline) => divideSides(outline, slices, extrusion));
  const flat = outlines.flat();
  const size = flat.length;
  const points = new Float64Array(size * 3 * (slices + 1));
  let last: Outline[] = outlines;
  for (let slice = 0; slice <= slices; slice++) {
    const part = slice / slices;
    const path = height * (center ? part - 0.5 : part);
    const place = placeAt(part, twist, scale);
    flat.forEach((point, i) => {
      const [x, y] = place(point);
      points.set([x + direction[0] * path, y + direction[1] * path, direction[2] * path], (slice * size + i) * 3);
    });
    if (slice === slices) last = outlines.map((outline) => outline.map(place));
  }

  const isTip = scale[0] === 0 || scale[1] === 0;
  const triangles: number[] = [];
  const distance = (a: number, b: number) => Math.hypot(points[a * 3]! - points[b * 3]!, points[a * 3 + 1]! - points[b * 3 + 1]!, points[a * 3 + 2]! - points[b * 3 + 2]!);
  for (let slice = 0; slice < slices; slice++) {
    let first = slice * size;
    for (const outline of outlines) {
      const tie = twist > 0 === signedArea(outline) > 0;
      outline.forEach((_, i) => {
        const [a, b] = [first + i, first + ((i + 1) % outline.length)];
        const [c, d] = [a + size, b + size];
        // The four points need not be in a plane. The shorter diagonal is the one that stays,
        // but the longer one towards a top without area.
        const [ad, bc] = [distance(a, d), distance(b, c)];
        const isTie = Math.abs(ad - bc) <= 1e-9 * (ad + bc);
        if ((isTie ? tie : ad < bc) !== (isTip && slice === slices - 1)) triangles.push(a, b, d, a, d, c);
        else triangles.push(a, b, c, b, d, c);
      });
      first += outline.length;
    }
  }
  const bottom = triangulate(outlines);
  for (let i = 0; i < bottom.length; i += 3) triangles.push(bottom[i + 1]!, bottom[i]!, bottom[i + 2]!);
  // With a scale of zero, the top has no area. It still has to be closed.
  for (const corner of isTip ? bottom : triangulate(last)) triangles.push(slices * size + corner);
  return { points, triangles: Uint32Array.from(triangles) };
}

/** Undefined if the shape is on both sides of the axis. */
export function extrudeAround(shape: Outline[], angle: number, start: number, smoothness: Smoothness, triangulate: Triangulate): TriangleMesh | undefined {
  const { min, max } = boundsOfOutlines(shape);
  // Cutting a shape at the axis can leave points a tiny bit beside it.
  const near = 1e-9 * (max[0] - min[0]);
  for (const bound of [min, max]) if (Math.abs(bound[0]) < near) bound[0] = 0;
  const outlines = shape.map((outline) => outline.map(([x, y]): Vector2 => [Math.abs(x) < near ? 0 : x, y]));
  if (min[0] < 0 && max[0] > 0) return undefined;
  const isLeft = min[0] < 0;
  const isFull = Math.abs(angle) >= 360;
  const fragments = countFragments(Math.max(max[0], -min[0]), smoothness);
  const steps = isFull ? fragments : Math.max(1, Math.ceil((fragments * Math.abs(angle)) / 360 - 1e-9));
  const rings = isFull ? steps : steps + 1;
  const flat = outlines.flat();
  const size = flat.length;
  const points = new Float64Array(size * 3 * rings);
  for (let ring = 0; ring < rings; ring++) {
    const turned = start + (angle * ring) / steps;
    const [s, c] = [sin(turned), cos(turned)];
    flat.forEach(([x, y], i) => points.set([x * c, x * s, y], (ring * size + i) * 3));
  }
  // Going the other way round, or on the other side of the axis, turns the surface inside out.
  const isInsideOut = angle < 0 !== isLeft;
  const triangles: number[] = [];
  const add = (a: number, b: number, c: number) => (isInsideOut ? triangles.push(b, a, c) : triangles.push(a, b, c));
  for (let ring = 0; ring < steps; ring++) {
    const next = ((ring + 1) % rings) - ring;
    let first = ring * size;
    for (const outline of outlines) {
      outline.forEach((_, i) => {
        const [a, b] = [first + i, first + ((i + 1) % outline.length)];
        const [c, d] = [a + next * size, b + next * size];
        add(a, d, b);
        add(a, c, d);
      });
      first += outline.length;
    }
  }
  if (!isFull) {
    const cap = triangulate(outlines);
    const end = steps * size;
    for (let i = 0; i < cap.length; i += 3) {
      const [a, b, c] = [cap[i]!, cap[i + 1]!, cap[i + 2]!];
      add(a, b, c);
      add(end + b, end + a, end + c);
    }
  }
  return { points, triangles: Uint32Array.from(triangles) };
}
