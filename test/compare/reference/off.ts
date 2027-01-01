import type { Mesh } from '../../../src/engine/protocol';
import type { Vector2 } from '../../../src/lang/tree';
import { divideFour } from '../../../src/geometry/polyhedron.ts';

/** Parses the OFF text that OpenSCAD exports, including per-face colours. */
export function parseOff(text: string): Mesh {
  const lines = text.split('\n');
  const header = /^OFF\s+(\d+)\s+(\d+)/.exec(lines[0]);
  if (!header) throw new Error('unexpected OFF header');
  const vertexCount = Number(header[1]);
  const faceCount = Number(header[2]);
  if (lines.length < 1 + vertexCount + faceCount) throw new Error('truncated OFF data');

  const positions = new Float32Array(vertexCount * 3);
  for (let i = 0; i < vertexCount; i++) {
    const v = lines[1 + i].split(' ');
    positions[i * 3] = Number(v[0]);
    positions[i * 3 + 1] = Number(v[1]);
    positions[i * 3 + 2] = Number(v[2]);
  }

  const indices: number[] = [];
  const colors: number[] = [];
  for (let i = 0; i < faceCount; i++) {
    const f = lines[1 + vertexCount + i].trim().split(' ').map(Number);
    const n = f[0];
    const face = f.slice(1, 1 + n);
    const color = f.slice(1 + n);
    const [r, g, b, a] = color.length >= 3 ? [color[0], color[1], color[2], color[3] ?? 255] : [0, 0, 0, 0];
    const triangles = n === 3 ? face : triangulate(face, positions);
    for (let t = 0; t < triangles.length; t += 3) {
      indices.push(triangles[t], triangles[t + 1], triangles[t + 2]);
      colors.push(r, g, b, a);
    }
  }
  return { positions, indices: Uint32Array.from(indices), colors: Uint8Array.from(colors) };
}

// What the engine fills in when only some faces have a colour, or when a part was cut away.
const DEFAULT_FACE = [249, 215, 44, 255];
const DEFAULT_CUT = [157, 203, 81, 255];

/** Marks the engine's default colours as no colour, so that the viewer can use its own. */
export function clearDefaultColors(mesh: Mesh): Mesh {
  const { colors } = mesh;
  for (let i = 0; i < colors.length; i += 4) {
    const is = (color: number[]) => color.every((c, k) => colors[i + k] === c);
    if (is(DEFAULT_CUT)) colors.set([1, 0, 0, 0], i);
    else if (is(DEFAULT_FACE)) colors.set([0, 0, 0, 0], i);
  }
  return mesh;
}

/**
 * Ear clipping for one planar face. OpenSCAD passes polyhedron() faces through
 * untouched, so they can be concave and a triangle fan would be wrong.
 */
function triangulate(face: number[], positions: Float32Array): number[] {
  // Newell's method: a normal that is right for concave polygons too.
  const normal = [0, 0, 0];
  for (let i = 0; i < face.length; i++) {
    const a = face[i] * 3;
    const b = face[(i + 1) % face.length] * 3;
    for (let k = 0; k < 3; k++) {
      const u = (k + 1) % 3;
      const v = (k + 2) % 3;
      normal[k] += (positions[a + u] - positions[b + u]) * (positions[a + v] + positions[b + v]);
    }
  }
  // Project along the dominant axis, keeping the polygon counter-clockwise.
  const size = normal.map(Math.abs);
  const axis = size[0] > size[1] ? (size[0] > size[2] ? 0 : 2) : size[1] > size[2] ? 1 : 2;
  const sign = normal[axis] < 0 ? -1 : 1;
  const u = (axis + 1) % 3;
  const v = (axis + 2) % 3;

  const cross = (a: number, b: number, c: number): number =>
    sign *
    ((positions[b * 3 + u] - positions[a * 3 + u]) * (positions[c * 3 + v] - positions[a * 3 + v]) -
      (positions[b * 3 + v] - positions[a * 3 + v]) * (positions[c * 3 + u] - positions[a * 3 + u]));

  if (face.length === 4) {
    const flat = face.map((p): Vector2 => [sign * positions[p * 3 + u], positions[p * 3 + v]]);
    const quick = divideFour(flat as [Vector2, Vector2, Vector2, Vector2]);
    if (quick) return quick.map((corner) => face[corner]);
  }

  const rest = face.slice();
  const out: number[] = [];
  while (rest.length > 3) {
    const n = rest.length;
    let ear = -1;
    for (let i = 0; i < n && ear < 0; i++) {
      const a = rest[(i + n - 1) % n];
      const b = rest[i];
      const c = rest[(i + 1) % n];
      if (cross(a, b, c) <= 0) continue;
      const blocked = rest.some(
        (p) =>
          p !== a && p !== b && p !== c && cross(a, b, p) >= 0 && cross(b, c, p) >= 0 && cross(c, a, p) >= 0,
      );
      if (!blocked) ear = i;
    }
    // No ear means a degenerate or self-intersecting face; clip anyway so this always ends.
    if (ear < 0) ear = 0;
    out.push(rest[(ear + n - 1) % n], rest[ear], rest[(ear + 1) % n]);
    rest.splice(ear, 1);
  }
  out.push(rest[0], rest[1], rest[2]);
  return out;
}
