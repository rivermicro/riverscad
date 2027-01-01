// A mesh, with what it takes to walk over its surface.

import type { ExportMesh } from './mesh.ts';
import { add, cross, dot, subtract, unit, type Vector } from './vectors.ts';

/** How far points may be from a plane to count as in it, in millimetres. */
const FLAT = 1e-6;
/** Edges up to this long are left out, in millimetres. CAD programs take such points for one. */
const SHORT = 1e-7;

/** A part of the surface that is flat and has one colour. */
export interface Flat {
  triangles: number[];
  /** At right angles to it, and away from the solid. */
  normal: Vector;
  color: string;
}

/** The next corner of the same triangle. Half-edge h goes from corner h to this one. */
export const following = (h: number): number => (h % 3 === 2 ? h - 2 : h + 1);

/** A mesh as what STEP is made of: shells of flat faces. */
export class Shape {
  readonly positions: ArrayLike<number>;
  readonly indices: Uint32Array;
  private readonly colors: Uint8Array;
  /** The half-edge that goes the other way, or -1 at a border. */
  readonly twins: Int32Array;
  /** The triangles of each part that hangs together. */
  readonly parts: number[][];

  constructor({ positions, indices, colors }: ExportMesh) {
    this.positions = positions;
    this.indices = indices.slice();
    this.colors = colors;
    this.twins = this.findTwins();
    this.parts = this.findParts(this.removeShortEdges());
  }

  point(index: number): Vector {
    return [this.positions[index * 3]!, this.positions[index * 3 + 1]!, this.positions[index * 3 + 2]!];
  }

  corners(triangle: number): [Vector, Vector, Vector] {
    return [0, 1, 2].map((k) => this.point(this.indices[triangle * 3 + k]!)) as [Vector, Vector, Vector];
  }

  private findTwins(): Int32Array {
    const { indices } = this;
    const count = this.positions.length / 3;
    const twins = new Int32Array(indices.length).fill(-1);
    const waiting = new Map<number, number>();
    for (let h = 0; h < indices.length; h++) {
      const [from, to] = [indices[h]!, indices[following(h)]!];
      const other = waiting.get(to * count + from);
      if (other === undefined) {
        // If there is one already, then the mesh is broken there, and this one stays alone.
        if (!waiting.has(from * count + to)) waiting.set(from * count + to, h);
      } else {
        waiting.delete(to * count + from);
        twins[h] = other;
        twins[other] = h;
      }
    }
    return twins;
  }

  /**
   * Where a solid touches itself, it can have edges without a length, with points that are at the
   * same place. Takes them out, along with their triangles, and returns which those are.
   */
  private removeShortEdges(): Uint8Array {
    const { indices, twins } = this;
    const removed = new Uint8Array(indices.length / 3);
    const target = new Map<number, number>();
    const find = (index: number): number => {
      let end = index;
      while (target.has(end)) end = target.get(end)!;
      return end;
    };
    for (let h = 0; h < indices.length; h++) {
      const [a, b] = [find(indices[h]!), find(indices[following(h)]!)];
      if (a !== b && Math.hypot(...subtract(this.point(a), this.point(b))) < SHORT) target.set(a, b);
    }
    if (!target.size) return removed;
    for (let h = 0; h < indices.length; h++) indices[h] = find(indices[h]!);
    for (let h = 0; h < indices.length; h++) {
      const t = Math.floor(h / 3);
      if (removed[t] || indices[h] !== indices[following(h)]) continue;
      removed[t] = 1;
      // The triangles on its other two sides now meet.
      const [left, right] = [twins[following(h)]!, twins[following(following(h))]!];
      if (left >= 0) twins[left] = right;
      if (right >= 0) twins[right] = left;
    }
    return removed;
  }

  /** Turns a part inside out. */
  flip(part: number[]): void {
    const { indices, twins } = this;
    const moved = (h: number) => (h < 0 ? h : h - (h % 3) + 2 - (h % 3));
    for (const t of part) {
      const [b, c] = [indices[t * 3 + 1]!, indices[t * 3 + 2]!];
      indices[t * 3 + 1] = c;
      indices[t * 3 + 2] = b;
      const others = [0, 1, 2].map((k) => twins[t * 3 + k]!);
      others.forEach((other, k) => (twins[t * 3 + 2 - k] = moved(other)));
    }
  }

  private findParts(seen: Uint8Array): number[][] {
    const parts: number[][] = [];
    for (let first = 0; first < seen.length; first++) {
      if (seen[first]) continue;
      seen[first] = 1;
      const part = [first];
      for (const t of part) {
        for (let h = t * 3; h < t * 3 + 3; h++) {
          const next = Math.floor(this.twins[h]! / 3);
          if (next < 0 || seen[next]) continue;
          seen[next] = 1;
          part.push(next);
        }
      }
      parts.push(part);
    }
    return parts;
  }

