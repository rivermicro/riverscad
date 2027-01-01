// Triangle meshes, as plain data.

import type { Matrix } from '../lang/tree';

export interface TriangleMesh {
  /** x, y and z of each point. */
  points: Float64Array;
  /** Three points for each triangle, counter-clockwise seen from outside. */
  triangles: Uint32Array;
  /** What each triangle belongs to, if that is not the same for all. */
  tags?: Uint32Array;
}

export const isEmptyMesh = ({ triangles }: TriangleMesh): boolean => triangles.length === 0;

/** How many times larger a matrix makes the volume of shapes. */
const growth = ([a, b, c]: Matrix): number =>
  a![0]! * (b![1]! * c![2]! - b![2]! * c![1]!) - a![1]! * (b![0]! * c![2]! - b![2]! * c![0]!) + a![2]! * (b![0]! * c![1]! - b![1]! * c![0]!);

/** Whether a matrix turns shapes inside out, as a mirror does. */
export const isMirroring = (matrix: Matrix): boolean => growth(matrix) < 0;

/** Whether a matrix leaves nothing of the volume of shapes. */
export const isFlattening = (matrix: Matrix): boolean => growth(matrix) === 0;

export function transformMesh({ points, triangles, tags }: TriangleMesh, matrix: Matrix): TriangleMesh {
  const [a, b, c] = matrix as [number[], number[], number[]];
  const moved = new Float64Array(points.length);
  for (let i = 0; i < points.length; i += 3) {
    const [x, y, z] = [points[i]!, points[i + 1]!, points[i + 2]!];
    moved[i] = a[0]! * x + a[1]! * y + a[2]! * z + a[3]!;
    moved[i + 1] = b[0]! * x + b[1]! * y + b[2]! * z + b[3]!;
    moved[i + 2] = c[0]! * x + c[1]! * y + c[2]! * z + c[3]!;
  }
  return { points: moved, triangles: isMirroring(matrix) ? flip(triangles) : triangles, tags };
}

/** Turns all triangles the other way round. */
export function flip(triangles: Uint32Array): Uint32Array {
  const flipped = triangles.slice();
  for (let i = 0; i < flipped.length; i += 3) {
    flipped[i] = triangles[i + 1]!;
    flipped[i + 1] = triangles[i]!;
  }
  return flipped;
}

/** The smallest box around the points that are in use. */
export function boundsOf({ points, triangles }: TriangleMesh): { min: number[]; max: number[] } {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (const corner of triangles) {
    for (let k = 0; k < 3; k++) {
      const value = points[corner * 3 + k]!;
      if (value < min[k]!) min[k] = value;
      if (value > max[k]!) max[k] = value;
    }
  }
  return { min, max };
}

/** Points at the same place become one, and triangles without area that come from that are left out. */
export function joinPoints({ points, triangles, tags }: TriangleMesh): TriangleMesh {
  const count = points.length / 3;
  const target = new Uint32Array(count);
  const joined = new Float64Array(points.length);
  // Open addressing, as a Map with strings as keys takes most of the time for big meshes.
  let size = 16;
  while (size < count * 2) size *= 2;
  const table = new Int32Array(size).fill(-1);
  const numbers = new Float64Array(3);
  const bits = new Uint32Array(numbers.buffer);
  let used = 0;
  for (let i = 0; i < count; i++) {
    // Adding zero makes minus zero plain zero.
    for (let k = 0; k < 3; k++) numbers[k] = points[i * 3 + k]! + 0;
    let hash = 0;
    for (let k = 0; k < 6; k++) hash = Math.imul(hash ^ bits[k]!, 0x9e3779b1) ^ (hash >>> 15);
    let slot = (hash ^ (hash >>> 13)) & (size - 1);
    for (;;) {
      const known = table[slot]!;
      if (known < 0) {
        table[slot] = used;
        joined.set(numbers, used * 3);
        target[i] = used++;
        break;
      }
      if (joined[known * 3] === numbers[0] && joined[known * 3 + 1] === numbers[1] && joined[known * 3 + 2] === numbers[2]) {
        target[i] = known;
        break;
      }
      slot = (slot + 1) & (size - 1);
    }
  }
  return replacePoints({ points: joined.slice(0, used * 3), triangles, tags }, target);
}

/** The same for a mesh with four bytes of colour for each triangle. */
export function joinColored(mesh: TriangleMesh, colors?: Uint8Array): { mesh: TriangleMesh; colors?: Uint8Array } {
  if (!colors) return { mesh: joinPoints(mesh) };
  const { points, triangles, tags } = joinPoints({ ...mesh, tags: Uint32Array.from({ length: mesh.triangles.length / 3 }, (_, t) => t) });
  const kept = new Uint8Array(tags!.length * 4);
  tags!.forEach((from, t) => kept.set(colors.subarray(from * 4, from * 4 + 4), t * 4));
  return { mesh: { points, triangles }, colors: kept };
}

