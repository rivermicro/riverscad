// What we need from the Manifold library: combining solids and flat shapes. Nothing else knows about it.

import type { CrossSection, Manifold, ManifoldToplevel } from 'manifold-3d';
import type { Matrix, Vector3 } from '../lang/tree';
import { alignTriangles, dropRepeated, joinPoints, replacePoints, type TriangleMesh } from './mesh.ts';
import { dropStraightPoints, type Outline, separateAtPoints, signedArea } from './outlines.ts';

export type Solid = Manifold;
/** Says for the surfaces of a solid which part of the model they come from. */
export type Tag = number;

export type Operation = 'union' | 'difference' | 'intersection';

export interface TaggedMesh extends TriangleMesh {
  /** Consecutive triangles with the same tag. */
  runs: { tag: Tag; start: number; end: number }[];
}

export class Kernel {
  private readonly library: ManifoldToplevel;
  /** The library's memory is not freed by itself. */
  private objects = new Set<{ delete(): void }>();

  /** Whether to work out each step at once. That is slower, as the library can often join steps. */
  private readonly isCareful: boolean;

  constructor(library: ManifoldToplevel, isCareful = false) {
    this.library = library;
    this.isCareful = isCareful;
  }

  private own<T extends { delete(): void }>(object: T): T {
    this.objects.add(object);
    return object;
  }

  /** Frees everything but these. */
  free(kept: Set<unknown>): void {
    for (const object of this.objects) {
      if (kept.has(object)) continue;
      object.delete();
      this.objects.delete(object);
    }
  }

  newTag(): Tag {
    return this.library.Manifold.reserveIDs(1);
  }

  // ---- Solids

  /** Undefined if the mesh is not closed. Mends it if that only takes joining points, or turning or leaving out triangles. */
  toSolid(mesh: TriangleMesh, tag: Tag): { solid: Solid; isMended: boolean } | undefined {
    const joined = joinPoints(mesh);
    const solid = this.tryMesh(mesh, tag) ?? this.tryMesh(joined, tag);
    if (solid) return { solid, isMended: false };
    const { mergeFromVert, mergeToVert } = this.toLibrary(joined, tag).merge(JOIN_DISTANCE);
    const target = Uint32Array.from({ length: joined.points.length / 3 }, (_, i) => i);
    mergeFromVert.forEach((from, i) => (target[from] = mergeToVert[i]!));
    const mended = this.tryMesh(alignTriangles(dropRepeated(replacePoints(joined, target))), tag);
    return mended && { solid: mended, isMended: true };
  }

  private toLibrary(mesh: TriangleMesh, tag: Tag) {
    const { points, triangles, runs } = sortByTag(mesh, tag);
    return new this.library.Mesh64({
      numProp: 3,
      vertProperties: points,
      triVerts: triangles,
      runIndex: Uint32Array.from([0, ...runs.map(({ end }) => end * 3)]),
      runOriginalID: Uint32Array.from(runs, (run) => run.tag),
    });
  }

  private tryMesh(mesh: TriangleMesh, tag: Tag): Solid | undefined {
    try {
      return this.own(new this.library.Manifold(this.toLibrary(mesh, tag)));
    } catch (err) {
      if (err instanceof this.library.ManifoldError) return undefined;
      throw err;
    }
  }

  combine(operation: Operation, solids: Solid[]): Solid {
    const solid = this.own(this.library.Manifold[operation](solids));
    if (this.isCareful) solid.numTri();
    return solid;
  }

  transform(solid: Solid, [a, b, c]: Matrix): Solid {
    // Column by column.
    const columns = [0, 1, 2, 3].flatMap((i) => [a![i]!, b![i]!, c![i]!, i === 3 ? 1 : 0]);
    return this.own(solid.transform(columns as Parameters<Solid['transform']>[0]));
  }

  /** The hull of points. Undefined if they are all in a plane. */
  hullAround(points: Vector3[]): Solid | undefined {
    if (points.length < 4) return undefined;
    const hull = this.own(this.library.Manifold.hull(points));
    return hull.isEmpty() ? undefined : hull;
  }

  /** The parts of a solid that are not connected. */
  separate(solid: Solid): Solid[] {
    return solid.decompose().map((part) => this.own(part));
  }

  volumeOf(solid: Solid): number {
    return solid.volume();
  }

  minkowski(a: Solid, b: Solid): Solid {
    return this.own(a.minkowskiSum(b));
  }

  /** Gives all of a solid the same tag. */
  retag(solid: Solid, tag: Tag): Solid {
    return this.own(solid.asOriginal(tag));
  }

  isEmpty(solid: Solid): boolean {
    return solid.isEmpty();
  }

  boundsOf(solid: Solid): { min: number[]; max: number[] } {
    return solid.boundingBox();
  }

  project(solid: Solid): Outline[] {
    return this.toOutlines(solid.project());
  }

  /** What a solid has at the height of zero. */
  cut(solid: Solid): Outline[] {
    return this.toOutlines(solid.slice(0));
  }

  toMesh(solid: Solid): TaggedMesh {
    const mesh = solid.getMesh64();
    const { numProp, vertProperties, triVerts, runIndex, runOriginalID } = mesh;
    if (numProp !== 3) throw new Error('unexpected mesh layout');
    const runs = Array.from(runOriginalID, (tag, i) => ({ tag, start: runIndex[i]! / 3, end: (runIndex[i + 1] ?? triVerts.length) / 3 }));
    return { points: vertProperties, triangles: triVerts, runs };
  }

  // ---- Flat shapes

  /** What at least one outline goes around, minus what is in holes. */
  unite(outlines: Outline[]): Outline[] {
    return outlines.length ? this.toOutlines(new this.library.CrossSection(outlines)) : [];
  }

  /** What an odd number of outlines go around, which is how polygon() reads them. */
  readPolygon(outlines: Outline[]): Outline[] {
    return this.toOutlines(this.library.CrossSection.evenOdd(outlines));
  }

  combineFlat(operation: Operation, shapes: Outline[][]): Outline[] {
    const sections = shapes.map((outlines) => this.own(new this.library.CrossSection(outlines)));
    return this.toOutlines(this.library.CrossSection[operation](sections));
  }

  hullFlat(shapes: Outline[][]): Outline[] {
    return this.toOutlines(this.library.CrossSection.hull(shapes.flat()));
  }

  triangulate = (outlines: Outline[]): number[] => this.library.triangulate(outlines).flat();

  private toOutlines(section: CrossSection): Outline[] {
    return separateAtPoints(dropStraightPoints(this.own(section).toPolygons())).filter((outline) => signedArea(outline) !== 0);
  }
}

/** Puts triangles with the same tag together. Those without get the given one. */
export function sortByTag({ points, triangles, tags }: TriangleMesh, tag: Tag): TaggedMesh {
  if (!tags) return { points, triangles, runs: [{ tag, start: 0, end: triangles.length / 3 }] };
  const groups = new Map<Tag, number[]>();
  tags.forEach((own, t) => {
    const group = groups.get(own);
    if (group) group.push(t);
    else groups.set(own, [t]);
  });
  const sorted = new Uint32Array(triangles.length);
  let count = 0;
  const runs = [...groups].map(([own, group]) => {
    const start = count;
    for (const t of group) sorted.set(triangles.subarray(t * 3, t * 3 + 3), count++ * 3);
    return { tag: own, start, end: count };
  });
  return { points, triangles: sorted, runs };
}

/** Points that are this close together are meant to be the same one, if a polyhedron is not closed otherwise. */
const JOIN_DISTANCE = 1e-6;