  isClosed(part: number[]): boolean {
    return part.every((t) => this.twins[t * 3]! >= 0 && this.twins[t * 3 + 1]! >= 0 && this.twins[t * 3 + 2]! >= 0);
  }

  /** Below zero for a hollow, as its faces point into it. */
  volume(part: number[]): number {
    const origin = this.corners(part[0]!)[0];
    return part.reduce((sum, t) => {
      const [a, b, c] = this.corners(t).map((point) => subtract(point, origin)) as [Vector, Vector, Vector];
      return sum + dot(a, cross(b, c)) / 6;
    }, 0);
  }

  /** Whether a part has a point inside it, by how much of the view from there it covers. */
  contains(part: number[], point: Vector): boolean {
    let angle = 0;
    for (const t of part) {
      const [a, b, c] = this.corners(t).map((corner) => subtract(corner, point)) as [Vector, Vector, Vector];
      const [la, lb, lc] = [Math.hypot(...a), Math.hypot(...b), Math.hypot(...c)];
      angle += 2 * Math.atan2(dot(a, cross(b, c)), la * lb * lc + dot(a, b) * lc + dot(b, c) * la + dot(c, a) * lb);
    }
    return Math.abs(angle) > 2 * Math.PI;
  }

  /** The parts of its surface that are flat and have one colour. */
  flats(part: number[], isJoined: boolean): Flat[] {
    const normals = new Map(part.map((t) => {
      const [a, b, c] = this.corners(t);
      return [t, cross(subtract(b, a), subtract(c, a))];
    }));
    const areas = new Map(part.map((t) => [t, Math.hypot(...normals.get(t)!)]));
    const group = new Map<number, number>();
    const faces: { triangles: number[]; color: string }[] = [];
    // The largest triangles know best where their plane is.
    for (const first of [...part].sort((a, b) => areas.get(b)! - areas.get(a)!)) {
      if (group.has(first)) continue;
      const normal = unit(normals.get(first)!);
      const height = dot(normal, this.corners(first)[0]);
      const color = this.colorOf(first);
      const triangles = [first];
      group.set(first, faces.length);
      for (const t of triangles) {
        for (let h = t * 3; h < t * 3 + 3; h++) {
          const next = Math.floor(this.twins[h]! / 3);
          if (next < 0 || group.has(next)) continue;
          const corners = this.corners(next);
          if (corners.some((corner) => Math.abs(dot(normal, corner) - height) > FLAT)) continue;
          // CAD programs cannot have faces that are only a line.
          const isSliver = areas.get(next)! <= FLAT * longestSide(corners);
          if (!isSliver && (!isJoined || dot(normal, normals.get(next)!) <= 0 || this.colorOf(next) !== color)) continue;
          group.set(next, faces.length);
          triangles.push(next);
        }
      }
      faces.push({ triangles, color });
    }
    return faces.map(({ triangles, color }) => {
      const normal = unit(triangles.reduce<Vector>((sum, t) => add(normals.get(t)!, sum), [0, 0, 0]));
      return { triangles, normal, color };
    });
  }

  private colorOf(triangle: number): string {
    const [red, green, blue, alpha] = this.colors.subarray(triangle * 4, triangle * 4 + 4);
    return alpha ? `${red} ${green} ${blue}` : '';
  }

  /** What goes around some triangles and the holes in them. If they are flat, the outer one comes first. */
  loops(triangles: number[], isBorder: (halfEdge: number) => boolean, normal?: Vector): number[][] {
    const seen = new Set<number>();
    const loops: { edges: number[]; area: number }[] = [];
    for (const first of triangles.flatMap((t) => [t * 3, t * 3 + 1, t * 3 + 2])) {
      if (seen.has(first) || !isBorder(first)) continue;
      const edges: number[] = [];
      for (let h = first; !seen.has(h); ) {
        seen.add(h);
        edges.push(h);
        // Turn around the end of this edge, over the triangles of the face, up to its next border.
        h = following(h);
        while (!isBorder(h)) h = following(this.twins[h]!);
      }
      if (!normal) {
        loops.push({ edges, area: 0 });
        continue;
      }
      const origin = this.point(this.indices[first]!);
      const area = edges.reduce((sum, h) => {
        const [a, b] = [this.point(this.indices[h]!), this.point(this.indices[following(h)]!)];
        return sum + dot(normal, cross(subtract(a, origin), subtract(b, origin)));
      }, 0);
      loops.push({ edges, area });
    }
    return loops.sort((a, b) => b.area - a.area).map(({ edges }) => edges);
  }
}

const longestSide = ([a, b, c]: [Vector, Vector, Vector]): number =>
  Math.max(Math.hypot(...subtract(a, b)), Math.hypot(...subtract(b, c)), Math.hypot(...subtract(c, a)));
