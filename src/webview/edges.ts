// Finds the edges of a model: where two faces meet at an angle, or have different colours. The
// lines between triangles of the same flat face are left out.

import type { Mesh } from '../engine/protocol';

export interface Edges {
  /** Two points of xyz for each edge. */
  positions: Float32Array;
  /** A triangle next to each edge. */
  triangles: Uint32Array;
}

/** How far corners can be from where they should be, for each unit of distance from the origin. */
const PRECISION = 1e-6;

export function findEdges(mesh: Mesh): Edges {
  const { positions, colors } = mesh;
  const corners = joinPoints(mesh);
  const count = corners.length / 3;
  const twins = findTwins(corners);
  const tolerance = PRECISION * positions.reduce((most, value) => Math.max(most, Math.abs(value)), 0);

  const normals = new Float64Array(count * 3);
  /** The triangle whose plane counts: another one for those too narrow to have their own. */
  const planes = Uint32Array.from({ length: count }, (_, t) => t);
  const narrow: number[] = [];
  for (let t = 0; t < count; t++) {
    const [a, b, c] = [corners[t * 3]! * 3, corners[t * 3 + 1]! * 3, corners[t * 3 + 2]! * 3];
    const [ux, uy, uz] = [positions[b]! - positions[a]!, positions[b + 1]! - positions[a + 1]!, positions[b + 2]! - positions[a + 2]!];
    const [vx, vy, vz] = [positions[c]! - positions[a]!, positions[c + 1]! - positions[a + 1]!, positions[c + 2]! - positions[a + 2]!];
    const [x, y, z] = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
    const size = Math.hypot(x, y, z);
    const sides = [Math.hypot(ux, uy, uz), Math.hypot(vx - ux, vy - uy, vz - uz), Math.hypot(vx, vy, vz)];
    const longest = Math.max(...sides);
    if (size <= tolerance * longest) {
      narrow.push(t);
      const twin = twins[t * 3 + sides.indexOf(longest)]!;
      if (twin >= 0) planes[t] = Math.floor(twin / 3);
    }
    normals[t * 3] = x / (size || 1);
    normals[t * 3 + 1] = y / (size || 1);
    normals[t * 3 + 2] = z / (size || 1);
  }
  // Narrow ones can be next to each other.
  for (let round = 0; round < 4; round++) for (const t of narrow) planes[t] = planes[planes[t]!]!;

  /** How far a triangle is from the plane of another at most. */
  const distance = (plane: number, t: number): number => {
    const from = corners[plane * 3]! * 3;
    let most = 0;
    for (let k = 0; k < 3; k++) {
      const point = corners[t * 3 + k]! * 3;
      let sum = 0;
      for (let axis = 0; axis < 3; axis++) sum += normals[plane * 3 + axis]! * (positions[point + axis]! - positions[from + axis]!);
      most = Math.max(most, Math.abs(sum));
    }
    return most;
  };
  const isSameColor = (a: number, b: number): boolean => {
    // Without alpha there is no colour, only a note of whether something was cut away.
    if (colors[a * 4 + 3] === 0 && colors[b * 4 + 3] === 0) return true;
    return [0, 1, 2, 3].every((k) => colors[a * 4 + k] === colors[b * 4 + k]);
  };
  const isFlat = (one: number, two: number): boolean => {
    const [a, b] = [planes[one]!, planes[two]!];
    if (a === b) return true;
    const turn = normals[a * 3]! * normals[b * 3]! + normals[a * 3 + 1]! * normals[b * 3 + 1]! + normals[a * 3 + 2]! * normals[b * 3 + 2]!;
    return turn > 0 && Math.min(distance(a, b), distance(b, a)) <= 4 * tolerance;
  };

  const found: number[] = [];
  for (let h = 0; h < corners.length; h++) {
    const twin = twins[h]!;
    // Each edge has two sides, and one of them is enough.
    if (twin > h || (twin >= 0 && isSameColor(Math.floor(h / 3), Math.floor(twin / 3)) && isFlat(Math.floor(h / 3), Math.floor(twin / 3)))) continue;
    found.push(h);
  }
  const result = { positions: new Float32Array(found.length * 6), triangles: new Uint32Array(found.length) };
  found.forEach((h, i) => {
    const [from, to] = [corners[h]! * 3, corners[following(h)]! * 3];
    result.positions.set(positions.subarray(from, from + 3), i * 6);
    result.positions.set(positions.subarray(to, to + 3), i * 6 + 3);
    result.triangles[i] = Math.floor(h / 3);
  });
  return result;
}

const following = (h: number): number => (h % 3 === 2 ? h - 2 : h + 1);

/** A table for finding numbers by others, much faster than a Map with millions of them. */
const tableFor = (entries: number): Int32Array => new Int32Array(2 ** Math.ceil(Math.log2(entries * 2 + 2))).fill(-1);
const hash = (a: number, b: number, c: number): number => {
  const mixed = Math.imul(Math.imul(Math.imul(a, 0x9e3779b1) ^ b, 0x85ebca6b) ^ c, 0xc2b2ae35);
  return (mixed ^ (mixed >>> 15)) >>> 0;
};

/** The corners of the triangles, with the same number for points in the same place. */
function joinPoints({ positions, indices }: Mesh): Uint32Array {
  const bits = new Int32Array(positions.buffer, positions.byteOffset, positions.length);
  const table = tableFor(positions.length / 3);
  const first = new Uint32Array(positions.length / 3);
  // Zero can have a sign, which makes it another number here, but not another place.
  const at = (i: number) => (positions[i] === 0 ? 0 : bits[i]!);
  for (let point = 0; point < first.length; point++) {
    const [x, y, z] = [at(point * 3), at(point * 3 + 1), at(point * 3 + 2)];
    let slot = hash(x, y, z) & (table.length - 1);
    for (; table[slot] !== -1; slot = (slot + 1) & (table.length - 1)) {
      const other = table[slot]! * 3;
      if (at(other) === x && at(other + 1) === y && at(other + 2) === z) break;
    }
    if (table[slot] === -1) table[slot] = point;
    first[point] = table[slot]!;
  }
  return indices.map((point) => first[point]!);
}

/** For each side of a triangle, the same side of the one next to it, or -1 if there is none. */
function findTwins(corners: Uint32Array): Int32Array {
  const twins = new Int32Array(corners.length).fill(-1);
  const table = tableFor(corners.length);
  for (let h = 0; h < corners.length; h++) {
    const [from, to] = [corners[h]!, corners[following(h)]!];
    let slot = hash(Math.min(from, to), Math.max(from, to), 0) & (table.length - 1);
    for (; table[slot] !== -1; slot = (slot + 1) & (table.length - 1)) {
      const other = table[slot]!;
      // Where four meet, any two that go in opposite directions are a pair.
      if (twins[other] === -1 && corners[other] === to && corners[following(other)] === from) {
        twins[other] = h;
        twins[h] = other;
        break;
      }
    }
    if (table[slot] === -1) table[slot] = h;
  }
  return twins;
}
