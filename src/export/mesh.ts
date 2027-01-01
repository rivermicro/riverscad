// What the writers of solid files have in common.

import { joinColored } from '../geometry/mesh.ts';

export interface ExportMesh {
  /** xyz per point. */
  positions: Float32Array | Float64Array;
  /** Three points per triangle. */
  indices: Uint32Array;
  /** Red, green, blue and alpha per triangle. An alpha of zero stands for no colour. */
  colors: Uint8Array;
}

/** What OpenSCAD gives uncoloured parts of a model that has colours elsewhere. */
export const DEFAULT_COLOR = [249, 215, 44, 255];

/** As many digits as the 32-bit numbers have that most programs use. More would only be noise. */
export const toNumberText = (value: number): string => String(Number(value.toPrecision(9)) + 0);

/**
 * Programs take a solid for closed if its triangles share points, not if points are at the same place.
 * Solids that only touch keep their own points, as an edge with four triangles would not be right either.
 */
export function sharePoints(mesh: ExportMesh): ExportMesh {
  const { positions, indices, colors } = mesh;
  if (isClosed(indices)) return mesh;
  const joined = joinColored({ points: Float64Array.from(positions), triangles: indices }, colors);
  return { positions: joined.mesh.points, indices: joined.mesh.triangles, colors: joined.colors! };
}

/** Whether each edge of a triangle is that of one other triangle too, in the other direction. */
function isClosed(indices: Uint32Array): boolean {
  const count = indices.reduce((most, index) => Math.max(most, index), 0) + 1;
  const edges = new Set<number>();
  for (let i = 0; i < indices.length; i++) {
    const edge = indices[i]! * count + indices[i % 3 === 2 ? i - 2 : i + 1]!;
    if (edges.has(edge)) return false;
    edges.add(edge);
  }
  for (const edge of edges) if (!edges.has((edge % count) * count + Math.floor(edge / count))) return false;
  return true;
}
