// The lines of paths and round shapes in SVG files.

import { countFragments } from '../geometry/shapes.ts';
import type { Smoothness } from '../lang/tree';
import type { Point } from './svgNumbers';

/** Lines that are connected. */
export interface SubPath {
  points: Point[];
  /** Whether it was closed, or any before it in the same path. */
  isClosed: boolean;
}

const CLOSE_DISTANCE = 0.1;

/** Also those that end almost where they start count as closed, and are filled. */
export function isFilled({ points, isClosed }: SubPath): boolean {
  const [first, last] = [points[0]!, points.at(-1)!];
  return isClosed || Math.hypot(last[0] - first[0], last[1] - first[1]) <= CLOSE_DISTANCE;
}

// ---- Curves

/** The least number of steps in a circle and a curve. An arc has one for each twentieth of a turn, and four more. */
const CIRCLE_STEPS = 40;
const CURVE_STEPS = 20;
const ARC_PARTS = 20;
const ARC_STEPS = 4;

const curveSteps = ({ fn }: Smoothness): number => (Number.isFinite(fn) ? Math.max(CURVE_STEPS, Math.floor(fn)) : CURVE_STEPS);

/** Rounding must not take a step away. */
const SLACK = 1e-9;

export function ellipse([cx, cy]: Point, [rx, ry]: Point, smoothness: Smoothness): Point[] {
  const count = Math.max(CIRCLE_STEPS, countFragments(Math.max(Math.abs(rx), Math.abs(ry)), smoothness));
  return Array.from({ length: count }, (_, i): Point => {
    const angle = (2 * Math.PI * i) / count;
    return [cx + rx * Math.sin(angle), cy + ry * Math.cos(angle)];
  });
}

/** A Bézier curve without its first point. */
function curve(corners: Point[], smoothness: Smoothness): Point[] {
  const steps = curveSteps(smoothness);
  const at = (axis: 0 | 1, t: number): number => {
    const u = 1 - t;
    const [a, b, c, d] = corners.map((corner) => corner[axis]) as [number, number, number, number?];
    return d === undefined ? u * u * a + 2 * u * t * b + t * t * c : u * u * u * a + 3 * u * u * t * b + 3 * u * t * t * c + t * t * t * d;
  };
  const points = Array.from({ length: steps - 1 }, (_, i): Point => [at(0, (i + 1) / steps), at(1, (i + 1) / steps)]);
  return [...points, corners.at(-1)!];
}

/** An elliptical arc without its first point, as the SVG standard describes it (F.6). */
function arc(from: Point, [rx, ry]: Point, tilt: number, isLarge: boolean, isSweep: boolean, to: Point, smoothness: Smoothness): Point[] {
  rx = Math.abs(rx);
  ry = Math.abs(ry);
  if (!rx || !ry) return [to];
  if (from[0] === to[0] && from[1] === to[1]) return [];
  const [sin, cos] = [Math.sin((tilt * Math.PI) / 180), Math.cos((tilt * Math.PI) / 180)];
  const [hx, hy] = [(from[0] - to[0]) / 2, (from[1] - to[1]) / 2];
  const [x, y] = [cos * hx + sin * hy, cos * hy - sin * hx];
  const size = (x * x) / (rx * rx) + (y * y) / (ry * ry);
  if (size > 1) {
    // It is too small to reach both points.
    rx *= Math.sqrt(size);
    ry *= Math.sqrt(size);
  }
  // Written out like this, half circles are rounded to the same number of steps as in OpenSCAD, mostly.
  const reach = rx * rx * y * y + ry * ry * x * x;
  const away = Math.sqrt(Math.max(0, (rx * rx * ry * ry - rx * rx * y * y - ry * ry * x * x) / reach)) * (isLarge === isSweep ? -1 : 1);
  const [cx, cy] = [(away * rx * y) / ry, (-away * ry * x) / rx];
  const start = Math.atan2((y - cy) / ry, (x - cx) / rx);
  let turn = Math.atan2((-y - cy) / ry, (-x - cx) / rx) - start;
  if (isSweep && turn < 0) turn += 2 * Math.PI;
  else if (!isSweep && turn > 0) turn -= 2 * Math.PI;
  const part = Math.abs(turn) / (2 * Math.PI);
  const steps = Math.max(Math.floor(part * ARC_PARTS + SLACK) + ARC_STEPS, Math.ceil((Math.abs(turn) * countFragments(Math.max(rx, ry), smoothness)) / (2 * Math.PI)));
  const [mx, my] = [(from[0] + to[0]) / 2, (from[1] + to[1]) / 2];
  const points = Array.from({ length: steps - 1 }, (_, i): Point => {
    const angle = start + (turn * (i + 1)) / steps;
    const [px, py] = [cx + rx * Math.cos(angle), cy + ry * Math.sin(angle)];
    return [mx + cos * px - sin * py, my + sin * px + cos * py];
  });
  return [...points, to];
}