/** Leaves out triangles that are there a second time. */
export function dropRepeated({ points, triangles, tags }: TriangleMesh): TriangleMesh {
  const seen = new Set<string>();
  const kept: number[] = [];
  for (let t = 0; t * 3 < triangles.length; t++) {
    const [a, b, c] = triangles.subarray(t * 3, t * 3 + 3) as unknown as [number, number, number];
    // The same one can start at another corner.
    const key = a < b && a < c ? `${a} ${b} ${c}` : b < c ? `${b} ${c} ${a}` : `${c} ${a} ${b}`;
    if (!seen.has(key)) kept.push(t);
    seen.add(key);
  }
  if (kept.length * 3 === triangles.length) return { points, triangles, tags };
  return { points, triangles: Uint32Array.from(kept.flatMap((t) => [...triangles.subarray(t * 3, t * 3 + 3)])), tags: tags && Uint32Array.from(kept, (t) => tags[t]!) };
}

/** Uses other points in place of those that are there. Triangles with the same point twice are left out. */
export function replacePoints({ points, triangles, tags }: TriangleMesh, target: Uint32Array): TriangleMesh {
  const kept = new Uint32Array(triangles.length);
  const keptTags = tags?.slice();
  let count = 0;
  for (let i = 0; i < triangles.length; i += 3) {
    const [a, b, c] = [target[triangles[i]!]!, target[triangles[i + 1]!]!, target[triangles[i + 2]!]!];
    if (a === b || b === c || c === a) continue;
    kept[count * 3] = a;
    kept[count * 3 + 1] = b;
    kept[count * 3 + 2] = c;
    if (keptTags) keptTags[count] = tags![i / 3]!;
    count++;
  }
  return { points, triangles: kept.slice(0, count * 3), tags: keptTags?.slice(0, count) };
}

/** Puts several meshes into one, as they are. The tags are for those that have none. */
export function joinMeshes(meshes: TriangleMesh[], tag: number): TriangleMesh {
  if (meshes.length === 1) return meshes[0]!;
  const sum = (sizes: number[]) => sizes.reduce((total, size) => total + size, 0);
  const points = new Float64Array(sum(meshes.map((mesh) => mesh.points.length)));
  const triangles = new Uint32Array(sum(meshes.map((mesh) => mesh.triangles.length)));
  const tags = meshes.some((mesh) => mesh.tags) ? new Uint32Array(triangles.length / 3).fill(tag) : undefined;
  let [point, corner] = [0, 0];
  for (const mesh of meshes) {
    points.set(mesh.points, point);
    triangles.set(mesh.triangles.map((index) => index + point / 3), corner);
    if (mesh.tags) tags!.set(mesh.tags, corner / 3);
    point += mesh.points.length;
    corner += mesh.triangles.length;
  }
  return { points, triangles, tags };
}

/**
 * Turns triangles so that neighbours agree, and each connected part has its outside outside.
 * That mends polyhedra with some faces the wrong way round.
 */
export function alignTriangles({ points, triangles, tags }: TriangleMesh): TriangleMesh {
  const count = triangles.length / 3;
  const pointCount = points.length / 3;
  const edges = new Map<number, number[]>();
  for (let t = 0; t < count; t++) {
    for (let k = 0; k < 3; k++) {
      const [from, to] = [triangles[t * 3 + k]!, triangles[t * 3 + ((k + 1) % 3)]!];
      const key = Math.min(from, to) * pointCount + Math.max(from, to);
      // Kept with its direction: below zero if it goes from the higher to the lower point.
      const use = from < to ? t + 1 : -(t + 1);
      const uses = edges.get(key);
      if (uses) uses.push(use);
      else edges.set(key, [use]);
    }
  }
  const turned = new Int8Array(count); // 0 if not seen yet, 1 as it was, -1 turned
  const result = triangles.slice();
  for (let first = 0; first < count; first++) {
    if (turned[first]) continue;
    const part = [first];
    turned[first] = 1;
    let volume = 0;
    for (let next = 0; next < part.length; next++) {
      const t = part[next]!;
      const corners = [triangles[t * 3]!, triangles[t * 3 + 1]!, triangles[t * 3 + 2]!];
      volume += turned[t]! * signedVolume(points, corners[0]!, corners[1]!, corners[2]!);
      for (let k = 0; k < 3; k++) {
        const [from, to] = [corners[k]!, corners[(k + 1) % 3]!];
        const uses = edges.get(Math.min(from, to) * pointCount + Math.max(from, to))!;
        if (uses.length !== 2) continue;
        const [one, other] = Math.abs(uses[0]!) - 1 === t ? [uses[0]!, uses[1]!] : [uses[1]!, uses[0]!];
        const neighbour = Math.abs(other) - 1;
        if (turned[neighbour]) continue;
        // Neighbours go along their common edge in opposite directions.
        turned[neighbour] = one > 0 === other > 0 ? -turned[t]! : turned[t]!;
        part.push(neighbour);
      }
    }
    for (const t of part) {
      if (turned[t]! * (volume < 0 ? -1 : 1) > 0) continue;
      result[t * 3] = triangles[t * 3 + 1]!;
      result[t * 3 + 1] = triangles[t * 3]!;
    }
  }
  return { points, triangles: result, tags };
}

const signedVolume = (p: Float64Array, a: number, b: number, c: number): number => {
  const [ax, ay, az] = [p[a * 3]!, p[a * 3 + 1]!, p[a * 3 + 2]!];
  const [bx, by, bz] = [p[b * 3]!, p[b * 3 + 1]!, p[b * 3 + 2]!];
  const [cx, cy, cz] = [p[c * 3]!, p[c * 3 + 1]!, p[c * 3 + 2]!];
  return ax * (by * cz - bz * cy) + ay * (bz * cx - bx * cz) + az * (bx * cy - by * cx);
};
