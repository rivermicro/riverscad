// Reads DXF files: the areas that their lines go around. Also measures in them, for dxf_dim() and dxf_cross().

import { boundsOfOutlines, type Outline } from '../geometry/outlines.ts';
import { countFragments } from '../geometry/shapes.ts';
import { cos, sin } from '../lang/trigonometry.ts';
import type { Smoothness, Vector2 } from '../lang/tree';
import type { Drawing } from './drawing';
import { type DxfFile, type Entity, isSupported, numberOf, parseDxf } from './dxfFile.ts';

interface Placement {
  origin: Vector2;
  scale: number;
}

export interface DxfOptions extends Placement {
  path: string;
  /** Only what is on this layer. */
  layer?: string;
  center: boolean;
  smoothness: Smoothness;
}

/** From where to where, four numbers for each line. */
type LineList = number[];

/** Points are on a grid. Those next to each other on it count as the same. */
const GRID = 1024;
/** Blocks in blocks can make many lines out of a small file. */
const MAX_NUMBERS = 40_000_000;

export function readDxf(text: string, options: DxfOptions, warn: (message: string) => void): Drawing[] {
  const file = parseDxf(text, options.path, warn);
  warnAboutEntities(file, options.layer, warn);
  const { points, lines } = joinPoints(collectLines(file, options.layer, options, options.smoothness));
  if (!points.length) return [];
  if (options.center) {
    const { min, max } = boundsOfOutlines([points]);
    for (const point of points) for (const k of [0, 1] as const) point[k] -= (min[k] + max[k]) / 2;
  }
  const outlines = findPaths(points, lines).filter(({ length }) => length > 2);
  return outlines.length ? [{ outlines, rule: 'evenodd' }] : [];
}

const isOn = (layer: string | undefined) => (entity: Entity) => !layer || entity.layer === layer;

function warnAboutEntities({ path, entities, blocks }: DxfFile, layer: string | undefined, warn: (message: string) => void): void {
  const counts = new Map<string, number>();
  for (const list of [...blocks.values(), entities]) {
    for (const entity of list) {
      if (!isSupported(entity) && isOn(layer)(entity)) counts.set(entity.type, (counts.get(entity.type) ?? 0) + 1);
    }
  }
  for (const [type, count] of counts) warn(`Unsupported DXF Entity '${type}' (${count}) in "${path}".`);
}

// ---- Lines

function collectLines({ entities, blocks }: DxfFile, layer: string | undefined, placement: Placement, smoothness: Smoothness): LineList {
  const known = new Map<string, LineList>();
  const linesOfBlock = (name: string): LineList => {
    let lines = known.get(name);
    if (!lines) {
      // A block that has itself in it finds nothing there.
      known.set(name, []);
      lines = draw(blocks.get(name) ?? [], { origin: [0, 0], scale: 1 });
      const joined = joinPoints(lines);
      lines = joined.lines.flatMap((point) => joined.points[point]!);
      known.set(name, lines);
    }
    return lines;
  };
  const draw = (list: Entity[], { origin, scale }: Placement): LineList => {
    const lines: LineList = [];
    for (const entity of list) {
      const x = (numberOf(entity, 10) - origin[0]) * scale;
      const y = (numberOf(entity, 20) - origin[1]) * scale;
      if (entity.type === 'LINE') {
        lines.push(x, y, (numberOf(entity, 11) - origin[0]) * scale, (numberOf(entity, 21) - origin[1]) * scale);
      } else if (entity.type === 'INSERT') {
        const [width, height, angle] = [numberOf(entity, 41, 1) * scale, numberOf(entity, 42, 1) * scale, numberOf(entity, 50)];
        const [c, s] = [cos(angle), sin(angle)];
        const block = linesOfBlock(entity.name);
        if (lines.length + block.length > MAX_NUMBERS) throw new Error('too many lines');
        for (let i = 0; i < block.length; i += 2) {
          const [u, v] = [block[i]! * width, block[i + 1]! * height];
          lines.push(x + u * c - v * s, y + u * s + v * c);
        }
      } else {
        const path = entity.type === 'LWPOLYLINE' ? polyline(entity, origin, scale) : curve(entity, x, y, scale, smoothness);
        for (let i = 1; i < path.length; i++) lines.push(...path[i - 1]!, ...path[i]!);
      }
    }
    return lines;
  };
  return draw(layer ? entities.filter(isOn(layer)) : entities, placement);
}

