// Turns the surface of a mesh into flat faces as CAD programs have them, with the edges around each.

import { type Flat, following, type Shape } from './shape.ts';
import { cross, dot, lengthOf, subtract, unit, type Vector } from './vectors.ts';

/** The sine of the angle at which two edges still count as one. */
const STRAIGHT = 1e-6;

/** A straight line between two points of the mesh. */
export interface Edge {
  from: number;
  to: number;
}

export interface Face {
  /** A point in its plane. */
  origin: Vector;
  /** At right angles to it, and away from the solid. */
  normal: Vector;
  color: string;
  /** The one around it first, and then those of its holes. */
  loops: { edge: Edge; isForward: boolean }[][];
}

export function findFaces(shape: Shape, flats: Flat[]): Face[] {
  const { indices, twins } = shape;
  const owners = new Map(flats.flatMap(({ triangles }, i) => triangles.map((t) => [t, i] as const)));
  const ownerOf = (halfEdge: number) => owners.get(Math.floor(halfEdge / 3));
  const isBorder = (halfEdge: number) => ownerOf(twins[halfEdge]!) !== ownerOf(halfEdge);
  const loops = flats.map(({ triangles, normal }) => shape.loops(triangles, isBorder, normal));
  const ends = findEnds(shape, loops.flat());
  /** By the half-edge that they start with. */
  const edges = new Map<number, Edge>();

  const toEdge = (chain: number[]): Face['loops'][number][number] => {
    // The face on the other side comes the other way, so it starts with the last one.
    const known = edges.get(twins[chain.at(-1)!]!);
    if (known) return { edge: known, isForward: false };
    const edge = { from: indices[chain[0]!]!, to: indices[following(chain.at(-1)!)]! };
    edges.set(chain[0]!, edge);
    return { edge, isForward: true };
  };

  const toEdges = (loop: number[]): Face['loops'][number] => {
    // Start at the start of an edge.
    const first = loop.findIndex((h) => ends.has(indices[h]!));
    const turned = [...loop.slice(first), ...loop.slice(0, first)];
    const found: Face['loops'][number] = [];
    for (let from = 0; from < turned.length; ) {
      let to = from + 1;
      while (to < turned.length && !ends.has(indices[turned[to]!]!)) to++;
      found.push(toEdge(turned.slice(from, to)));
      from = to;
    }
    return found;
  };

  return flats
    .map(({ triangles, normal, color }, i) => ({ origin: shape.corners(triangles[0]!)[0], normal, color, loops: loops[i]!.map(toEdges) }))
    .filter((face) => face.loops.length > 0);
}

/** The points where edges start or end: all but those in the middle of a straight line. */
function findEnds(shape: Shape, loops: number[][]): Set<number> {
  /** Where the edges at a point go to. Each edge counts once, though two faces share it. */
  const around = new Map<number, Set<number>>();
  const connect = (from: number, to: number) => around.get(from)?.add(to) ?? around.set(from, new Set([to]));
  for (const h of loops.flat()) {
    const [from, to] = [shape.indices[h]!, shape.indices[following(h)]!];
    connect(from, to);
    connect(to, from);
  }
  const ends = new Set<number>();
  for (const [point, others] of around) {
    const [a, b] = [...others].map((other) => unit(subtract(shape.point(other), shape.point(point))));
    if (others.size !== 2 || dot(a!, b!) > 0 || lengthOf(cross(a!, b!)) > STRAIGHT) ends.add(point);
  }
  return ends;
}
