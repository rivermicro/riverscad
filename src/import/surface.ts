// surface(): heights on a grid, from a text file or an image.

import type { TriangleMesh } from '../geometry/mesh';
import { Lines, toNumber } from './lines.ts';
import type { Image } from './png';

/** Rows of the same length. The first one is at the front, where y is zero. */
export interface Heights {
  columns: number;
  rows: number;
  values: Float64Array;
  /** Where the bottom is. */
  bottom: number;
}

/** Numbers in lines. Short lines go on with zeros. Throws an error if there is something else. */
export function readHeights(text: string): Heights {
  const lines = new Lines(text);
  const rows: number[][] = [];
  for (let line = lines.read(); line !== undefined; line = lines.read()) {
    if (!line || line.startsWith('#')) continue;
    rows.push(line.split(/\s+/).map((word) => {
      const value = toNumber(word);
      if (Number.isNaN(value)) throw new Error(`'${word}' in line ${lines.number} is not a number`);
      return value;
    }));
  }
  const columns = rows.reduce((most, { length }) => Math.max(most, length), 0);
  const values = new Float64Array(columns * rows.length);
  let least = 1; // heights above that start from zero
  rows.forEach((row, i) => {
    values.set(row, i * columns);
    for (const value of row) least = Math.min(least, value);
  });
  return { columns, rows: rows.length, values, bottom: least - 1 };
}

/** White is 100 high. */
export function toHeights({ width, height, brightness }: Image, isInverted: boolean): Heights {
  const values = new Float64Array(width * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const value = brightness[(height - 1 - y) * width + x]!;
      values[y * width + x] = ((isInverted ? 1 - value : value) * 100) / 255;
    }
  }
  return { columns: width, rows: height, values, bottom: values.reduce((least, value) => Math.min(least, value)) - 1 };
}

/** A solid with a flat bottom. Each square has a point in the middle. */
export function buildSurface({ columns, rows, values, bottom }: Heights, isCentered: boolean): TriangleMesh | undefined {
  if (columns < 2 || rows < 2) return undefined;
  const [dx, dy] = isCentered ? [(1 - columns) / 2, (1 - rows) / 2] : [0, 0];
  const points: number[] = [];
  const triangles: number[] = [];
  const top = (x: number, y: number) => y * columns + x;
  for (let y = 0; y < rows; y++) for (let x = 0; x < columns; x++) points.push(x + dx, y + dy, values[top(x, y)]!);
  for (let y = 0; y + 1 < rows; y++) {
    for (let x = 0; x + 1 < columns; x++) {
      const corners = [top(x, y), top(x + 1, y), top(x + 1, y + 1), top(x, y + 1)];
      const middle = points.length / 3;
      points.push(x + 0.5 + dx, y + 0.5 + dy, corners.reduce((sum, corner) => sum + values[corner]!, 0) / 4);
      corners.forEach((corner, i) => triangles.push(corner, corners[(i + 1) % 4]!, middle));
    }
  }

  // The bottom only has points along its sides, in the same order as they are here.
  const sides = [
    Array.from({ length: columns - 1 }, (_, i) => top(i, 0)),
    Array.from({ length: rows - 1 }, (_, i) => top(columns - 1, i)),
    Array.from({ length: columns - 1 }, (_, i) => top(columns - 1 - i, rows - 1)),
    Array.from({ length: rows - 1 }, (_, i) => top(0, rows - 1 - i)),
  ];
  const around = sides.flat();
  const first = points.length / 3;
  for (const corner of around) points.push(points[corner * 3]!, points[corner * 3 + 1]!, bottom);
  around.forEach((corner, i) => {
    const next = (i + 1) % around.length;
    triangles.push(first + i, first + next, around[next]!, first + i, around[next]!, corner);
  });
  const count = around.length;
  const half = columns + rows - 2;
  // Two sides that meet in a corner, each as a ladder up to the line between the other two corners.
  const addLadder = (corner: number, along: number, back: number) => {
    const at = (i: number) => first + ((corner + i + count) % count);
    for (let i = 0; i < Math.max(along, back); i++) {
      const [a, b] = [Math.min(i, along), Math.min(i + 1, along)];
      const [c, d] = [Math.min(i, back), Math.min(i + 1, back)];
      if (i > 0 && c !== d) triangles.push(at(a), at(-c), at(-d));
      if (a !== b) triangles.push(at(a), at(-d), at(b));
    }
  };
  addLadder(0, columns - 1, rows - 1);
  addLadder(half, columns - 1, rows - 1);
  return { points: Float64Array.from(points), triangles: Uint32Array.from(triangles) };
}