function polyline(entity: Entity, origin: Vector2, scale: number): Vector2[] {
  const path: Vector2[] = [];
  entity.codes.forEach((code, i) => {
    const value = entity.numbers[i]!;
    if (code === 10) path.push([(value - origin[0]) * scale, -origin[1] * scale]);
    else if (code === 20 && path.length) path.at(-1)![1] = (value - origin[1]) * scale;
  });
  if (numberOf(entity, 70) & 1 && path.length) path.push(path[0]!);
  return path;
}

/** Circles, and parts of circles and ellipses. */
function curve(entity: Entity, x: number, y: number, scale: number, smoothness: Smoothness): Vector2[] {
  let [start, end] = [0, 360];
  /** From the middle to where the angle is zero, and to where it is 90 degrees. */
  let u: Vector2;
  let v: Vector2;
  if (entity.type === 'ELLIPSE') {
    const [dx, dy] = [numberOf(entity, 11) * scale, numberOf(entity, 21) * scale];
    const ratio = numberOf(entity, 40, 1);
    u = [dx, dy];
    v = [-dy * ratio, dx * ratio];
    start = (numberOf(entity, 41) * 180) / Math.PI;
    end = (numberOf(entity, 42, 2 * Math.PI) * 180) / Math.PI;
  } else {
    const radius = numberOf(entity, 40) * scale;
    u = [radius, 0];
    v = [0, radius];
    if (entity.type === 'ARC') [start, end] = [numberOf(entity, 50), numberOf(entity, 51)];
    else if (entity.type !== 'CIRCLE') return [];
  }
  if (end < start) end += 360 * Math.ceil((start - end) / 360);
  const steps = Math.ceil((countFragments(Math.hypot(...u), smoothness) * (end - start)) / 360 - 1e-9);
  return Array.from({ length: steps + 1 }, (_, i): Vector2 => {
    const angle = start + ((end - start) * i) / steps;
    const [c, s] = [cos(angle), sin(angle)];
    return [x + u[0] * c + v[0] * s, y + u[1] * c + v[1] * s];
  });
}

// ---- Paths

/** Halves go away from zero. */
const toGrid = (value: number): number => Math.sign(value) * Math.round(Math.abs(value) * GRID);

/** Makes one point of the ends that are in the same place. `lines` has the numbers of their points, two for each line. */
function joinPoints(list: LineList): { points: Vector2[]; lines: number[] } {
  const points: Vector2[] = [];
  /** By column and row of the grid. */
  const columns = new Map<number, Map<number, number>>();
  const find = (x: number, y: number): number => {
    const exact = columns.get(x)?.get(y);
    if (exact !== undefined) return exact;
    for (let i = x - 1; i <= x + 1; i++) {
      const column = columns.get(i);
      if (!column) continue;
      for (let j = y - 1; j <= y + 1; j++) {
        const near = column.get(j);
        if (near !== undefined) return near;
      }
    }
    let column = columns.get(x);
    if (!column) columns.set(x, (column = new Map()));
    column.set(y, points.length);
    return points.push([x / GRID, y / GRID]) - 1;
  };
  const lines: number[] = [];
  for (let i = 0; i < list.length; i += 4) {
    if (!(Number.isFinite(list[i]! + list[i + 1]!) && Number.isFinite(list[i + 2]! + list[i + 3]!))) continue;
    const a = find(toGrid(list[i]!), toGrid(list[i + 1]!));
    const b = find(toGrid(list[i + 2]!), toGrid(list[i + 3]!));
    if (a !== b) lines.push(a, b);
  }
  return { points, lines };
}

