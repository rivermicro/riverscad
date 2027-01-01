// The Minkowski sum of solids: everywhere that one of them gets while it is moved around in the other.

import type { Kernel, Solid } from './kernel';
import type { TriangleMesh } from './mesh';
import type { Vector3 } from '../lang/tree';

/** Above this many pairs of points, one hull around all of them takes too much memory. */
const MOST_PAIRS = 1_000_000;

interface Part {
  solid: Solid;
  mesh: TriangleMesh;
  /** The corners of its hull. */
  corners: Vector3[];
  isConvex: boolean;
}

export function addSolids(kernel: Kernel, a: Solid, b: Solid): Solid {
  const [partsOfA, partsOfB] = [a, b].map((solid) => kernel.separate(solid).map((part) => inspect(kernel, part))) as [Part[], Part[]];
  return uniteAll(
    kernel,
    partsOfA.flatMap((one) => partsOfB.flatMap((other) => addParts(kernel, one, other))),
  );
}

const uniteAll = (kernel: Kernel, solids: Solid[]): Solid => (solids.length === 1 ? solids[0]! : kernel.combine('union', solids));

function inspect(kernel: Kernel, solid: Solid): Part {
  const mesh = kernel.toMesh(solid);
  const hull = kernel.hullAround(listPoints(mesh));
  const isConvex = !!hull && kernel.volumeOf(hull) - kernel.volumeOf(solid) <= 1e-9 * kernel.volumeOf(hull);
  return { solid, mesh, corners: hull ? listPoints(kernel.toMesh(hull)) : [], isConvex };
}

/** Solids that together are the sum of two solids, each of which is in one piece. */
function addParts(kernel: Kernel, a: Part, b: Part): Solid[] {
  if (a.isConvex && b.isConvex) {
    if (a.corners.length * b.corners.length > MOST_PAIRS) return [kernel.minkowski(a.solid, b.solid)];
    return hullOfSums(kernel, a.corners, b.corners);
  }
  if (a.isConvex) return addParts(kernel, b, a);
  // Where the surfaces do not meet, one of the two is inside the other, and then any of its points will do.
  const moved = (part: Part, [x, y, z]: Vector3) => kernel.transform(part.solid, [[1, 0, 0, x], [0, 1, 0, y], [0, 0, 1, z], [0, 0, 0, 1]]); // prettier-ignore
  const faces = divideSurface(a.mesh);
  if (b.isConvex) return [moved(a, b.corners[0]!), ...faces.flatMap((face) => hullOfSums(kernel, face, b.corners))];
  const facesOfB = divideSurface(b.mesh);
  const pairs = faces.flatMap((face) => facesOfB.flatMap((other) => hullOfSums(kernel, face, other)));
  return [moved(a, pointOf(b.mesh, b.mesh.triangles[0]!)), moved(b, pointOf(a.mesh, a.mesh.triangles[0]!)), ...pairs];
}

function hullOfSums(kernel: Kernel, a: Vector3[], b: Vector3[]): Solid[] {
  const hull = kernel.hullAround(a.flatMap(([x, y, z]) => b.map(([u, v, w]): Vector3 => [x + u, y + v, z + w])));
  return hull ? [hull] : [];
}

const pointOf = ({ points }: TriangleMesh, i: number): Vector3 => [points[i * 3]!, points[i * 3 + 1]!, points[i * 3 + 2]!];

/** The points that are in use. */
export function listPoints(mesh: TriangleMesh): Vector3[] {
  const isUsed = new Uint8Array(mesh.points.length / 3);
  for (const corner of mesh.triangles) isUsed[corner] = 1;
  const list: Vector3[] = [];
  isUsed.forEach((used, i) => used && list.push(pointOf(mesh, i)));
  return list;
}

const subtract = (a: Vector3, b: Vector3): Vector3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a: Vector3, b: Vector3): Vector3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a: Vector3, b: Vector3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** Joins the triangles of a surface to flat convex faces. Fewer faces are less work, but need not be the fewest. */
export function divideSurface(mesh: TriangleMesh): Vector3[][] {
  const { points, triangles } = mesh;
  const pointCount = points.length / 3;
  const faces = new Map<number, { corners: number[]; normal: Vector3 }>();
  /** The face to the left of each edge. */
  const faceAt = new Map<number, number>();
  const keyOf = (from: number, to: number) => from * pointCount + to;
  const edgesOf = (corners: number[]) => corners.map((corner, i) => keyOf(corner, corners[(i + 1) % corners.length]!));
  for (let t = 0; t < triangles.length; t += 3) {
    const corners = [triangles[t]!, triangles[t + 1]!, triangles[t + 2]!];
    const [a, b, c] = corners.map((corner) => pointOf(mesh, corner)) as [Vector3, Vector3, Vector3];
    const normal = cross(subtract(b, a), subtract(c, a));
    const size = Math.hypot(...normal);
    if (!(size > 0)) continue;
    faces.set(t, { corners, normal: normal.map((value) => value / size) as Vector3 });
    for (const edge of edgesOf(corners)) faceAt.set(edge, t);
  }
  const bendsInwards = (from: number, at: number, to: number, normal: Vector3) => {
    const [u, v] = [subtract(pointOf(mesh, at), pointOf(mesh, from)), subtract(pointOf(mesh, to), pointOf(mesh, at))];
    const scale = Math.hypot(...u) * Math.hypot(...v);
    const turn = dot(cross(u, v), normal);
    return turn < -1e-9 * scale || (turn < 1e-9 * scale && dot(u, v) < 0);
  };
  for (const edge of [...faceAt.keys()]) {
    const [from, to] = [Math.floor(edge / pointCount), edge % pointCount];
    const [id, otherId] = [faceAt.get(edge), faceAt.get(keyOf(to, from))];
    if (id === undefined || otherId === undefined || id === otherId) continue;
    const [face, other] = [faces.get(id)!, faces.get(otherId)!];
    if (dot(face.normal, other.normal) < 1 - 1e-12) continue;
    const startingAt = (corners: number[], first: number) => [...corners.slice(corners.indexOf(first)), ...corners.slice(0, corners.indexOf(first))];
    // Around the one face from `to` to `from`, then around the other back to `to`.
    const [one, two] = [startingAt(face.corners, to), startingAt(other.corners, from)];
    if (bendsInwards(one[one.length - 2]!, from, two[1]!, face.normal) || bendsInwards(two[two.length - 2]!, to, one[1]!, face.normal)) continue;
    const corners = [...one, ...two.slice(1, -1)];
    faces.delete(otherId);
    faces.set(id, { corners, normal: face.normal });
    faceAt.delete(edge);
    faceAt.delete(keyOf(to, from));
    for (const joined of edgesOf(corners)) faceAt.set(joined, id);
  }
  return Array.from(faces.values(), ({ corners }) => corners.map((corner) => pointOf(mesh, corner)));
}
