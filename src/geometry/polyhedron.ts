// polyhedron(): any points and faces, which need not make a proper solid.

import type { Polyhedron, Vector2 } from '../lang/tree';
import type { Triangulate } from './extrude';
import type { TriangleMesh } from './mesh';

/** OpenSCAD's faces are clockwise seen from outside. Ours are not. */
export function toTriangles({ points, faces }: Polyhedron, triangulate: Triangulate): TriangleMesh {
  const triangles = faces.flatMap((face) => divideFace(face.slice().reverse(), points, triangulate));
  return { points: Float64Array.from(points.flat()), triangles: Uint32Array.from(triangles) };
}

/** Makes triangles of a face that is given counter-clockwise, which they are then too. */
export function divideFace(face: number[], points: number[][], triangulate: Triangulate): number[] {
  if (face.length === 3) return face;
  // Newell's method, which gives a normal for faces with corners that point inwards too.
  const normal = [0, 0, 0];
  face.forEach((index, i) => {
    const [p, q] = [points[index]!, points[face[(i + 1) % face.length]!]!];
    for (let k = 0; k < 3; k++) {
      const [u, v] = [(k + 1) % 3, (k + 2) % 3];
      normal[k]! += (p[u]! - q[u]!) * (p[v]! + q[v]!);
    }
  });
  const sizes = normal.map(Math.abs);
  const axis = sizes.indexOf(Math.max(...sizes));
  const [u, v] = normal[axis]! < 0 ? [(axis + 2) % 3, (axis + 1) % 3] : [(axis + 1) % 3, (axis + 2) % 3];
  const flat = face.map((index): Vector2 => [points[index]![u]!, points[index]![v]!]);
  const quick = flat.length === 4 && divideFour(flat as [Vector2, Vector2, Vector2, Vector2]);
  if (quick) return quick.map((corner) => face[corner]!);
  const divided = triangulate([flat]);
  // A face that crosses itself or has no area may not come back whole. Then it has to do with a fan.
  if (divided.length === (face.length - 2) * 3) return divided.map((corner) => face[corner]!);
  return face.slice(1, -1).flatMap((corner, i) => [face[0]!, corner, face[i + 2]!]);
}

/** Four points need not be in a plane, so it matters which diagonal is used. OpenSCAD prefers triangles without sharp corners. */
export function divideFour([a, b, c, d]: [Vector2, Vector2, Vector2, Vector2]): number[] | undefined {
  const isCorner = (p: Vector2, q: Vector2, r: Vector2) => (q[0] - p[0]) * (r[1] - q[1]) - (q[1] - p[1]) * (r[0] - q[0]) > 0;
  if (!isCorner(a, b, c) || !isCorner(b, c, d) || !isCorner(c, d, a) || !isCorner(d, a, b)) return undefined;
  const angle = (p: Vector2, q: Vector2, r: Vector2) => {
    const [ux, uy, vx, vy] = [p[0] - q[0], p[1] - q[1], r[0] - q[0], r[1] - q[1]];
    return Math.atan2(Math.abs(ux * vy - uy * vx), ux * vx + uy * vy);
  };
  return angle(a, b, c) + angle(c, d, a) <= Math.PI ? [0, 1, 2, 0, 2, 3] : [0, 1, 3, 1, 2, 3];
}