/** Follows lines from end to end: first from the ends that only one line has, then those that go around. */
function findPaths(points: Vector2[], lines: number[]): Outline[] {
  const count = lines.length / 2;
  // The lines at each point, in order: those of point p are from firsts[p] to firsts[p + 1].
  const firsts = new Uint32Array(points.length + 2);
  for (const point of lines) firsts[point + 2]!++;
  for (let i = 2; i < firsts.length; i++) firsts[i]! += firsts[i - 1]!;
  const linesAt = new Uint32Array(lines.length);
  for (let i = 0; i < lines.length; i++) linesAt[firsts[lines[i]! + 1]!++] = i >> 1;
  const nextAt = firsts.slice();

  const isUsed = new Uint8Array(count);
  /** How many lines at each point are not used yet. */
  const left = Uint32Array.from(points, (_, point) => firsts[point + 1]! - firsts[point]!);
  const follow = (line: number, from: number): number[] => {
    const path = [from];
    for (let current: number | undefined = line, point = from; current !== undefined; ) {
      isUsed[current] = 1;
      left[point]!--;
      point = lines[2 * current]! === point ? lines[2 * current + 1]! : lines[2 * current]!;
      left[point]!--;
      path.push(point);
      while (nextAt[point]! < firsts[point + 1]! && isUsed[linesAt[nextAt[point]!]!]) nextAt[point]!++;
      current = nextAt[point]! < firsts[point + 1]! ? linesAt[nextAt[point]!] : undefined;
    }
    return path;
  };

  const paths: number[][] = [];
  for (let i = 0; i < count; i++) {
    if (isUsed[i]) continue;
    const start = [lines[2 * i]!, lines[2 * i + 1]!].find((point) => left[point] === 1);
    if (start !== undefined) paths.push(follow(i, start));
  }
  for (let i = 0; i < count; i++) if (!isUsed[i]) paths.push(follow(i, lines[2 * i]!).slice(0, -1));
  return paths.map((path) => path.map((point) => points[point]!));
}

// ---- Measuring

/** Undefined if the file has no such dimension, 'unsupported' if we cannot tell what it measures. */
export function measureDimension({ dimensions }: DxfFile, name: string, layer: string, { origin, scale }: Placement): number | 'unsupported' | undefined {
  const entity = dimensions.filter(isOn(layer)).find((dimension) => !name || dimension.name === name);
  if (!entity) return undefined;
  const at = (k: number): Vector2 => [numberOf(entity, 10 + k), numberOf(entity, 20 + k)];
  const between = (from: Vector2, to: Vector2): Vector2 => [to[0] - from[0], to[1] - from[1]];
  /** From 0 to 360. */
  const angleOf = ([x, y]: Vector2) => ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
  const type = numberOf(entity, 70);
  const line = between(at(3), at(4));
  const arm = between(at(5), at(0));
  switch (type & 7) {
    case 0: // across or up, or at an angle
      return Math.abs((line[0] * cos(numberOf(entity, 50)) + line[1] * sin(numberOf(entity, 50))) * scale);
    case 1: // along the line
      return Math.hypot(...line) * scale;
    case 2: // an angle
      return Math.abs(angleOf(arm) - angleOf(line));
    case 3: // across a circle
    case 4: // from its middle
      return Math.hypot(...arm) * scale;
    case 6: // where something is
      return type & 64 ? (at(3)[0] - origin[0]) * scale : (at(3)[1] - origin[1]) * scale;
    default:
      return 'unsupported';
  }
}

/** Where the first two lines that touch no others meet, if they go on for long enough. */
export function findCross(file: DxfFile, layer: string, placement: Placement): Vector2 | undefined {
  const { points, lines } = joinPoints(collectLines(file, layer, placement, { fn: 0, fa: 12, fs: 2 }));
  const [first, second] = findPaths(points, lines).filter(({ length }) => length === 2);
  if (!first || !second) return undefined;
  const [[x, y], [x2, y2]] = first as [Vector2, Vector2];
  const [[u, v], [u2, v2]] = second as [Vector2, Vector2];
  const turn = (x2 - x) * (v2 - v) - (y2 - y) * (u2 - u);
  if (!turn) return undefined;
  const part = ((u - x) * (v2 - v) - (v - y) * (u2 - u)) / turn;
  return [x + part * (x2 - x), y + part * (y2 - y)];
}