export function rectangle([x, y]: Point, [width, height]: Point, [rx, ry]: Point, smoothness: Smoothness): Point[] {
  // One radius is enough, and they end where the sides do.
  [rx, ry] = [Math.min(rx || ry, Math.abs(width) / 2), Math.min(ry || rx, Math.abs(height) / 2)];
  const [right, bottom] = [x + width, y + height];
  if (!rx || !ry) return [[x, y], [right, y], [right, bottom], [x, bottom]]; // prettier-ignore
  const sides: [Point, Point][] = [
    [[x + rx, y], [right - rx, y]],
    [[right, y + ry], [right, bottom - ry]],
    [[right - rx, bottom], [x + rx, bottom]],
    [[x, bottom - ry], [x, y + ry]],
  ]; // prettier-ignore
  return sides.flatMap(([from, to], i) => [from, to, ...arc(to, [rx, ry], 0, false, true, sides[(i + 1) % 4]![0], smoothness).slice(0, -1)]);
}

// ---- Path data

const ARGUMENTS: Record<string, number> = { M: 2, L: 2, H: 1, V: 1, C: 6, S: 4, Q: 4, T: 2, A: 7, Z: 0 };
const COMMAND = /[\s,]*([a-zA-Z])/y;
const VALUE = /[\s,]*([+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)/y;
/** Nothing needs to be between these and what comes next. Some programs write them as `1.0`. */
const FLAG = /[\s,]*([01](?:\.0+(?=[\s,]))?)/y;

/** A part that is not valid is left out, up to the next one. */
export function readPath(data: string, smoothness: Smoothness): SubPath[] {
  const paths: SubPath[] = [];
  let at = 0;
  const read = (pattern: RegExp): string | undefined => {
    pattern.lastIndex = at;
    const match = pattern.exec(data);
    if (match) at = pattern.lastIndex;
    return match?.[1];
  };
  let path: SubPath | undefined;
  let isClosed = false;
  let current: Point = [0, 0];
  let start: Point = [0, 0];
  /** The last corner of the curve before, which the next one can go on from. */
  let corner: { type: 'C' | 'Q'; point: Point } | undefined;
  const begin = (point: Point) => paths.push((path = { points: [point], isClosed }));

  const run = (command: string, args: number[], isRelative: boolean) => {
    const [x, y] = isRelative ? current : [0, 0];
    const pointAt = (i: number): Point => [x + args[i]!, y + args[i + 1]!];
    const mirrored = (type: 'C' | 'Q'): Point =>
      corner?.type === type ? [2 * current[0] - corner.point[0], 2 * current[1] - corner.point[1]] : current;
    let next: typeof corner;
    if (command === 'M') {
      current = start = pointAt(0);
      begin(current);
    } else {
      // After a path is closed, the next can start from there.
      if (!path) begin(current);
      const { points } = path!;
      if (command === 'A') {
        points.push(...arc(current, [args[0]!, args[1]!], args[2]!, !!args[3], !!args[4], pointAt(5), smoothness));
      } else if (command === 'C' || command === 'S') {
        next = { type: 'C', point: pointAt(command === 'C' ? 2 : 0) };
        points.push(...curve([current, command === 'C' ? pointAt(0) : mirrored('C'), next.point, pointAt(args.length - 2)], smoothness));
      } else if (command === 'Q' || command === 'T') {
        next = { type: 'Q', point: command === 'Q' ? pointAt(0) : mirrored('Q') };
        points.push(...curve([current, next.point, pointAt(args.length - 2)], smoothness));
      } else {
        points.push(command === 'H' ? [x + args[0]!, current[1]] : command === 'V' ? [current[0], y + args[0]!] : pointAt(0));
      }
      current = points.at(-1)!;
    }
    corner = next;
  };

  while (at < data.length) {
    const letter = read(COMMAND);
    const command = letter?.toUpperCase() ?? '';
    const count = ARGUMENTS[command];
    if (count === undefined || (command !== 'M' && !paths.length)) {
      if (!data.slice(at).trim()) break;
      // Not valid: what has been started does not count.
      if (path) paths.pop();
      path = undefined;
      const rest = data.slice(at).search(/[mM]/);
      if (rest < 0) break;
      at += rest;
      continue;
    }
    if (command === 'Z') {
      if (path) path.isClosed = isClosed = true;
      path = undefined;
      current = start;
      corner = undefined;
      continue;
    }
    for (let isFirst = true; ; isFirst = false) {
      const args: number[] = [];
      while (args.length < count) {
        const isFlag = command === 'A' && (args.length === 3 || args.length === 4);
        const value = (isFlag ? read(FLAG) : undefined) ?? read(VALUE);
        if (value === undefined) break;
        args.push(Number(value));
      }
      if (args.length < count) break;
      run(command === 'M' && !isFirst ? 'L' : command, args, letter !== command);
    }
  }
  return paths;
}
