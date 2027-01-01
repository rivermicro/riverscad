// Collects the faces of a solid, which can have any number of corners.

import type { Triangulate } from '../geometry/extrude';
import { divideFace } from '../geometry/polyhedron.ts';
import type { Vector3 } from '../lang/tree';
import type { Part } from './part';

export type Color = [red: number, green: number, blue: number, alpha: number];

export class Faces {
  readonly points: Vector3[] = [];
  private readonly triangles: number[] = [];
  private readonly colors: number[] = [];
  private readonly triangulate: Triangulate;
  private isColored = false;

  constructor(triangulate: Triangulate) {
    this.triangulate = triangulate;
  }

  /** Adds a face, with its corners counter-clockwise seen from outside. */
  add(corners: number[], color?: Color): void {
    if (corners.length < 3) return;
    const triangles = corners.length === 3 ? corners : divideFace(corners, this.points, this.triangulate);
    for (const corner of triangles) this.triangles.push(corner);
    if (color) this.isColored = true;
    for (let i = 0; i < triangles.length; i += 3) {
      if (color) this.colors.push(color[0], color[1], color[2], color[3]);
      else this.colors.push(0, 0, 0, 0);
    }
  }

  /** Nothing if there are no faces. */
  toParts(): Part[] {
    if (!this.triangles.length) return [];
    const points = new Float64Array(this.points.length * 3);
    this.points.forEach((point, i) => points.set(point, i * 3));
    const mesh = { points, triangles: Uint32Array.from(this.triangles) };
    return [{ mesh, colors: this.isColored ? Uint8Array.from(this.colors) : undefined }];
  }
}
